"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useTransition, type ReactNode } from "react";
import {
  Activity,
  Bookmark,
  Dumbbell,
  Inbox,
  Keyboard,
  ListChecks,
  LayoutDashboard,
  LogOut,
  Menu,
  Power,
  Rocket,
  Search as SearchIcon,
  ScrollText,
  Settings as SettingsIcon,
  ToggleLeft,
  Users,
  X,
} from "lucide-react";

import { cn } from "@/lib/cn";
import { Logo } from "@/components/Logo";
import { CommandK } from "@/components/CommandK";
import { Shortcuts } from "@/components/Shortcuts";
import type { AdminUser } from "@/lib/session";
import { BUILT_IN_VIEWS, type ConsoleView } from "@/lib/views";
import { notify } from "@/lib/toast";
import { deleteViewAction } from "@/app/(console)/views/actions";

const NAV_GROUPS = [
  {
    label: "Fleet",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/inbox", label: "Inbox", icon: Inbox },
      { href: "/gyms", label: "Businesses", icon: Dumbbell },
      { href: "/health", label: "Health", icon: Activity },
    ],
  },
  {
    label: "Operate",
    items: [
      { href: "/provision", label: "Provision", icon: Rocket },
      { href: "/audit", label: "Audit log", icon: ScrollText },
      { href: "/jobs", label: "Jobs", icon: ListChecks },
    ],
  },
  {
    label: "Console",
    items: [
      { href: "/staff", label: "Platform staff", icon: Users },
      { href: "/flags", label: "Feature flags", icon: ToggleLeft },
      { href: "/switches", label: "Platform switches", icon: Power },
      { href: "/settings", label: "Settings", icon: SettingsIcon },
    ],
  },
];

/** Preserve exact behaviour: DELETE /api/session then hard-navigate to /login. */
async function signOut() {
  await fetch("/api/session", { method: "DELETE" });
  window.location.href = "/login";
}

function ViewLinks({ views }: { views: ConsoleView[] }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const current = search.toString() ? `${pathname}?${search}` : pathname;

  function remove(id: string) {
    setRemovingId(id);
    startTransition(async () => {
      const r = await deleteViewAction(id);
      setRemovingId(null);
      if (r.ok) {
        notify.ok("View removed");
        router.refresh();
      } else {
        notify.fail(r.error);
      }
    });
  }

  return (
    <div>
      <div className="nav-group-label">Views</div>
      {[...views, ...BUILT_IN_VIEWS].map((v) => {
        const active = current === v.href;
        const own = views.some((o) => o.id === v.id);
        return (
          <span key={v.id} className="nav-view">
            <Link
              href={v.href}
              className={cn("nav-link", active && "nav-link--active")}
              aria-current={active ? "page" : undefined}
            >
              <Bookmark size={14} strokeWidth={1.75} aria-hidden />
              <span>{v.name}</span>
            </Link>
            {own && (
              <button
                type="button"
                className="nav-view-x"
                aria-label={`Remove ${v.name}`}
                disabled={pending && removingId === v.id}
                onClick={() => remove(v.id)}
              >
                <X size={12} />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

export function Shell({
  user,
  views,
  inboxCount,
  banner,
  children,
}: {
  user: AdminUser;
  views: ConsoleView[];
  inboxCount: { bad: number; warn: number };
  banner?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);

  // Close the mobile drawer whenever the route changes or Escape is pressed.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  const totalInbox = inboxCount.bad + inboxCount.warn;

  return (
    <div className="app-shell">
      <aside className={cn("app-sidebar", navOpen && "is-open")} aria-label="Console navigation">
        <button className="app-sidebar-close" onClick={() => setNavOpen(false)} aria-label="Close menu">
          <X size={20} strokeWidth={2} />
        </button>

        {/* Wordmark */}
        <div style={{ padding: "22px 20px 16px" }}>
          <Link href="/" style={{ display: "inline-flex" }} aria-label="ADONIS Platform home">
            <Logo size={18} />
          </Link>
        </div>

        <button
          type="button"
          className="nav-search"
          onClick={() => {
            setNavOpen(false);
            window.dispatchEvent(new Event("console:search"));
          }}
        >
          <SearchIcon size={14} strokeWidth={1.75} aria-hidden />
          <span>Search…</span>
          <kbd>⌘K</kbd>
        </button>

        {/* Nav */}
        <nav style={{ padding: "4px 10px 12px", flex: 1, overflowY: "auto" }}>
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname === item.href || pathname?.startsWith(`${item.href}/`);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn("nav-link", active && "nav-link--active")}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon size={16} strokeWidth={1.75} aria-hidden />
                    <span>{item.label}</span>
                    {item.href === "/inbox" && totalInbox > 0 && (
                      <span className={cn("nav-badge", inboxCount.bad > 0 && "is-bad")}>{totalInbox}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
          <Suspense fallback={null}>
            <ViewLinks views={views} />
          </Suspense>
        </nav>

        {/* User + shortcuts + sign-out */}
        <div
          style={{
            margin: "0 10px 12px",
            padding: "9px 8px 9px 10px",
            borderRadius: 11,
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            display: "flex",
            alignItems: "center",
            gap: 9,
          }}
        >
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              background: "var(--surface-3)",
              border: "1px solid var(--hairline)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono), ui-monospace, monospace",
              fontSize: 12,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            {(user.name?.[0] ?? user.email[0] ?? "?").toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                color: "var(--text-primary)",
                fontSize: 13,
                fontWeight: 500,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={user.email}
            >
              {user.name || user.email}
            </div>
            <div
              style={{
                color: "var(--text-tertiary)",
                fontSize: 11.5,
                textTransform: "capitalize",
              }}
            >
              {user.role}
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("console:shortcuts"))}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="nav-link"
            style={{ padding: 6, borderRadius: "var(--radius-sm)", flex: "0 0 auto" }}
          >
            <Keyboard size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={signOut}
            aria-label="Sign out"
            title="Sign out"
            className="nav-link"
            style={{ padding: 6, borderRadius: "var(--radius-sm)", flex: "0 0 auto" }}
          >
            <LogOut size={14} strokeWidth={1.75} />
          </button>
        </div>
      </aside>

      {navOpen && <div className="app-backdrop" onClick={() => setNavOpen(false)} aria-hidden />}

      <main className="app-main">
        <Shortcuts />
        <CommandK />
        <div className="app-topbar">
          <button className="app-hamburger" onClick={() => setNavOpen(true)} aria-label="Open menu">
            <Menu size={21} strokeWidth={1.9} />
          </button>
          <Link href="/" style={{ display: "inline-flex", alignItems: "center" }} aria-label="ADONIS Platform home">
            <Logo size={16} sub={null} />
          </Link>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
            {totalInbox > 0 && (
              <Link
                href="/inbox"
                className="btn btn--ghost btn--sm"
                aria-label={`${totalInbox} open alerts in Inbox`}
                style={{ padding: "0 8px", height: 32 }}
              >
                <Inbox size={15} strokeWidth={1.8} />
                <span className={cn("nav-badge", inboxCount.bad > 0 && "is-bad")} style={{ marginLeft: 0 }}>
                  {totalInbox}
                </span>
              </Link>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="Search"
              onClick={() => window.dispatchEvent(new Event("console:search"))}
              style={{ width: 32, height: 32 }}
            >
              <SearchIcon size={16} strokeWidth={1.8} />
            </button>
          </div>
        </div>
        {banner}
        <div className="app-page">{children}</div>
      </main>
    </div>
  );
}

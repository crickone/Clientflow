"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  Dumbbell,
  LayoutDashboard,
  Salad,
  Sparkles,
  Ticket,
  TrendingUp,
  Trophy,
  User,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { switchClientBusinessAction } from "@/app/app/actions";
import { Logo } from "@/components/ui/Logo";

export interface ClientAppAccountOption {
  tenantId: number;
  businessName: string;
  venueLabel: string;
  logoSrc: string | null;
  isCurrent: boolean;
}

type Tab = { href: string; label: string; icon: LucideIcon; exact?: boolean };

function buildTabs(opts: {
  isClinic: boolean;
  showClasses: boolean;
  showRecovery: boolean;
  showFixtures: boolean;
  showNutrition: boolean;
  showWorkouts: boolean;
  showPrograms: boolean;
}): Tab[] {
  if (opts.isClinic) {
    return [
      { href: "/app", label: "Home", icon: LayoutDashboard, exact: true },
      { href: "/app/membership", label: "Credits", icon: Ticket },
      { href: "/app/progress", label: "Progress", icon: TrendingUp },
      { href: "/app/profile", label: "Profile", icon: User },
    ];
  }
  const tabs: Tab[] = [{ href: "/app", label: "Home", icon: LayoutDashboard, exact: true }];
  if (opts.showFixtures) {
    tabs.push({ href: "/app/fixtures", label: "Fixtures", icon: Trophy });
  } else if (opts.showClasses) {
    tabs.push({ href: "/app/timetable", label: "Classes", icon: CalendarRange });
  } else {
    tabs.push({ href: "/app/progress", label: "Progress", icon: TrendingUp });
  }
  if (opts.showRecovery) {
    tabs.push({ href: "/app/recovery", label: "Recovery", icon: Sparkles });
  } else if (opts.showNutrition) {
    tabs.push({ href: "/app/nutrition", label: "Nutrition", icon: Salad });
  }
  if (opts.showWorkouts) tabs.push({ href: "/app/workouts", label: "Workouts", icon: Dumbbell });
  // Cap bottom bar strictly at 5 tabs: only show Programs as its own tab when
  // fewer than 4 tabs precede Profile; otherwise it stays accessible inside Workouts.
  if (opts.showPrograms && tabs.length < 4) {
    tabs.push({ href: "/app/programs", label: "Programs", icon: BookOpen });
  }
  tabs.push({ href: "/app/profile", label: "Profile", icon: User });
  return tabs;
}

/** Deterministic parent tab + back destination for every Client App sub-page. */
function parentHrefFor(pathname: string, hasProgressTab: boolean): string {
  if (pathname.startsWith("/app/fixtures/")) return "/app/fixtures";
  if (pathname.startsWith("/app/workouts/progress/")) return "/app/progress";
  if (pathname.startsWith("/app/workouts/")) return "/app/workouts";
  if (pathname.startsWith("/app/nutrition/")) return "/app/nutrition";
  if (pathname.startsWith("/app/programs/built/")) return "/app/programs";
  if (pathname.startsWith("/app/programs/")) return "/app/programs";
  if (
    pathname.startsWith("/app/membership") ||
    pathname.startsWith("/app/receipts") ||
    pathname.startsWith("/app/concierge") ||
    pathname.startsWith("/app/cycle") ||
    pathname.startsWith("/app/goal") ||
    pathname.startsWith("/app/body")
  ) {
    return "/app/profile";
  }
  if (pathname.startsWith("/app/progress")) return hasProgressTab ? "/app/progress" : "/app";
  return "/app";
}

function activeTabFor(pathname: string, tabs: Tab[]): string | null {
  const has = (href: string) => tabs.some((t) => t.href === href);
  if (pathname.startsWith("/app/membership") && has("/app/membership")) {
    return "/app/membership";
  }
  if (pathname.startsWith("/app/workouts/progress/")) {
    return has("/app/progress") ? "/app/progress" : has("/app/workouts") ? "/app/workouts" : null;
  }
  if (pathname.startsWith("/app/programs") && !has("/app/programs") && has("/app/workouts")) {
    return "/app/workouts";
  }
  if (
    pathname.startsWith("/app/membership") ||
    pathname.startsWith("/app/receipts") ||
    pathname.startsWith("/app/concierge") ||
    pathname.startsWith("/app/cycle") ||
    pathname.startsWith("/app/goal") ||
    pathname.startsWith("/app/body")
  ) {
    return "/app/profile";
  }
  const matched = tabs.filter((t) =>
    t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`),
  );
  return matched.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}

export function ClientAppFrame({
  logoSrc,
  businessName,
  showClasses = true,
  showRecovery = false,
  showFixtures = false,
  showNutrition = true,
  showWorkouts = true,
  showPrograms = false,
  isClinic = false,
  linkedAccounts = [],
  memberInitials = null,
  children,
}: {
  logoSrc: string | null;
  businessName: string;
  showClasses?: boolean;
  showRecovery?: boolean;
  showFixtures?: boolean;
  showNutrition?: boolean;
  showWorkouts?: boolean;
  showPrograms?: boolean;
  isClinic?: boolean;
  linkedAccounts?: ClientAppAccountOption[];
  memberInitials?: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/app";
  const tabs = buildTabs({ isClinic, showClasses, showRecovery, showFixtures, showNutrition, showWorkouts, showPrograms });
  const tabHrefs = new Set(tabs.map((t) => t.href));
  const activeTabHref = activeTabFor(pathname, tabs);
  const router = useRouter();
  const isBareAuth = pathname === "/app/login" || pathname === "/app/reset";
  const isWelcome = pathname === "/app/welcome";
  const isSubPage = !isBareAuth && !isWelcome && !tabHrefs.has(pathname);
  const showAvatar = !isBareAuth && !isWelcome && pathname !== "/app/profile" && Boolean(memberInitials);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switching, startSwitch] = useTransition();
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const canSwitch = !isWelcome && linkedAccounts.length > 1;

  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [switcherOpen]);

  const handleSwitchBusiness = (target: ClientAppAccountOption) => {
    setSwitcherOpen(false);
    if (target.isCurrent || switching) return;
    startSwitch(async () => {
      const res = await switchClientBusinessAction(target.tenantId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Switched to ${res.businessName}`);
      window.location.href = res.redirectUrl;
    });
  };

  useEffect(() => {
    if (isBareAuth || isWelcome) return;
    let stopped = false;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/app/onboarding", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { pending?: boolean } | null) => {
          if (!stopped && j?.pending) router.replace("/app/welcome");
        })
        .catch(() => undefined);
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [pathname, isBareAuth, isWelcome, router]);

  const goBack = () => {
    const parent = parentHrefFor(pathname, !showClasses);
    router.push(parent);
  };

  return (
    <div className="la-shell-outer">
      <div className="la-shell">
        {!isBareAuth && (
          <header className="la-topbar">
            <div className="la-topbar-left">
              {isSubPage ? (
                <button
                  type="button"
                  onClick={goBack}
                  aria-label="Back"
                  className="la-back-btn la-press"
                >
                  <ChevronLeft size={20} strokeWidth={1.75} />
                </button>
              ) : null}

              {canSwitch ? (
                <div ref={switcherRef} style={{ position: "relative" }}>
                  <button
                    type="button"
                    disabled={switching}
                    aria-expanded={switcherOpen}
                    aria-haspopup="listbox"
                    onClick={() => setSwitcherOpen((v) => !v)}
                    className={`la-switcher-btn la-press ${switcherOpen ? "is-open" : ""}`}
                  >
                    {logoSrc ? (
                      <Logo src={logoSrc} alt={businessName} height={19} oneColour />
                    ) : (
                      <span className="la-switcher-name">{businessName}</span>
                    )}
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      style={{
                        color: "var(--text-secondary)",
                        flexShrink: 0,
                        transform: switcherOpen ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 160ms cubic-bezier(0.23, 1, 0.32, 1)",
                      }}
                    />
                  </button>

                  {switcherOpen && (
                    <div
                      role="listbox"
                      aria-label="Switch club or business"
                      className="la-switcher-menu"
                    >
                      <div className="la-switcher-label">Your clubs &amp; businesses</div>
                      {linkedAccounts.map((acc) => (
                        <button
                          key={acc.tenantId}
                          type="button"
                          role="option"
                          aria-selected={acc.isCurrent}
                          onClick={() => handleSwitchBusiness(acc)}
                          className={`la-switcher-opt ${acc.isCurrent ? "is-current" : ""}`}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                            <span className="la-switcher-badge">
                              {acc.logoSrc ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={acc.logoSrc}
                                  alt=""
                                  style={{ width: 18, height: 18, objectFit: "contain" }}
                                />
                              ) : (
                                acc.businessName.slice(0, 2).toUpperCase()
                              )}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div className="la-switcher-opt-name">{acc.businessName}</div>
                              <div className="la-switcher-opt-sub">{acc.venueLabel}</div>
                            </div>
                          </div>
                          {acc.isCurrent && (
                            <Check size={14} strokeWidth={2} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="la-brand-lockup">
                  {logoSrc ? (
                    <Logo src={logoSrc} alt={businessName} height={20} oneColour />
                  ) : (
                    <span className="la-switcher-name">{businessName}</span>
                  )}
                </div>
              )}
            </div>

            {showAvatar && (
              <button
                type="button"
                aria-label="Profile"
                onClick={() => router.push("/app/profile")}
                className="la-avatar-btn la-press"
              >
                {memberInitials}
              </button>
            )}
          </header>
        )}

        <main
          className="la-main"
          style={{ padding: isBareAuth ? 0 : isWelcome ? "16px 16px 32px" : "12px 16px 92px" }}
        >
          {children}
        </main>

        {!isBareAuth && !isWelcome && (
          <nav
            aria-label="Primary"
            className="la-tabbar"
            style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}
          >
            {tabs.map((t) => {
              const active = t.href === activeTabHref;
              const Icon = t.icon;
              return (
                <button
                  key={t.href}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => router.push(t.href)}
                  className={`la-tab la-press ${active ? "is-active" : ""}`}
                >
                  <Icon size={20} strokeWidth={active ? 1.9 : 1.5} />
                  <span className="la-tab-label">{t.label}</span>
                  <span className="la-tab-dot" aria-hidden />
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

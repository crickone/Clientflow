"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, CalendarRange, Check, ChevronDown, ChevronLeft, Dumbbell, LayoutDashboard, Salad, TrendingUp, Trophy, User, type LucideIcon } from "lucide-react";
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
  showClasses: boolean;
  showFixtures: boolean;
  showNutrition: boolean;
  showWorkouts: boolean;
  showPrograms: boolean;
}): Tab[] {
  const tabs: Tab[] = [{ href: "/app", label: "Home", icon: LayoutDashboard, exact: true }];
  if (opts.showFixtures) {
    tabs.push({ href: "/app/fixtures", label: "Fixtures", icon: Trophy });
  } else if (opts.showClasses) {
    tabs.push({ href: "/app/timetable", label: "Classes", icon: CalendarRange });
  } else {
    tabs.push({ href: "/app/progress", label: "Progress", icon: TrendingUp });
  }
  if (opts.showNutrition) tabs.push({ href: "/app/nutrition", label: "Nutrition", icon: Salad });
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
  showFixtures = false,
  showNutrition = true,
  showWorkouts = true,
  showPrograms = false,
  linkedAccounts = [],
  children,
}: {
  logoSrc: string | null;
  businessName: string;
  showClasses?: boolean;
  showFixtures?: boolean;
  showNutrition?: boolean;
  showWorkouts?: boolean;
  showPrograms?: boolean;
  linkedAccounts?: ClientAppAccountOption[];
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/app";
  const tabs = buildTabs({ showClasses, showFixtures, showNutrition, showWorkouts, showPrograms });
  const tabHrefs = new Set(tabs.map((t) => t.href));
  const activeTabHref = activeTabFor(pathname, tabs);
  const router = useRouter();
  const isBareAuth = pathname === "/app/login" || pathname === "/app/reset";
  // The welcome steps (documents to agree to, Welcome Q&A) come before the
  // app: no tabs and no back button until they're done.
  const isWelcome = pathname === "/app/welcome";
  // Sub-page = any /app route that isn't one of the bottom-nav tabs → show a back button.
  const isSubPage = !isBareAuth && !isWelcome && !tabHrefs.has(pathname);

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
      // Full navigation handles both same-domain theme/tab refreshes and cross-domain handoffs.
      window.location.href = res.redirectUrl;
    });
  };

  // Sign-off can't wait for the next page load: if the gym switches it on or
  // edits a document while the app is open, check again whenever the app
  // comes back to the front or the page changes.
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
    <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", justifyContent: "center" }}>
      <div
        style={{
          width: "100%",
          maxWidth: 460,
          minHeight: "100vh",
          background: "var(--bg)",
          borderLeft: "1px solid var(--hairline)",
          borderRight: "1px solid var(--hairline)",
          display: "flex",
          flexDirection: "column",
          position: "relative",
        }}
      >
        {!isBareAuth && (
          <header
            style={{
              position: "sticky",
              top: 0,
              zIndex: 10,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              minHeight: 52,
              padding: "10px 14px",
              background: "var(--glass)",
              backdropFilter: "blur(10px)",
              borderBottom: "1px solid var(--hairline)",
            }}
          >
            {isSubPage && (
              <button
                onClick={goBack}
                aria-label="Back"
                style={{
                  position: "absolute",
                  left: 8,
                  top: "50%",
                  transform: "translateY(-50%)",
                  width: 36,
                  height: 36,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "var(--radius)",
                  border: "none",
                  background: "transparent",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                }}
              >
                <ChevronLeft size={22} />
              </button>
            )}
            {canSwitch ? (
              <div ref={switcherRef} style={{ position: "relative" }}>
                <button
                  type="button"
                  disabled={switching}
                  aria-expanded={switcherOpen}
                  aria-haspopup="listbox"
                  onClick={() => setSwitcherOpen((v) => !v)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "5px 11px 5px 12px",
                    borderRadius: 999,
                    border: switcherOpen ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                    background: switcherOpen ? "var(--surface-2)" : "var(--surface-1)",
                    color: "var(--text-primary)",
                    cursor: switching ? "wait" : "pointer",
                    maxWidth: 270,
                    transition: "border-color 140ms ease, background 140ms ease",
                  }}
                >
                  {logoSrc ? (
                    <Logo src={logoSrc} alt={businessName} height={20} oneColour />
                  ) : (
                    <span
                      style={{
                        fontSize: 13.5,
                        fontWeight: 600,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {businessName}
                    </span>
                  )}
                  <ChevronDown
                    size={14}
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
                    style={{
                      position: "absolute",
                      top: "calc(100% + 8px)",
                      left: "50%",
                      transform: "translateX(-50%)",
                      width: 268,
                      padding: 6,
                      borderRadius: "var(--radius-lg)",
                      background: "var(--surface-1)",
                      border: "1px solid var(--hairline-strong)",
                      boxShadow: "var(--shadow-2)",
                      zIndex: 40,
                      display: "flex",
                      flexDirection: "column",
                      gap: 3,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 500,
                        color: "var(--text-tertiary)",
                        padding: "5px 9px 4px",
                      }}
                    >
                      Your clubs & businesses
                    </div>
                    {linkedAccounts.map((acc) => (
                      <button
                        key={acc.tenantId}
                        type="button"
                        role="option"
                        aria-selected={acc.isCurrent}
                        onClick={() => handleSwitchBusiness(acc)}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          width: "100%",
                          padding: "8px 10px",
                          borderRadius: "var(--radius)",
                          border: acc.isCurrent ? "1px solid var(--accent-ring)" : "1px solid transparent",
                          background: acc.isCurrent ? "var(--accent-soft)" : "transparent",
                          color: "var(--text-primary)",
                          textAlign: "left",
                          cursor: acc.isCurrent ? "default" : "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                          <span
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 8,
                              background: "var(--surface-2)",
                              border: "1px solid var(--hairline)",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: 11.5,
                              fontWeight: 700,
                              color: "var(--text-primary)",
                              flexShrink: 0,
                              overflow: "hidden",
                            }}
                          >
                            {acc.logoSrc ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={acc.logoSrc}
                                alt=""
                                style={{ width: 20, height: 20, objectFit: "contain" }}
                              />
                            ) : (
                              acc.businessName.slice(0, 2).toUpperCase()
                            )}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 13.5,
                                fontWeight: 600,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {acc.businessName}
                            </div>
                            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                              {acc.venueLabel}
                            </div>
                          </div>
                        </div>
                        {acc.isCurrent && (
                          <Check size={15} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <Logo src={logoSrc} alt={businessName} height={22} oneColour />
            )}
          </header>
        )}

        <main style={{ flex: 1, padding: isBareAuth ? 0 : isWelcome ? "16px 16px 32px" : "16px 16px 88px" }}>{children}</main>

        {!isBareAuth && !isWelcome && (
          <nav
            aria-label="Primary"
            style={{
              position: "sticky",
              bottom: 0,
              zIndex: 10,
              display: "grid",
              gridTemplateColumns: `repeat(${tabs.length}, 1fr)`,
              padding: "6px 6px max(10px, env(safe-area-inset-bottom))",
              background: "var(--glass)",
              backdropFilter: "blur(14px)",
              borderTop: "1px solid var(--hairline)",
            }}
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
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 3,
                    minHeight: 46,
                    padding: "4px 2px",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: active ? "var(--accent-ink)" : "var(--text-tertiary)",
                    transition: "color 0.15s ease",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 40,
                      height: 28,
                      borderRadius: 999,
                      background: active ? "var(--accent-soft)" : "transparent",
                      transition: "background 0.15s ease",
                    }}
                  >
                    <Icon size={19} strokeWidth={active ? 2.2 : 1.8} />
                  </span>
                  <span style={{ fontSize: 10.5, fontWeight: active ? 600 : 500, letterSpacing: "0.01em" }}>
                    {t.label}
                  </span>
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

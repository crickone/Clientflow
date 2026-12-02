"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, CalendarRange, ChevronLeft, Dumbbell, LayoutDashboard, Salad, User, type LucideIcon } from "lucide-react";

import { Logo } from "@/components/ui/Logo";

type Tab = { href: string; label: string; icon: LucideIcon; exact?: boolean };
const BASE_TABS: Tab[] = [
  { href: "/app", label: "Home", icon: LayoutDashboard, exact: true },
  { href: "/app/timetable", label: "Classes", icon: CalendarRange },
  { href: "/app/nutrition", label: "Nutrition", icon: Salad },
  { href: "/app/workouts", label: "Workouts", icon: Dumbbell },
  { href: "/app/profile", label: "Profile", icon: User },
];
/** DIY members of a business with the Programs module on (lib/programs/access.ts). */
const PROGRAMS_TAB: Tab = { href: "/app/programs", label: "Programs", icon: BookOpen };

function tabsFor(showPrograms: boolean): Tab[] {
  return showPrograms ? [...BASE_TABS.slice(0, 4), PROGRAMS_TAB, BASE_TABS[4]] : BASE_TABS;
}

export function ClientAppFrame({
  logoSrc,
  businessName,
  showPrograms = false,
  children,
}: {
  logoSrc: string | null;
  businessName: string;
  showPrograms?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const tabs = tabsFor(showPrograms);
  const tabHrefs = new Set(tabs.map((t) => t.href));
  const router = useRouter();
  const isLogin = pathname === "/app/login";
  // The welcome steps (documents to agree to, Welcome Q&A) come before the
  // app: no tabs and no back button until they're done.
  const isWelcome = pathname === "/app/welcome";
  // Sub-page = any /app route that isn't one of the bottom-nav tabs → show a back button.
  const isSubPage = !isLogin && !isWelcome && !tabHrefs.has(pathname);

  // Sign-off can't wait for the next page load: if the gym switches it on or
  // edits a document while the app is open, check again whenever the app
  // comes back to the front or the page changes.
  useEffect(() => {
    if (isLogin || isWelcome || pathname === "/app/reset") return;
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
  }, [pathname, isLogin, isWelcome, router]);

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/app");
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
        {!isLogin && (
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
            <Logo src={logoSrc} alt={businessName} height={22} oneColour />
          </header>
        )}

        <main style={{ flex: 1, padding: isLogin ? 0 : isWelcome ? "16px 16px 32px" : "16px 16px 88px" }}>{children}</main>

        {!isLogin && !isWelcome && (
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
              const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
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

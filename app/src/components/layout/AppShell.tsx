"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, PanelLeftOpen } from "lucide-react";

import {
  Sidebar,
  type SidebarAccount,
  type SidebarUser,
} from "@/components/layout/Sidebar";
import { WorkspaceSubPanel } from "@/components/layout/WorkspaceSubPanel";
import {
  buildSubPanelForWorkspace,
  resolveActiveWorkspace,
} from "@/lib/ui/navigation";
import { AdonisMark } from "@/components/ui/AdonisMark";
import { Logo } from "@/components/ui/Logo";
import { VocabProvider } from "@/components/providers/VocabProvider";
import { GenerationWatcher } from "@/components/content-studio/GenerationWatcher";
import { CopilotDrawer } from "@/components/adonis/CopilotDrawer";
import type { ToolLabels } from "@/components/adonis/chat/toolLabels";
import type { Vocab } from "@/lib/vocabulary";
import type { ThemeMode } from "@/lib/theme";
import type { FeatureFlags } from "@/lib/features";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import { isBarePath } from "@/lib/barePaths";
import { CommandK } from "./CommandK";
import { NotificationsProvider } from "@/components/notifications/NotificationsProvider";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { UniversalTableSort } from "@/components/layout/UniversalTableSort";

export function AppShell({
  user,
  accounts,
  activeTenantId,
  tenantSlug,
  schedulingMode,
  featureFlags,
  vocab,
  logoSrc,
  businessName,
  showSetup,
  navBadges,
  themeMode,
  copilotVoiceEnabled = false,
  copilotToolLabels = {},
  children,
}: {
  user: SidebarUser | null;
  accounts: SidebarAccount[];
  activeTenantId: number | null;
  tenantSlug: string;
  schedulingMode: SchedulingMode;
  /** Modules this business has; a switched-off one is not offered in the nav. */
  featureFlags: FeatureFlags;
  vocab: Vocab;
  logoSrc: string | null;
  businessName: string;
  showSetup: boolean;
  /** Nav-row count pills, keyed by href — see Sidebar's renderLink. */
  navBadges?: Record<string, number>;
  themeMode: ThemeMode;
  copilotVoiceEnabled?: boolean;
  copilotToolLabels?: ToolLabels;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotMounted, setCopilotMounted] = useState(false);
  const [welcomeBounce, setWelcomeBounce] = useState(false);
  const isAdonisRoute = pathname === "/adonis" || pathname?.startsWith("/adonis/");

  // Play the one-time damped spring entrance when arriving from /onboarding (?welcome=1),
  // then clean the query parameter so refreshes and normal clicks stay instant.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("welcome") !== "1") return;
    setWelcomeBounce(true);
    params.delete("welcome");
    const qs = params.toString();
    const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", cleanUrl);
    const timer = window.setTimeout(() => setWelcomeBounce(false), 820);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  const toggleCopilot = useCallback(() => {
    if (isAdonisRoute) return;
    setCopilotMounted(true);
    setCopilotOpen((o) => !o);
  }, [isAdonisRoute]);
  // Close the drawer if the operator navigates directly to the full-screen /adonis cockpit.
  useEffect(() => {
    if (isAdonisRoute) setCopilotOpen(false);
  }, [isAdonisRoute]);
  // Contextual workspace sub-panel collapse (Macro left sub-panel beside the 54px rail).
  const [subPanelCollapsed, setSubPanelCollapsed] = useState(false);
  useEffect(() => {
    try {
      setSubPanelCollapsed(localStorage.getItem("adonis-subpanel-collapsed") === "1");
    } catch {}
  }, []);
  const toggleSubPanelCollapsed = () =>
    setSubPanelCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem("adonis-subpanel-collapsed", next ? "1" : "0");
      } catch {}
      return next;
    });

  // Close the mobile drawer whenever the route changes (i.e. on nav).
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  /**
   * The mobile drawer is the ONLY navigation a phone has, and it was a plain
   * conditional <div> with a click-to-close backdrop: no Escape, no focus
   * containment, and nothing returning focus when it closed. Opening it left
   * the keyboard behind the overlay, tabbing walked into the page underneath
   * it, and closing it dropped focus to the top of the document.
   *
   * Handled here rather than by swapping in the Radix dialog the app already
   * uses elsewhere, because the drawer IS the sidebar -- the same component,
   * the same nav, the same collapsed state -- on the far side of a media
   * query. Wrapping it in a dialog on phones and not on desktop would mean
   * two mount paths for one piece of navigation.
   */
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!navOpen) return;
    // Where focus goes back TO. Captured at open, because by the time it
    // closes the hamburger may not be what the operator last touched.
    const opener = hamburgerRef.current;

    // Focus the drawer itself rather than its first link: a screen reader
    // announces the region, and the first Tab still lands on that link.
    drawerRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setNavOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const root = drawerRef.current;
      if (!root) return;
      const focusable = [
        ...root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      // Wrap at both ends, and catch the case where focus has escaped the
      // drawer entirely (a click on the page behind it).
      if (e.shiftKey && (active === first || active === root || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    // The page behind a drawer must not scroll under it.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      opener?.focus();
    };
  }, [navOpen]);

  const bare = isBarePath(pathname);
  const isOnboarding =
    pathname === "/onboarding" || Boolean(pathname?.startsWith("/onboarding/"));
  const isBillingGate =
    pathname === "/billing/activate" || pathname === "/billing/suspended";
  const isFullScreenCall =
    pathname === "/calls/new" || /^\/calls\/[a-z0-9-]+$/i.test(pathname ?? "");

  if (bare || isOnboarding || isFullScreenCall || !user) {
    return <VocabProvider value={vocab}>{children}</VocabProvider>;
  }

  // Billing gate pages lock the tenant out of the rest of the app — render a
  // clean minimal bar (logo + switch account + sign out) instead of a live
  // Sidebar and Copilot FAB where every click bounces right back.
  if (isBillingGate) {
    async function handleGateSignOut() {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      router.push("/login");
      router.refresh();
    }
    return (
      <VocabProvider value={vocab}>
        <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
          <header
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 16,
              padding: "14px clamp(20px, 3vw, 44px)",
              borderBottom: "1px solid var(--hairline)",
              background: "var(--surface-1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Logo src={logoSrc} alt={businessName} height={22} oneColour />
              {businessName && (
                <span style={{ fontSize: 14.5, fontWeight: 500, color: "var(--text-secondary)" }}>
                  {businessName}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              {accounts.length > 1 && (
                <Link
                  href="/select-account"
                  style={{ fontSize: 14, color: "var(--text-secondary)", textDecoration: "underline" }}
                >
                  Switch account
                </Link>
              )}
              <button
                type="button"
                onClick={handleGateSignOut}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  background: "transparent",
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: "6px 12px",
                  fontSize: 14,
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                <LogOut size={14} />
                Sign out
              </button>
            </div>
          </header>
          <main style={{ flex: 1 }}>{children}</main>
        </div>
      </VocabProvider>
    );
  }

  const activeWorkspace = resolveActiveWorkspace(pathname);
  const subPanel = buildSubPanelForWorkspace(activeWorkspace, {
    isAdmin: user.role === "admin",
    tenantSlug,
    schedulingMode,
    featureFlags,
    vocab,
    navBadges,
    showSetup,
  });

  return (
    <VocabProvider value={vocab}>
      {/* One poller for the bell, shared by the rail and top-bar bells. */}
      <NotificationsProvider>
      {/* Cmd+K and the app-wide keymap. Mounted here AND on the root layout's
          Studio branch, which skips this shell entirely. */}
      <CommandK
        isAdmin={user.role === "admin"}
        mode={schedulingMode}
        tenantSlug={tenantSlug}
        vocab={vocab}
        featureFlags={featureFlags}
        showSetup={showSetup}
        onToggleCopilot={activeTenantId ? toggleCopilot : undefined}
      />
      <div
        className={`app-shell${welcomeBounce ? " app-shell--welcome" : ""}${subPanel ? " app-shell--has-subpanel" : ""}`}
      >
        <Sidebar
          user={user}
          accounts={accounts}
          activeTenantId={activeTenantId}
          tenantSlug={tenantSlug}
          schedulingMode={schedulingMode}
          featureFlags={featureFlags}
          logoSrc={logoSrc}
          businessName={businessName}
          showSetup={showSetup}
          navBadges={navBadges}
          themeMode={themeMode}
          open={navOpen}
          drawerRef={drawerRef}
          onClose={() => setNavOpen(false)}
        />
        {subPanel && !subPanelCollapsed && (
          <WorkspaceSubPanel
            panel={subPanel}
            onCollapse={toggleSubPanelCollapsed}
          />
        )}
        {navOpen && (
          <div
            className="app-backdrop"
            onClick={() => setNavOpen(false)}
            aria-hidden="true"
          />
        )}
        <main className="app-main">
          <div className="app-topbar">
            <button
              ref={hamburgerRef}
              className="app-hamburger"
              onClick={() => setNavOpen(true)}
              aria-label="Open menu"
              aria-expanded={navOpen}
              aria-controls="app-nav-drawer"
            >
              <Menu size={22} strokeWidth={1.9} />
            </button>
            <Logo src={logoSrc} alt={businessName} height={22} oneColour />
            <NotificationBell placement="topbar" />
          </div>
          {subPanel && subPanelCollapsed && (
            <button
              type="button"
              className="macro-subpanel-restore"
              onClick={toggleSubPanelCollapsed}
              aria-label={`Show ${subPanel.title} panel`}
              title={`Show ${subPanel.title} panel`}
            >
              <PanelLeftOpen size={15} strokeWidth={1.8} aria-hidden />
              <span>{subPanel.title}</span>
            </button>
          )}
          {children}
        </main>
        {/* Renders nothing. It watches detached carousel generations started in
            this browser and notifies when they finish -- which has to happen
            ABOVE the page, because the operator is invited to navigate away
            from the editor while the run continues on the server. Idle (the
            usual case) it holds no timer and makes no requests. */}
        <GenerationWatcher />
        <UniversalTableSort />
        {activeTenantId && !isAdonisRoute && !copilotOpen && (
          <button
            type="button"
            className="copilot-fab"
            onClick={toggleCopilot}
            aria-label="Open Adonis copilot (Cmd+J)"
            title="Ask Adonis (Cmd+J)"
          >
            <AdonisMark
              size={16}
              pulse={((navBadges?.["/leads"] ?? 0) + (navBadges?.["/communication"] ?? 0)) > 0}
            />
            <span className="copilot-fab-label">Ask Adonis</span>
            <kbd className="copilot-fab-kbd">⌘J</kbd>
          </button>
        )}
        {activeTenantId && copilotMounted && (
          <CopilotDrawer
            open={copilotOpen}
            onOpenChange={setCopilotOpen}
            tenantId={activeTenantId}
            isAdmin={user.role === "admin"}
            firstName={user.name?.trim().split(/\s+/)[0] || null}
            businessName={businessName}
            voiceEnabled={copilotVoiceEnabled}
            toolLabels={copilotToolLabels}
            vocab={vocab}
          />
        )}
      </div>
      </NotificationsProvider>
    </VocabProvider>
  );
}

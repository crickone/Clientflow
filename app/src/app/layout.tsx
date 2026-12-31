import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Toaster } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { CommandK } from "@/components/layout/CommandK";
import { isBarePath } from "@/lib/barePaths";
import { ClientAppFrame, type ClientAppAccountOption } from "@/components/clientapp/ClientAppFrame";
import { ConfirmProvider } from "@/components/ui/ConfirmDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { SpotlightTracker } from "@/components/motion/SpotlightTracker";
import { MotionRoot } from "@/components/motion/MotionRoot";
import {
  getCurrentMembership,
  getSessionUser,
  listActiveMemberships,
} from "@/lib/auth";
import { getClientSession, getCurrentClient, listLinkedClientAccounts } from "@/lib/clientAuth";
import { resolveClientAppCapabilities } from "@/lib/clientapp/capabilities";
import { memberSeesPrograms } from "@/lib/programs/access";
import type { SidebarAccount } from "@/components/layout/Sidebar";
import { resolveCurrentTenant } from "@/lib/db/tenant";
import {
  getTheme,
  getThemeForTenant,
  getVenueType,
  getVenueTypeForTenant,
  getSchedulingMode,
  getSchedulingModeForTenant,
  getFeatureFlags,
  getFeatureFlagsForTenant,
} from "@/lib/settings";
import { hasTimetable } from "@/lib/scheduling/mode";
import { getVocab } from "@/lib/vocabulary";
import {
  DEFAULT_HEADING_FONT,
  DEFAULT_THEME,
  coerceThemeMode,
  themeCss,
  themeForMode,
  THEME_MODE_COOKIE,
} from "@/lib/theme";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getChromeLogoSrc, getClientAppLogoSrcForTenant } from "@/lib/branding";
import { clientAppHost, noteProxiedHost } from "@/lib/clientAppHost";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { Clock3 } from "lucide-react";
import { isSetupDismissed } from "@/lib/setup/steps";
import { getBilling } from "@/lib/billing/engine";
import { countWaitingLeads } from "@/lib/firstContact";
import { countPendingRequests } from "@/lib/cms/requests";
import { countProactiveBuckets } from "@/lib/adonis/proactiveStore";
import { unreadMessages } from "@/lib/dashboard/metrics/communicationQueries";
import { PastDueBanner } from "@/components/billing/PastDueBanner";
import { FacebookProblemBanner } from "@/components/settings/FacebookProblemBanner";
import { connectionProblems } from "@/lib/facebook/health";
import { stuckLeadCounts } from "@/lib/facebook/leadQueue";
import { noteModuleVisit } from "@/lib/analytics/moduleUsage";
import { isModuleOn, pathAllowed, type FeatureFlags } from "@/lib/features";
import { ImpersonationBanner } from "@/components/layout/ImpersonationBanner";
import { TenantTabGuard } from "@/components/layout/TenantTabGuard";
import { UpdateWatcher } from "@/components/system/UpdateWatcher";
import { BUILD_ID } from "@/lib/buildId";
// Side-effect import: boots the daily automation scheduler (birthdays etc.) on
// the server. This is a nodejs-only server component, so better-sqlite3 stays
// out of the edge bundle. Guarded internally against duplicate timers.
import "@/lib/automations/scheduler";
// The voice dialler's own minute-granularity loop (self-starting, like the
// scheduler above). Separate timer on purpose: speed-to-lead is the point of
// automatic calling, and a daily tick would make it a different product.
import "@/lib/voice/runner";
// The dispatch ticker: scheduled email campaigns, scheduled social posts and
// the campaign nurture sequence, sent when their time comes. Self-starts on
// import, same as the two above.
import "@/lib/dispatch/ticker";
// Hourly health snapshots + platform alert sync for the console (Tier 1).
import "@/lib/platform/healthScheduler";
import { CHROME_FONT_VARS, MEMBER_FONT_VARS } from "./fonts";
import { STUDIO_FONT_VARS } from "./studioFonts";
import { TOOL_STEP_LABELS } from "@/lib/assistant/tools";
import { transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import "./globals.css";

// The platform's own icon, for the admin screens. Set here rather than as an
// app/icon.svg file: a file icon outranks every page's own `icons`, which put
// the platform's mark on every client website (site/[siteSlug]/layout.tsx and
// app/layout.tsx set theirs).
const PLATFORM_ICONS: Metadata["icons"] = { icon: { url: "/icon.svg", type: "image/svg+xml" } };

/** The Inbox nav badge. A failed count shows no badge; it never breaks the page. */
function inboxBadge(tenantId: number): number {
  try {
    return unreadMessages(tenantId).total;
  } catch (err) {
    console.error("[nav] inbox badge count failed", err);
    return 0;
  }
}

/** Waiting Adonis Action Queue count for the rail dot/badge. Fail-soft. */
function adonisBadge(tenantId: number): number {
  try {
    return countProactiveBuckets(tenantId).needsReview;
  } catch (err) {
    console.error("[nav] adonis badge count failed", err);
    return 0;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  // No resolvable tenant (logged out, mid-account-selection) → platform brand.
  // Tenant resolution is fail-closed now, so never touch tenant settings here
  // without checking first.
  if (!resolveCurrentTenant()) {
    return {
      title: "AdonisAgent",
      description: "AdonisAgent — management & marketing.",
      icons: PLATFORM_ICONS,
    };
  }
  const profile = getBusinessProfile();
  return {
    title: profile.businessName,
    description: `${profile.businessName} — management & marketing.`,
    icons: PLATFORM_ICONS,
  };
}

export const dynamic = "force-dynamic";

const FONT_VARS = CHROME_FONT_VARS;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Render WITHOUT the admin shell for: public CMS-served sites (/site/*), public
  // form share links (/f/<slug> — Batch 4c), and the full-screen visual editor
  // (/cms/<slug>/studio). The studio still enforces admin auth in its own page;
  // the public routes are allow-listed in middleware. Without this, an anonymous
  // visitor hitting a share link would be wrapped in the logged-out admin
  // sidebar chrome (and getCurrentTenant() below would resolve the unrelated
  // DEFAULT tenant) instead of seeing a standalone branded form.
  const pathname = (await headers()).get("x-pathname") ?? "";
  // A business's domain reaching us through the Worker is live; the member
  // app's emailed links switch to it (lib/clientAppHost.ts).
  noteProxiedHost();
  // Populated once the active tenant is known (see the module gate below);
  // handed to the sidebar so a switched-off module is not offered either.
  let featureFlags: FeatureFlags = {};
  const isStudio = /^\/cms\/[^/]+\/studio(\/|$)/.test(pathname);
  if (pathname.startsWith("/site/") || pathname.startsWith("/f/")) {
    return (
      <html lang="en" className={FONT_VARS}>
        <body>{children}</body>
      </html>
    );
  }

  // The Studio visual editor is also a "bare" route (no admin sidebar/topbar —
  // see above), but unlike /site and /f it's an authenticated, admin-only
  // internal tool (auth enforced in the page itself) that needs the themed
  // confirm dialog for its own destructive actions (e.g. discarding unsaved
  // edits — see StudioShell's discard()) plus toast feedback for its
  // save/upload calls (StudioShell calls toast.success/toast.error directly).
  // ConfirmProvider and Toaster are both self-contained (no MotionRoot
  // dependency), so they're mounted here rather than pulling in the full
  // AppShell/MotionRoot stack this route intentionally opts out of. Scoped to
  // isStudio only — /site and /f stay exactly as bare as before, so
  // public-site bundles don't pick up Radix Dialog for a dialog they never use.
  if (isStudio) {
    // Cmd+K comes too. Opting out of the sidebar is not opting out of the app:
    // the Studio is a full-screen tool an operator sits in for an hour, and
    // being the one authenticated screen where the app-wide shortcut dies is
    // exactly the drift the palette was built to avoid. The context AppShell
    // would have supplied is resolved here instead, guarded on an active
    // membership because tenant settings are fail-closed (the Studio page
    // enforces the admin check itself).
    const studioUser = await getSessionUser();
    const studioMembership = studioUser ? getCurrentMembership() : null;
    return (
      <html lang="en" className={FONT_VARS}>
        <body>
          <ConfirmProvider>{children}</ConfirmProvider>
          {studioUser && studioMembership ? (
            <CommandK
              isAdmin={studioUser.role === "admin"}
              mode={getSchedulingMode()}
              tenantSlug={studioMembership.tenant.slug}
              vocab={getVocab(getVenueType())}
              featureFlags={getFeatureFlags()}
            />
          ) : null}
          <Toaster
            position="top-right"
            closeButton
            toastOptions={{ className: "ui-toast" }}
          />
        </body>
      </html>
    );
  }

  // Client mobile app (`/app`) — its own branded, phone-width shell (no coach
  // chrome). Theme + logo resolve to the signed-in client's tenant.
  if (pathname === "/app" || pathname.startsWith("/app/")) {
    // Tenant branding only resolves once a member is signed in (their session
    // pins the tenant). Logged out (/app/login, /app/reset) there is NO tenant
    // to brand for — render neutral chrome rather than any tenant's.
    // On a business's own domain (www.gym.ie/app) the domain names the
    // business, so even the signed-out login screen wears its brand.
    const appHost = clientAppHost();
    const clientTenant = appHost ? null : resolveCurrentTenant();
    // Respect the business owner's full Member App theme (background, accent,
    // display font, body font, and corner style) configured in /my-app.
    const rawClientTheme = appHost
      ? getThemeForTenant(appHost.tenantId)
      : clientTenant
        ? getTheme()
        : DEFAULT_THEME;
    // Default legacy "helvetica-now" headings to Clash Display only if unchanged? No:
    // honour whatever headingFont the business saved directly.
    const clientThemeStyle = themeCss(rawClientTheme);
    const clientLogo = appHost
      ? getClientAppLogoSrcForTenant(appHost.tenantId)
      : clientTenant
        ? getClientAppLogoSrcForTenant(clientTenant.id)
        : null;
    const clientBusiness = appHost
      ? getBusinessProfileForTenant(appHost.tenantId).businessName
      : clientTenant
        ? getBusinessProfile().businessName
        : "";
    const appThemeColor = rawClientTheme.bg;
    const hexNorm = (appThemeColor || "#0C0C0E").replace("#", "").trim();
    const isMemberDark = (() => {
      if (hexNorm.length !== 6) return true;
      const r = parseInt(hexNorm.slice(0, 2), 16);
      const g = parseInt(hexNorm.slice(2, 4), 16);
      const b = parseInt(hexNorm.slice(4, 6), 16);
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return true;
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
    })();
    const memberThemeAttr = isMemberDark ? "dark" : "light";
    const memberRadiusAttr = rawClientTheme.radiusStyle ?? "balanced";
    const memberHtmlClasses = `${FONT_VARS} ${MEMBER_FONT_VARS} ${STUDIO_FONT_VARS}`;
    const appHead = (
      <head>
        <link rel="manifest" href="/app/pwa/manifest" />
        <link rel="apple-touch-icon" href="/app/pwa/icon" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        {clientBusiness && <meta name="apple-mobile-web-app-title" content={clientBusiness} />}
        <meta name="theme-color" content={appThemeColor} />
      </head>
    );

    // Client-app billing gate (spec §6). A member's access follows their gym's
    // billing status, resolved from the CLIENT session's own tenant (never the
    // staff-first `db` proxy). When the gym is suspended / cancelled / not yet
    // activated, members see a friendly "paused" screen instead of the app.
    // /app/login stays reachable so login never loops; past_due keeps access
    // (only the owner is nudged, via the staff-side banner).
    const isBareClientAuth = pathname === "/app/login" || pathname === "/app/reset" || pathname === "/app/rebook";
    if (!isBareClientAuth) {
      const clientSession = getClientSession();
      if (clientSession) {
        const cBilling = getBilling(clientSession.tenantId);
        if (
          cBilling &&
          !cBilling.billingExempt &&
          (cBilling.status === "suspended" ||
            cBilling.status === "cancelled" ||
            cBilling.status === "pending_payment")
        ) {
          return (
            <html lang="en" className={FONT_VARS}>
              {appHead}
              <body>
                <style id="tenant-theme" dangerouslySetInnerHTML={{ __html: clientThemeStyle }} />
                <div
                  style={{
                    minHeight: "100dvh",
                    display: "grid",
                    placeItems: "center",
                    padding: "24px",
                    textAlign: "center",
                    fontFamily: "var(--font-body), system-ui, sans-serif",
                  }}
                >
                  <div style={{ maxWidth: 340 }}>
                    <div style={{ marginBottom: 14, color: "var(--text-tertiary)" }} aria-hidden>
                      <Clock3 size={40} strokeWidth={1.5} />
                    </div>
                    <h1 style={{ fontSize: 20, margin: "0 0 8px", fontFamily: "var(--font-heading), sans-serif" }}>
                      {clientBusiness} is temporarily unavailable
                    </h1>
                    <p style={{ color: "var(--text-secondary)", fontSize: 14.5, lineHeight: 1.55, margin: 0 }}>
                      The app is paused right now. Please check back soon, or contact {clientBusiness} directly if you
                      need anything in the meantime.
                    </p>
                  </div>
                </div>
              </body>
            </html>
          );
        }
      }
    }
    // The Programs tab + tenant module flags, scheduling mode & linked multi-business accounts for the Client App.
    let showPrograms = false;
    let showClasses = true;
    let showRecovery = false;
    let showFixtures = false;
    let showNutrition = true;
    let showWorkouts = true;
    let isClinic = false;
    let linkedAccounts: ClientAppAccountOption[] = [];
    let memberInitials: string | null = null;
    if (!isBareClientAuth) {
      const clientSession = getClientSession();
      if (clientSession) {
        try {
          linkedAccounts = listLinkedClientAccounts(clientSession, appHost?.tenantId ?? null).map((a) => ({
            tenantId: a.tenantId,
            businessName: a.businessName,
            venueLabel: a.venueType === "gaa_club" ? "GAA club" : a.venueType === "gym" ? "Gym" : "Clinic",
            logoSrc: a.logoSrc,
            isCurrent: a.isCurrent,
          }));
        } catch (err) {
          console.error("[clientapp] failed to list linked accounts:", err);
        }
        const cFlags = getFeatureFlagsForTenant(clientSession.tenantId);
        if (!isModuleOn(cFlags, "client_app")) {
          return (
            <html lang="en" className={FONT_VARS}>
              {appHead}
              <body>
                <style id="tenant-theme" dangerouslySetInnerHTML={{ __html: clientThemeStyle }} />
                <div
                  style={{
                    minHeight: "100dvh",
                    display: "grid",
                    placeItems: "center",
                    padding: "24px",
                    textAlign: "center",
                    fontFamily: "var(--font-body), system-ui, sans-serif",
                  }}
                >
                  <div style={{ maxWidth: 340 }}>
                    <h1 style={{ fontSize: 20, margin: "0 0 8px", fontFamily: "var(--font-heading), sans-serif" }}>
                      {clientBusiness || "Client app"} is unavailable
                    </h1>
                    <p style={{ color: "var(--text-secondary)", fontSize: 14.5, lineHeight: 1.55, margin: 0 }}>
                      The member app is currently switched off for this business. Please contact{" "}
                      {clientBusiness || "the team"} directly if you need help.
                    </p>
                  </div>
                </div>
              </body>
            </html>
          );
        }
        const cCaps = resolveClientAppCapabilities({
          venueType: getVenueTypeForTenant(clientSession.tenantId),
          schedulingMode: getSchedulingModeForTenant(clientSession.tenantId),
          flags: cFlags,
        });
        isClinic = cCaps.isClinicOnly;
        showClasses = cCaps.showClasses;
        showRecovery = cCaps.showRecoveryTab;
        showFixtures = cCaps.showFixtures;
        showNutrition = cCaps.showNutrition;
        showWorkouts = cCaps.showWorkouts;
        if (pathname.startsWith("/app/timetable") && !showClasses) redirect("/app");
        if (pathname.startsWith("/app/recovery") && !showRecovery) redirect("/app");
        if (pathname.startsWith("/app/fixtures") && !showFixtures) redirect("/app");
        if (pathname.startsWith("/app/nutrition") && !showNutrition) redirect("/app");
        if (pathname.startsWith("/app/workouts") && !showWorkouts) redirect("/app");
      }
      try {
        const currentClient = getCurrentClient();
        showPrograms = memberSeesPrograms(currentClient);
        if (currentClient?.client) {
          const f = (currentClient.client.firstName ?? "").trim();
          const l = (currentClient.client.lastName ?? "").trim();
          const raw = `${f.slice(0, 1)}${l.slice(0, 1)}`.toUpperCase() || f.slice(0, 2).toUpperCase();
          memberInitials = raw || null;
        }
      } catch (err) {
        console.error("[programs] could not resolve the member for the tab bar:", err);
      }
    }

    return (
      <html lang="en" className={memberHtmlClasses} data-member-app="1" data-member-theme={memberThemeAttr} data-member-radius={memberRadiusAttr}>
        {appHead}
        <body>
          <style id="tenant-theme" dangerouslySetInnerHTML={{ __html: clientThemeStyle }} />
          <MotionRoot>
            <SpotlightTracker />
            <ConfirmProvider>
              <ClientAppFrame
                logoSrc={clientLogo}
                businessName={clientBusiness}
                showClasses={showClasses}
                showRecovery={showRecovery}
                showFixtures={showFixtures}
                showNutrition={showNutrition}
                showWorkouts={showWorkouts}
                showPrograms={showPrograms && !isClinic}
                isClinic={isClinic}
                linkedAccounts={linkedAccounts}
                memberInitials={memberInitials}
              >
                {children}
              </ClientAppFrame>
            </ConfirmProvider>
          </MotionRoot>
          <Toaster position="top-center" toastOptions={{ className: "ui-toast" }} />
        </body>
      </html>
    );
  }

  const user = await getSessionUser();

  // Central guard: an authenticated identity with no resolved clinic (a
  // multi-clinic user who hasn't chosen) is sent to /select-account on any
  // non-bare page, so individual pages don't each need the check. Single-clinic
  // users auto-resolve in getCurrentMembership and never trip this.
  let accounts: SidebarAccount[] = [];
  let activeTenantId: number | null = null;
  let showPastDue = false;
  let facebookProblem: { problem: string | null; waitingLeads: number } | null = null;
  const current = user ? getCurrentMembership() : null;
  if (user) {
    const bare = isBarePath(pathname);
    if (!bare && !current) {
      redirect("/select-account");
    }
    if (current) {
      activeTenantId = current.tenant.id;
      const memberships = await listActiveMemberships(user.id);
      accounts = memberships.map((m) => ({
        tenantId: m.tenantId,
        name: m.name,
        role: m.role,
      }));

      // Billing gate (spec §6): only when a tenant_billing row exists and isn't
      // exempt. The billing/dev-pay screens + API + the bare auth pages must stay
      // reachable, else a pending/suspended tenant can never pay (and the
      // must-change-password guard would ping-pong with this redirect).
      const billing = getBilling(current.tenant.id);
      if (billing && !billing.billingExempt) {
        const onExempt =
          bare ||
          pathname.startsWith("/billing") ||
          (process.env.NODE_ENV !== "production" && pathname.startsWith("/dev/pay")) ||
          pathname.startsWith("/api/");
        if (!onExempt && billing.status === "pending_payment") redirect("/billing/activate");
        if (!onExempt && billing.status === "suspended") redirect("/billing/suspended");
        showPastDue = billing.status === "past_due";
      }

      // Facebook stopped accepting the connection, or lead ads are stuck:
      // admins see it on every page until it is fixed. Fail-soft.
      if (current.role === "admin" && !bare) {
        try {
          const problems = connectionProblems(current.tenant.id);
          const { waiting, failed } = stuckLeadCounts(current.tenant.id);
          if (problems.length || waiting + failed) {
            facebookProblem = {
              problem: problems.length ? problems.map((p) => (p.kind === "ads" ? "your ad account" : p.name)).join(" and ") : null,
              waitingLeads: waiting + failed,
            };
          }
        } catch (err) {
          console.error("[layout] facebook health read failed:", err);
        }
      }

      // Tier 4 console: which modules this business opens. Buffered in memory,
      // never a write here. Platform staff opening the business through the
      // console are not the business using it, so they are not counted.
      if (!bare && !pathname.startsWith("/api/") && !current.impersonation) {
        try {
          noteModuleVisit(current.tenant.id, pathname);
        } catch {
          /* counting must never break a page */
        }
      }
      // Module gate (Platform Console v2, slice 4). A module switched off in
      // the console is not merely hidden from the sidebar: its routes are
      // refused here, the one place that sees both the tenant and the path.
      // Unset flags mean every module is on, so a tenant nobody has touched
      // behaves exactly as before. See @/lib/features.
      featureFlags = getFeatureFlags();
      if (!bare && !pathname.startsWith("/api/") && !pathAllowed(featureFlags, pathname)) {
        redirect("/dashboard");
      }
    }
  } else if (!isBarePath(pathname) && !pathname.startsWith("/open")) {
    // A session cookie that no longer resolves to a user: revoked by a
    // password reset (completeUserReset drops every session), expired, or
    // signed out elsewhere. Middleware only checks the cookie EXISTS — the
    // edge runtime cannot reach SQLite — so these requests sail through, and
    // the page then throws TenantResolutionError the moment it touches the
    // tenant DB. The operator sees a raw 500 on an app they are simply signed
    // out of. Send them to sign in instead.
    //
    // /open is exempt: it is the platform's pre-session token handoff, which
    // by design arrives without a session and creates one.
    redirect("/login");
  }

  // Tenant chrome (theme, logo, vocabulary) resolves only with an active
  // membership. Bare pages (login, select-account, change-password,
  // accept-invite) render platform-neutral chrome — tenant resolution is
  // fail-closed, so touching tenant settings here without a membership throws.
  const vocab = getVocab(current ? getVenueType() : "clinic");
  const logoSrc = current ? getChromeLogoSrc() : null;
  const businessName = current ? getBusinessProfile().businessName : "";
  // App light/dark mode — a per-browser choice (the `ui-theme` cookie), read
  // here so the SSR'd palette matches from the first paint (no flash). Every
  // account looks the same: colours come from the mode preset and the heading
  // font is the platform default (per-tenant appearance settings were removed
  // 2026-10-07).
  const themeMode = coerceThemeMode((await cookies()).get(THEME_MODE_COOKIE)?.value);
  const themeStyle = themeCss(themeForMode(themeMode));
  const tenantSlug = current ? current.tenant.slug : "";
  const schedulingMode = current ? getSchedulingMode() : "appointments";
  // Single cheap KV read (never the full getSetupSummary()) — safe to run on
  // every page. Guarded on `current` (not just `user`) because isSetupDismissed
  // touches the tenant-scoped `db` proxy, which throws when no tenant is
  // resolved (e.g. a signed-in multi-account user still on /select-account).
  const showSetup = current ? !isSetupDismissed() : false;
  // Sidebar nav badges — cheap, indexed-ish per-tenant counts only (no full
  // feed fetches). Keyed by nav href; Sidebar shows a pill only when > 0.
  // Requests is admin-only (mirrors the Sites nav link's adminOnly gate), so
  // that count is skipped entirely for non-admins rather than computed unused.
  const navBadges: Record<string, number> = current
    ? {
        "/adonis": pathAllowed(featureFlags, "/adonis") ? adonisBadge(current.tenant.id) : 0,
        "/leads": countWaitingLeads(),
        "/cms": user?.role === "admin" ? countPendingRequests() : 0,
        // Same count as the dashboard's "Unread messages": unread email + unread chats.
        // Only when the Inbox is in the sidebar: the module is on (every role sees it).
        "/communication": pathAllowed(featureFlags, "/communication") ? inboxBadge(current.tenant.id) : 0,
      }
    : {};
  return (
    <html lang="en" className={FONT_VARS} data-theme={themeMode}>
      <body>
        {/* App theme (light/dark preset + tenant heading font) — injected after
            globals.css so the derived palette wins. data-theme on <html> lets
            CSS key off the active mode (e.g. the /adonis mark swap). */}
        <style id="tenant-theme" dangerouslySetInnerHTML={{ __html: themeStyle }} />
        {/* Which clinic this HTML was rendered for. Every /api call carries it
            back so a tab left open while another switched account fails loudly
            instead of writing to the wrong business — see @/lib/api/tenantStamp. */}
        <TenantTabGuard tenantId={activeTenantId} />
        {user ? <UpdateWatcher build={BUILD_ID} /> : null}
        {/* Staff "Add to Home Screen": iPhone only allows alerts (lib/notifications)
            for a site opened from the Home Screen. React hoists these into <head>. */}
        {current ? (
          <>
            <link rel="manifest" href="/staff.webmanifest" />
            <meta name="apple-mobile-web-app-capable" content="yes" />
            <meta name="mobile-web-app-capable" content="yes" />
          </>
        ) : null}
        <div className="grain" aria-hidden />
        <MotionRoot>
          <SpotlightTracker />
          <TooltipProvider delayDuration={300}>
            <ConfirmProvider>
              <AppShell
                vocab={vocab}
                logoSrc={logoSrc}
                businessName={businessName}
                accounts={accounts}
                activeTenantId={activeTenantId}
                tenantSlug={tenantSlug}
                schedulingMode={schedulingMode}
                featureFlags={featureFlags}
                showSetup={showSetup}
                navBadges={navBadges}
                themeMode={themeMode}
                copilotVoiceEnabled={transcribeConfigured()}
                copilotToolLabels={TOOL_STEP_LABELS}
                user={
                  user
                    ? {
                        id: user.id,
                        email: user.email,
                        name: user.name,
                        role: user.role,
                      }
                    : null
                }
              >
                {current?.impersonation ? (
                  <ImpersonationBanner
                    businessName={businessName}
                    reason={current.impersonation.reason}
                  />
                ) : null}
                {showPastDue ? <PastDueBanner isAdmin={current?.role === "admin"} /> : null}
                {facebookProblem ? <FacebookProblemBanner {...facebookProblem} /> : null}
                {children}
              </AppShell>
            </ConfirmProvider>
          </TooltipProvider>
        </MotionRoot>
        <Toaster position="top-right" closeButton toastOptions={{ className: "ui-toast" }} />
      </body>
    </html>
  );
}

"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useState, useTransition } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { EASE, DUR } from "@/lib/motion";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import type { ThemeMode } from "@/lib/theme";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/DropdownMenu";
import {
  Activity,
  BarChart3,
  Binoculars,
  Building2,
  Target,
  Bot,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Check,
  CheckSquare,
  ChevronsUpDown,
  Clapperboard,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Dumbbell,
  Gift,
  Globe,
  GraduationCap,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Package as PackageIcon,
  ReceiptText,
  Rocket,
  Salad,
  Search,
  Send,
  Settings as SettingsIcon,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trophy,
  UserCog,
  Users,
  Video,
  BookUser,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { LogoLoader, finishSwitchLoader } from "@/components/ui/LogoLoader";
import { useVocab } from "@/components/providers/VocabProvider";
import { Logo } from "@/components/ui/Logo";
import type { Vocab } from "@/lib/vocabulary";
import { pathAllowed, type FeatureFlags } from "@/lib/features";
import { modeAllows, type SchedulingMode } from "@/lib/scheduling/mode";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import {
  ADONIS_LINK_DEF,
  DASHBOARD_LINK_DEF,
  NAV_GROUP_DEFS,
  NAV_TOP_DEFS,
  PALETTE_SUB_GROUP_DEFS,
  type NavGroupDef,
  type NavIconKey,
  type NavLinkDef,
} from "@/lib/ui/navStructure";
import {
  buildPrimaryRailWorkspaces,
  resolveActiveWorkspace,
} from "@/lib/ui/workspaceNav";

export type SidebarUser = {
  id: number;
  email: string;
  name: string | null;
  role: "admin" | "staff";
};

/** A clinic the signed-in identity can switch into (plain, client-safe shape). */
export type SidebarAccount = {
  tenantId: number;
  name: string;
  role: "admin" | "staff";
};

type NavLink = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
  /** Restrict this item to specific tenant slugs (e.g. Renova-only modules). */
  tenants?: string[];
  /** Show only when this scheduling mode is active (Appointments vs Timetable). */
  mode?: "appointments" | "timetable";
  /** Highlight only on an exact path match (not startsWith). */
  exact?: boolean;
  /** When set, the label is taken from the active venue vocabulary. */
  labelKey?: keyof Vocab;
  /** Show a small nudge dot at the row's right edge. */
  dot?: boolean;
};
type NavGroup = {
  label: string;
  /** When set, the heading is taken from the active venue vocabulary ("Coaching" on a gym, "Programmes" in a clinic). */
  labelKey?: keyof Vocab;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
  /** Children may themselves be groups — the sidebar renders up to two levels of nesting. */
  children: NavEntry[];
};
type NavEntry = NavLink | NavGroup;

const isGroup = (e: NavEntry): e is NavGroup => "children" in e;

/** True if `item`'s href matches (or is the route family of) the current path. */
function isActiveLink(
  item: NavLink,
  pathname: string | null,
  schedulingMode: SchedulingMode,
): boolean {
  if (!pathname) return false;
  if (item.href === "/dashboard") return pathname === "/dashboard" || pathname === "/" || pathname.startsWith("/dashboard/");
  if (item.href === "/adonis") return pathname.startsWith("/adonis");
  if (item.href === "/clients") return pathname.startsWith("/clients") || pathname.startsWith("/contacts");
  if (item.href === "/appointments") {
    return (
      pathname.startsWith("/appointments") ||
      ((schedulingMode === "appointments" || schedulingMode === "hybrid") && pathname.startsWith("/calendar"))
    );
  }
  if (item.href === "/timetable") {
    return (
      pathname.startsWith("/timetable") ||
      pathname.startsWith("/attendance") ||
      (schedulingMode === "timetable" && pathname.startsWith("/calendar"))
    );
  }
  if (item.href === "/marketing/campaigns") {
    return (
      pathname.startsWith("/marketing/campaigns") ||
      pathname.startsWith("/marketing/schedule") ||
      pathname.startsWith("/marketing/calendar") ||
      pathname.startsWith("/marketing/research")
    );
  }
  if (item.href === "/packages") {
    return (
      pathname.startsWith("/packages") ||
      pathname.startsWith("/vouchers") ||
      (schedulingMode === "appointments" && pathname.startsWith("/memberships"))
    );
  }
  if (item.href === "/memberships") {
    return (
      pathname.startsWith("/memberships") ||
      pathname.startsWith("/session-packages") ||
      (schedulingMode === "timetable" && pathname.startsWith("/vouchers"))
    );
  }
  if (item.href === "/settings") {
    return pathname.startsWith("/settings") || pathname.startsWith("/my-app") || pathname.startsWith("/change-password");
  }
  return item.exact ? pathname === item.href : pathname.startsWith(item.href);
}

const ICONS: Record<NavIconKey, typeof LayoutDashboard> = {
  adonis: Bot,
  home: LayoutDashboard,
  activity: Activity,
  inbox: MessagesSquare,
  calls: Video,
  tasks: CheckSquare,
  leads: Sparkles,
  people: Users,
  contacts: BookUser,
  appointments: CalendarDays,
  timetable: CalendarRange,
  diary: CalendarClock,
  reports: BarChart3,
  campaigns: Megaphone,
  outreach: Building2,
  contentStudio: Clapperboard,
  ads: Target,
  broadcasts: Send,
  whatsapp: MessageCircle,
  automations: Zap,
  website: Globe,
  competitors: Binoculars,
  calendar: Calendar,
  programmes: GraduationCap,
  nutrition: Salad,
  workouts: Dumbbell,
  forms: ClipboardList,
  attendance: ClipboardCheck,
  commerce: ShoppingBag,
  receipts: ReceiptText,
  memberships: CreditCard,
  packagePlans: PackageIcon,
  bundles: PackageIcon,
  vouchers: Gift,
  settings: SettingsIcon,
  staff: UserCog,
  clientApp: Smartphone,
  training: GraduationCap,
  setup: Rocket,
  squads: Shield,
  fixtures: Trophy,
};

const toNavLink = (def: NavLinkDef): NavLink => {
  const { iconKey, ...rest } = def;
  return { ...rest, icon: ICONS[iconKey] };
};

const toNavGroup = (def: NavGroupDef): NavGroup => ({
  label: def.label,
  labelKey: def.labelKey,
  icon: ICONS[def.iconKey],
  adminOnly: def.adminOnly,
  children: def.children.map(toNavLink),
});

/** The flagship item — pinned above Home, rendered with the ADONIS mark. */
export const ADONIS_LINK: NavLink = toNavLink(ADONIS_LINK_DEF);
export const DASHBOARD_LINK: NavLink = toNavLink(DASHBOARD_LINK_DEF);

/**
 * Core daily destinations (flat at the top of the rail), followed by four
 * single-level headed sections. Exported alongside PALETTE_SUB_GROUPS so
 * CommandPalette (Cmd+K) indexes the exact same tree + workspace sub-tabs.
 */
export const NAV_TOP: NavLink[] = NAV_TOP_DEFS.map(toNavLink);
export const NAV_GROUPS: NavGroup[] = NAV_GROUP_DEFS.map(toNavGroup);
export const PALETTE_SUB_GROUPS: NavGroup[] = PALETTE_SUB_GROUP_DEFS.map(toNavGroup);

function initialsFor(name: string | null | undefined, fallback: string): string {
  const clean = (name ?? "").trim();
  if (!clean) return fallback.slice(0, 2).toUpperCase() || "A";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function Sidebar({
  user,
  accounts,
  activeTenantId,
  tenantSlug,
  schedulingMode,
  featureFlags,
  logoSrc,
  businessName,
  showSetup,
  navBadges = {},
  themeMode,
  open = false,
  drawerRef,
  onClose,
}: {
  user: SidebarUser;
  accounts: SidebarAccount[];
  activeTenantId: number | null;
  tenantSlug: string;
  schedulingMode: SchedulingMode;
  /** Modules this business has. A switched-off module's links are not rendered. */
  featureFlags: FeatureFlags;
  logoSrc: string | null;
  businessName: string;
  showSetup: boolean;
  /** Nav-row count pills, keyed by href (e.g. `{ "/leads": 3 }`). 0/absent = no pill. */
  navBadges?: Record<string, number>;
  themeMode: ThemeMode;
  open?: boolean;
  /** Set by AppShell so the mobile drawer's focus trap can reach this
   *  element. Absent on desktop, where there is no trap. */
  drawerRef?: React.Ref<HTMLElement>;
  onClose?: () => void;
}) {
  const vocab = useVocab();
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);
  const [railMenuOpen, setRailMenuOpen] = useState(false);
  const [railBellOpen, setRailBellOpen] = useState(false);
  const [railAccountOpen, setRailAccountOpen] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    navRef.current?.querySelector(".nav-link--active")?.scrollIntoView({ block: "nearest" });
    // Release click focus on rail links after route navigation so the rail folds
    // back cleanly to 54px once the pointer moves away.
    const active = document.activeElement;
    if (active instanceof HTMLElement && railRef.current?.contains(active)) {
      active.blur();
    }
  }, [pathname]);

  const isAdmin = user.role === "admin";
  const activeWorkspace = resolveActiveWorkspace(pathname);

  const railWorkspaces = buildPrimaryRailWorkspaces({
    isAdmin,
    tenantSlug,
    schedulingMode,
    featureFlags,
    vocab,
    navBadges,
    showSetup,
  });

  const railPinned = railMenuOpen || railBellOpen || railAccountOpen;
  const userInitials = initialsFor(user.name, user.email);
  const businessInitials = initialsFor(businessName, "A");

  // Mobile drawer filtering (full labeled navigation for phones).
  const linkAllowed = (l: NavLink) =>
    (!l.adminOnly || isAdmin) &&
    (!l.tenants || l.tenants.includes(tenantSlug)) &&
    modeAllows(l.mode, schedulingMode) &&
    pathAllowed(featureFlags, l.href) &&
    (l.href !== "/setup" || showSetup);
  const filterEntry = (e: NavEntry): NavEntry | null => {
    if (isGroup(e)) {
      if (e.adminOnly && !isAdmin) return null;
      const children = e.children.map(filterEntry).filter((c): c is NavEntry => c !== null);
      return children.length ? { ...e, children } : null;
    }
    return linkAllowed(e) ? e : null;
  };
  const showAdonis = linkAllowed(ADONIS_LINK);
  const showDashboard = linkAllowed(DASHBOARD_LINK);
  const visibleGroups = NAV_GROUPS.map((g) => filterEntry(g) as NavGroup | null).filter(
    (g): g is NavGroup => g !== null,
  );
  const topLinks = NAV_TOP.filter(linkAllowed);

  async function signOut() {
    setSigningOut(true);
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  function openSearchPalette() {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("adonis:open-palette"));
    }
  }

  const navRowStyle: CSSProperties = {
    position: "relative",
    isolation: "isolate",
    display: "flex",
    alignItems: "center",
    gap: 11,
    padding: "9px 13px",
    margin: "1px 0",
    borderRadius: "var(--radius)",
    fontFamily: "var(--font-body), sans-serif",
    fontSize: 15,
    fontWeight: 500,
    letterSpacing: "-0.005em",
    transition: "background 0.15s var(--ease), color 0.15s var(--ease)",
  };

  function renderMobileLink(item: NavLink) {
    const active = isActiveLink(item, pathname, schedulingMode);
    const Icon = item.icon;
    const badge = navBadges[item.href] ?? 0;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn("nav-link nav-link--slide", active && "nav-link--active")}
        style={navRowStyle}
        onMouseEnter={() => setHoverKey(item.href)}
      >
        {!active && hoverKey === item.href && (
          <motion.span
            layoutId="nav-hover-pill"
            aria-hidden
            className="nav-hover-pill"
            transition={{ duration: DUR.base, ease: [...EASE] }}
          />
        )}
        {active && (
          <motion.span
            layoutId="nav-active-bar"
            aria-hidden
            className="nav-active-bar"
            style={{ position: "absolute", left: 0, top: 5, bottom: 5, width: 3, background: "var(--accent)" }}
            transition={{ duration: DUR.base, ease: [...EASE] }}
          />
        )}
        <Icon size={16} strokeWidth={1.75} />
        <span className="nav-label">{item.labelKey ? vocab[item.labelKey] : item.label}</span>
        {badge > 0 && (
          <span
            className="nav-badge"
            style={{
              marginLeft: "auto",
              flexShrink: 0,
              minWidth: 17,
              height: 17,
              padding: "0 5px",
              borderRadius: 999,
              background: "var(--accent-soft)",
              color: "var(--accent-ink)",
              fontFamily: "var(--font-mono), ui-monospace, monospace",
              fontSize: 11,
              fontWeight: 700,
              lineHeight: "17px",
              textAlign: "center",
            }}
          >
            {badge > 99 ? "99+" : badge}
          </span>
        )}
        {item.dot && (
          <span
            aria-hidden
            style={{
              marginLeft: badge > 0 ? 6 : "auto",
              width: 7,
              height: 7,
              borderRadius: "50%",
              background: "var(--macro-dot, #5b95ff)",
              flexShrink: 0,
            }}
          />
        )}
      </Link>
    );
  }

  function renderMobileAdonisLink(item: NavLink) {
    const active = isActiveLink(item, pathname, schedulingMode);
    const attention = navBadges["/adonis"] ?? 0;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn("nav-link nav-link--slide nav-adonis", active && "nav-link--active")}
        style={{
          ...navRowStyle,
          color: active ? "var(--accent-ink)" : "var(--accent)",
          fontWeight: 700,
        }}
      >
        <AdonisMark size={18} pulse={attention > 0} />
        <span className="nav-label">{item.label}</span>
        {attention > 0 && (
          <span
            className="nav-badge"
            style={{
              marginLeft: "auto",
              flexShrink: 0,
              minWidth: 18,
              height: 18,
              padding: "0 5px",
              borderRadius: 999,
              background: "var(--accent-soft)",
              color: "var(--accent-ink)",
              fontFamily: "var(--font-mono), ui-monospace, monospace",
              fontSize: 11,
              fontWeight: 700,
              lineHeight: "18px",
              textAlign: "center",
            }}
          >
            {attention > 99 ? "99+" : attention}
          </span>
        )}
      </Link>
    );
  }

  return (
    <>
      {/* ── Desktop Macro-style slim hover rail (54px at rest, floats to 224px on hover) ── */}
      <div className="macro-rail-slot" aria-label="Primary navigation">
        <nav
          ref={railRef}
          className="macro-rail"
          data-pinned={railPinned ? "true" : undefined}
          onMouseLeave={() => {
            if (railPinned) return;
            const active = document.activeElement;
            if (active instanceof HTMLElement && railRef.current?.contains(active)) {
              active.blur();
            }
          }}
        >
          {/* Top business logo + account switcher + quick Search (Cmd+K) */}
          <div className="macro-rail-top">
            {accounts.length >= 2 ? (
              <RailAccountSwitcher
                accounts={accounts}
                activeTenantId={activeTenantId}
                logoSrc={logoSrc}
                businessName={businessName}
                initials={businessInitials}
                onOpenChange={setRailAccountOpen}
              />
            ) : (
              <Link
                href="/dashboard"
                className="macro-rail-brand"
                aria-label={businessName || "Home"}
              >
                <span className="macro-rail-brand-compact" aria-hidden>
                  {logoSrc ? (
                    <Logo src={logoSrc} alt={businessName} height={22} oneColour />
                  ) : (
                    <span className="macro-rail-brand-mark">{businessInitials}</span>
                  )}
                </span>
                <span className="macro-rail-brand-full">
                  <span className="macro-rail-brand-logo">
                    <Logo src={logoSrc} alt={businessName} height={24} oneColour />
                  </span>
                </span>
              </Link>
            )}

            <button
              type="button"
              className="macro-rail-item"
              onClick={openSearchPalette}
              aria-label="Search or jump to page (Cmd+K)"
            >
              <span className="macro-rail-ic">
                <Search size={17} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="macro-rail-label">Search</span>
              <kbd className="macro-rail-kbd">⌘K</kbd>
            </button>
          </div>

          <div className="macro-rail-divider" aria-hidden />

          {/* Primary workspace icons */}
          <div className="macro-rail-main">
            {railWorkspaces.map((ws) => {
              const active = activeWorkspace === ws.id;
              const Icon = ICONS[ws.iconKey];
              return (
                <Link
                  key={ws.id}
                  href={ws.href}
                  className={`macro-rail-item${active ? " is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  aria-label={ws.badge > 0 ? `${ws.label}, ${ws.badge} needing attention` : ws.label}
                >
                  <span className="macro-rail-ic">
                    {ws.id === "adonis" ? (
                      <AdonisMark size={18} />
                    ) : (
                      <Icon size={18} strokeWidth={1.75} aria-hidden />
                    )}
                    {ws.hasDot && <span className="macro-rail-dot" aria-hidden />}
                  </span>
                  <span className="macro-rail-label">{ws.label}</span>
                  {ws.badge > 0 && (
                    <span className="macro-rail-count tabular" aria-hidden>
                      {ws.badge > 99 ? "99+" : ws.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>

          {/* Bottom utilities: Notifications, Guide, Theme, Settings, Profile */}
          <div className="macro-rail-foot">
            <NotificationBell placement="rail" onOpenChange={setRailBellOpen} />

            <Link
              href="/guide"
              className={`macro-rail-item${activeWorkspace === "guide" ? " is-active" : ""}`}
              aria-current={activeWorkspace === "guide" ? "page" : undefined}
              aria-label="How-to guide"
            >
              <span className="macro-rail-ic">
                <HelpCircle size={18} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="macro-rail-label">How-to guide</span>
            </Link>

            <ThemeToggle initialMode={themeMode} variant="rail" />

            <Link
              href="/settings"
              className={`macro-rail-item${activeWorkspace === "settings" ? " is-active" : ""}`}
              aria-current={activeWorkspace === "settings" ? "page" : undefined}
              aria-label="Settings"
            >
              <span className="macro-rail-ic">
                <SettingsIcon size={18} strokeWidth={1.75} aria-hidden />
                {showSetup && isAdmin && <span className="macro-rail-dot" aria-hidden />}
              </span>
              <span className="macro-rail-label">Settings</span>
            </Link>

            <DropdownMenu onOpenChange={setRailMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="macro-rail-item macro-rail-user"
                  aria-label="Account menu"
                >
                  <span className="macro-rail-ic">
                    <span className="macro-rail-avatar" aria-hidden>
                      {userInitials}
                    </span>
                  </span>
                  <span className="macro-rail-user-meta">
                    <span className="macro-rail-user-name">{user.name || user.email}</span>
                    <span className="macro-rail-user-role">{user.role}</span>
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" sideOffset={12} style={{ minWidth: 210 }}>
                <div style={{ padding: "8px 10px 6px" }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                    {user.name || user.email}
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                    {user.email}
                  </div>
                </div>
                <DropdownMenuSeparator />
                {accounts.length >= 2 && (
                  <DropdownMenuItem asChild>
                    <Link href="/select-account">
                      <ChevronsUpDown size={14} style={{ marginRight: 8 }} />
                      Switch business
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/change-password">
                    <KeyRound size={14} style={{ marginRight: 8 }} />
                    Change password
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={signingOut}
                  onSelect={(e) => {
                    e.preventDefault();
                    void signOut();
                  }}
                >
                  <LogOut size={14} style={{ marginRight: 8 }} />
                  {signingOut ? "Signing out..." : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </nav>
      </div>

      {/* ── Mobile slide-over navigation drawer (<= 900px only) ── */}
      <aside
        ref={drawerRef}
        id="app-nav-drawer"
        className={`app-sidebar${open ? " is-open" : ""}`}
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? "Navigation" : undefined}
        tabIndex={open ? -1 : undefined}
      >
        <button className="app-sidebar-close" onClick={onClose} aria-label="Close menu">
          <X size={20} strokeWidth={2} />
        </button>
        <div
          className="sidebar-header"
          style={{
            padding: "20px 12px 16px",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            {accounts.length >= 2 ? (
              <AccountSwitcher
                accounts={accounts}
                activeTenantId={activeTenantId}
                logoSrc={logoSrc}
                businessName={businessName}
              />
            ) : (
              <div style={{ padding: "4px 4px 0" }}>
                <Logo src={logoSrc} alt={businessName} height={24} oneColour />
              </div>
            )}
          </div>
        </div>

        <nav
          ref={navRef}
          style={{ padding: "8px 8px 12px", flex: 1, overflowY: "auto" }}
          onMouseLeave={() => setHoverKey(null)}
        >
          {(showAdonis || showDashboard) && (
            <div style={{ marginBottom: 10, paddingBottom: 10, borderBottom: "1px solid var(--hairline)" }}>
              {showAdonis && renderMobileAdonisLink(ADONIS_LINK)}
              {showDashboard && renderMobileLink(DASHBOARD_LINK)}
            </div>
          )}
          {topLinks.length > 0 && (
            <div style={{ marginBottom: 10, paddingBottom: 10, borderBottom: "1px solid var(--hairline)" }}>
              {topLinks.map((l) => renderMobileLink(l))}
            </div>
          )}
          {visibleGroups.map((group) => (
            <div key={group.label} className="nav-section">
              <div className="nav-heading">{group.labelKey ? vocab[group.labelKey] : group.label}</div>
              {group.children.map((c) => (!isGroup(c) ? renderMobileLink(c) : null))}
            </div>
          ))}
        </nav>

        <div
          className="sidebar-footer"
          style={{
            padding: "14px 16px",
            borderTop: "1px solid var(--grid)",
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: "var(--radius)",
              background: "var(--surface-2)",
              border: "1px solid var(--grid)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono), ui-monospace, monospace",
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            {userInitials}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                color: "var(--text-primary)",
                fontSize: 14,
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
                fontFamily: "var(--font-mono), ui-monospace, monospace",
                color: "var(--text-tertiary)",
                fontSize: 11,
                textTransform: "uppercase",
                letterSpacing: "0.1em",
              }}
            >
              {user.role}
            </div>
          </div>
          <ThemeToggle initialMode={themeMode} />
          <button
            type="button"
            onClick={() => void signOut()}
            disabled={signingOut}
            aria-label="Sign out"
            className="nav-link"
            style={{
              border: "1px solid transparent",
              borderRadius: "var(--radius)",
              padding: 6,
              cursor: signingOut ? "default" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <LogOut size={15} strokeWidth={1.75} />
          </button>
        </div>
      </aside>
    </>
  );
}

function useAccountSwitcher(activeTenantId: number | null) {
  const [pending, start] = useTransition();
  const [switching, setSwitching] = useState<number | null>(null);

  function switchTo(tenantId: number) {
    if (tenantId === activeTenantId) return;
    setSwitching(tenantId);
    const startedAt = Date.now();
    start(async () => {
      try {
        const response = await fetch("/api/auth/select-account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
          cache: "no-store",
        });
        if (response.status === 401) {
          window.location.assign("/login");
          return;
        }
        const res = (await response.json().catch(() => ({ ok: false, error: "Could not switch account." }))) as
          | { ok: true }
          | { ok: false; error?: string };
        if (!response.ok || !res.ok) {
          toast.error((!res.ok && res.error) || "Could not switch account.");
          setSwitching(null);
          return;
        }
        await finishSwitchLoader(startedAt);
      } catch {
        toast.error("Could not reach the server. Try again.");
        setSwitching(null);
      }
    });
  }

  return { pending, switching, switchTo };
}

function RailAccountSwitcher({
  accounts,
  activeTenantId,
  logoSrc,
  businessName,
  initials,
  onOpenChange,
}: {
  accounts: SidebarAccount[];
  activeTenantId: number | null;
  logoSrc: string | null;
  businessName: string;
  initials: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { pending, switching, switchTo } = useAccountSwitcher(activeTenantId);
  return (
    <>
      {switching !== null && <LogoLoader />}
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={pending}
            aria-label={`Switch business (${businessName || "Workspace"})`}
            className="macro-rail-brand"
          >
            <span className="macro-rail-brand-compact" aria-hidden>
              {logoSrc ? (
                <Logo src={logoSrc} alt={businessName} height={22} oneColour />
              ) : (
                <span className="macro-rail-brand-mark">{initials}</span>
              )}
            </span>
            <span className="macro-rail-brand-full">
              <span className="macro-rail-brand-logo">
                <Logo src={logoSrc} alt={businessName} height={24} oneColour />
              </span>
              <ChevronsUpDown size={14} strokeWidth={1.75} className="macro-rail-brand-chev" aria-hidden />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={12} style={{ minWidth: 224 }}>
          {accounts.map((a) => {
            const active = a.tenantId === activeTenantId;
            const busy = pending && switching === a.tenantId;
            return (
              <DropdownMenuItem
                key={a.tenantId}
                onSelect={(e) => {
                  e.preventDefault();
                  switchTo(a.tenantId);
                }}
                style={{ color: "var(--text-primary)" }}
              >
                <span style={{ width: 16, flexShrink: 0, display: "inline-flex", justifyContent: "center", color: "var(--accent)" }}>
                  {active && <Check size={14} strokeWidth={2} />}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {a.name}
                  </span>
                  <span style={{ display: "block", fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)" }}>
                    {busy ? "Opening..." : a.role}
                  </span>
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 13 }}>
            <Link href="/select-account">Manage accounts</Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function AccountSwitcher({
  accounts,
  activeTenantId,
  logoSrc,
  businessName,
}: {
  accounts: SidebarAccount[];
  activeTenantId: number | null;
  logoSrc: string | null;
  businessName: string;
}) {
  const { pending, switching, switchTo } = useAccountSwitcher(activeTenantId);
  return (
    <>
      {switching !== null && <LogoLoader />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            disabled={pending}
            aria-label="Switch account"
            className="account-trigger"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              width: "100%",
              borderRadius: "var(--radius)",
              padding: "8px 10px",
              cursor: pending ? "default" : "pointer",
              textAlign: "left",
              transition: "background 0.15s var(--ease), border-color 0.15s var(--ease)",
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <Logo src={logoSrc} alt={businessName} height={24} oneColour />
            </span>
            <ChevronsUpDown
              size={15}
              strokeWidth={1.75}
              style={{ color: "var(--text-tertiary)", flexShrink: 0 }}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" style={{ width: "var(--radix-dropdown-menu-trigger-width)" }}>
          {accounts.map((a) => {
            const active = a.tenantId === activeTenantId;
            const busy = pending && switching === a.tenantId;
            return (
              <DropdownMenuItem
                key={a.tenantId}
                onSelect={(e) => {
                  e.preventDefault();
                  switchTo(a.tenantId);
                }}
                style={{ color: "var(--text-primary)" }}
              >
                <span style={{ width: 16, flexShrink: 0, display: "inline-flex", justifyContent: "center", color: "var(--accent)" }}>
                  {active && <Check size={14} strokeWidth={2} />}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {a.name}
                  </span>
                  <span style={{ display: "block", fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)" }}>
                    {busy ? "Opening..." : a.role}
                  </span>
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 13 }}>
            <Link href="/select-account">Manage accounts</Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

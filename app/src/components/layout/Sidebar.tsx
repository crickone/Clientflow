"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useState, useTransition } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { EASE, DUR } from "@/lib/motion";
import { Tooltip } from "@/components/ui/Tooltip";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { BrandLogo } from "@/components/onboarding/BrandLogos";
import type { ThemeMode } from "@/lib/theme";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/DropdownMenu";
import {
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
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  ChevronsUpDown,
  Clapperboard,
  Dumbbell,
  GraduationCap,
  CreditCard,
  Gift,
  Globe,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessagesSquare,
  Salad,
  Send,
  Shield,
  Package as PackageIcon,
  ReceiptText,
  Rocket,
  Settings as SettingsIcon,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trophy,
  UserCog,
  Users,
  BookUser,
  X,
  Zap,
  PanelLeftClose,
  MessageCircle,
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
  if (item.href === "/adonis") return pathname.startsWith("/adonis") || pathname.startsWith("/agents");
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

/** True if any link anywhere under `group` — at any nesting depth — is the active route. */
function groupHasActiveDescendant(
  group: NavGroup,
  pathname: string | null,
  schedulingMode: SchedulingMode,
): boolean {
  return group.children.some((c) =>
    isGroup(c) ? groupHasActiveDescendant(c, pathname, schedulingMode) : isActiveLink(c, pathname, schedulingMode)
  );
}

const ICONS: Record<NavIconKey, typeof LayoutDashboard> = {
  adonis: Bot,
  home: LayoutDashboard,
  inbox: MessagesSquare,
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

/**
 * Per-nesting-level sibling labels for every group, computed once from the
 * static NAV_GROUPS tree. Drives the sidebar's accordion behaviour: opening a
 * group collapses its SAME-LEVEL siblings only — so opening a nested sub-group
 * never collapses its parent (which would hide the child). See renderEntry's
 * onClick. (Group labels are unique across the tree — openGroups is already
 * keyed by label, so this mirrors that assumption.)
 */
const GROUP_SIBLINGS: Record<string, string[]> = (() => {
  const map: Record<string, string[]> = {};
  const walk = (entries: NavEntry[]) => {
    const groupLabels = entries.filter(isGroup).map((g) => g.label);
    for (const e of entries) {
      if (isGroup(e)) {
        map[e.label] = groupLabels.filter((l) => l !== e.label);
        walk(e.children);
      }
    }
  };
  walk(NAV_GROUPS);
  return map;
})();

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
  collapsed = false,
  onToggleCollapsed,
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
  /** Desktop: narrow icon-only rail. The mobile drawer ignores this. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const vocab = useVocab();
  const router = useRouter();
  const pathname = usePathname();
  const [now, setNow] = useState<Date | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [homeBaseDismissed, setHomeBaseDismissed] = useState(true);

  useEffect(() => {
    if (!activeTenantId || user.role !== "admin") {
      setHomeBaseDismissed(true);
      return;
    }
    try {
      const key = `adonis-home-base-dismissed:${activeTenantId}`;
      setHomeBaseDismissed(localStorage.getItem(key) === "1");
    } catch {
      setHomeBaseDismissed(false);
    }
  }, [activeTenantId, user.role]);

  function dismissHomeBase() {
    setHomeBaseDismissed(true);
    try {
      if (activeTenantId) {
        localStorage.setItem(`adonis-home-base-dismissed:${activeTenantId}`, "1");
      }
    } catch {}
  }
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // Which row the pointer is over. One shared pill slides between rows
  // (layoutId) instead of each row flashing its own background on.
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  // The list is longer than the screen; bring the current page into view
  // when it's below the fold (a form, a workout), without jumping otherwise.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector(".nav-link--active")?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const isAdmin = user.role === "admin";
  const linkAllowed = (l: NavLink) =>
    (!l.adminOnly || isAdmin) &&
    (!l.tenants || l.tenants.includes(tenantSlug)) &&
    modeAllows(l.mode, schedulingMode) &&
    // A module switched off in the platform console is not offered here.
    // Hiding is the courtesy; the layout's gate is the actual enforcement.
    pathAllowed(featureFlags, l.href) &&
    (l.href !== "/setup" || showSetup);
  const filterEntry = (e: NavEntry): NavEntry | null => {
    if (isGroup(e)) {
      if (e.adminOnly && !isAdmin) return null;
      // Recurse first — a nested group (e.g. Nutrition) is itself filtered by
      // the same rule, so it disappears if none of ITS children survive.
      const children = e.children.map(filterEntry).filter((c): c is NavEntry => c !== null);
      return children.length ? { ...e, children } : null;
    }
    return linkAllowed(e) ? e : null;
  };
  const showAdonis = linkAllowed(ADONIS_LINK);
  const showDashboard = linkAllowed(DASHBOARD_LINK);
  const visibleGroups = NAV_GROUPS.map((g) => filterEntry(g) as NavGroup | null).filter(
    (g): g is NavGroup => g !== null
  );

  const topLinks = NAV_TOP.filter(linkAllowed);

  async function signOut() {
    setSigningOut(true);
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  const navRowStyle: CSSProperties = {
    position: "relative",
    // Own stacking context, so the hover pill (z-index -1) sits behind the
    // icon and label but stays inside the row.
    isolation: "isolate",
    display: "flex",
    alignItems: "center",
    gap: 11,
    padding: "9px 13px",
    margin: "1px 0",
    borderRadius: "var(--radius)",
    fontFamily: "var(--font-body), sans-serif",
    fontSize: 14,
    fontWeight: 500,
    letterSpacing: "-0.005em",
    transition: "background 0.15s var(--ease), color 0.15s var(--ease)",
  };

  const hoverPill = (key: string, show = true) =>
    show && hoverKey === key ? (
      <motion.span
        layoutId="nav-hover-pill"
        aria-hidden
        className="nav-hover-pill"
        transition={{ duration: DUR.base, ease: [...EASE] }}
      />
    ) : null;

  /** Left indent scales with nesting depth (0 = top level, matches the old indent/no-indent split at depth 1). */
  const indentFor = (depth: number) => 13 + depth * 21;
  /**
   * On the collapsed rail rows stack icon-over-label and are centred, so the
   * depth indent (and the right padding) would push the tile off-centre. Set
   * here rather than in CSS because the indent itself is an inline style.
   */
  const rowPadding = (depth: number): CSSProperties =>
    collapsed
      ? { paddingLeft: 2, paddingRight: 2 }
      : { paddingLeft: indentFor(depth) };

  function renderLink(item: NavLink, depth = 0) {
    const active = isActiveLink(item, pathname, schedulingMode);
    const Icon = item.icon;
    const badge = navBadges[item.href] ?? 0;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn("nav-link nav-link--slide", active && "nav-link--active")}
        style={{
          ...navRowStyle,
          ...rowPadding(depth),
        }}
        onMouseEnter={() => setHoverKey(item.href)}
      >
        {hoverPill(item.href, !active)}
        {active && (
          <motion.span
            layoutId="nav-active-bar"
            aria-hidden
            className="nav-active-bar"
            style={{ position: "absolute", left: 0, top: 5, bottom: 5, width: 3, background: "var(--accent)" }}
            transition={{ duration: DUR.base, ease: [...EASE] }}
          />
        )}
        <Icon size={depth === 0 ? 16 : 15} strokeWidth={1.75} />
        <span className="nav-label">
          {item.labelKey ? vocab[item.labelKey] : item.label}
        </span>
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
              fontSize: 10,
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
              background: "var(--warning, #f59e0b)",
              flexShrink: 0,
            }}
          />
        )}
      </Link>
    );
  }

  /**
   * The pinned Adonis row — visually distinct from every other row via accent
   * text/icon + bold weight at ALL times (it's the product's flagship entry
   * point, not a normal nav item). The accent-tinted BACKGROUND, however, is
   * applied ONLY when active (on /adonis/**) — like any selected nav row — so
   * it doesn't read as "selected" while you're on a different route. Inactive,
   * `nav-link` supplies the standard hover background for affordance (the inline
   * accent colour wins over nav-link's text colour, so the flagship stays accent
   * on hover); the shared nav-active-bar still marks the active state.
   */
  function renderAdonisLink(item: NavLink) {
    const active = isActiveLink(item, pathname, schedulingMode);
    const attention = (navBadges["/leads"] ?? 0) + (navBadges["/communication"] ?? 0);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn("nav-link nav-link--slide nav-adonis", active && "nav-link--active")}
        onMouseEnter={() => setHoverKey(item.href)}
        style={{
          ...navRowStyle,
          ...rowPadding(0),
          color: active ? "var(--accent-ink)" : "var(--accent)",
          fontSize: 14,
          fontWeight: 700,
          border: active ? "1px solid var(--accent-ring)" : "1px solid transparent",
          ...(active ? { background: "var(--accent-soft)" } : {}),
        }}
      >
        {active && (
          <motion.span
            layoutId="nav-active-bar"
            aria-hidden
            className="nav-active-bar"
            style={{ position: "absolute", left: 0, top: 5, bottom: 5, width: 3, background: "var(--accent)" }}
            transition={{ duration: DUR.base, ease: [...EASE] }}
          />
        )}
        {hoverPill(item.href, !active)}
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
              fontSize: 10,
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

  /** Recursive: an entry is either a leaf link or a group whose children may themselves be groups. */
  function renderEntry(entry: NavEntry, depth: number) {
    if (!isGroup(entry)) return renderLink(entry, depth);

    const Icon = entry.icon;
    const childActive = groupHasActiveDescendant(entry, pathname, schedulingMode);
    // On the collapsed rail a group shows as a single icon+label tile; its
    // children would have no room to read, so groups never expand there.
    const expanded = collapsed ? false : (openGroups[entry.label] ?? childActive);
    return (
      <div key={entry.label}>
        <button
          onClick={() => {
            // On the collapsed rail a group can't show its children (no room),
            // so clicking one did nothing at all — it looked unclickable, and
            // groups are most of the nav. Expand the sidebar and open it.
            if (collapsed) {
              onToggleCollapsed?.();
              setOpenGroups((s) => {
                const next = { ...s };
                for (const sib of GROUP_SIBLINGS[entry.label] ?? []) next[sib] = false;
                next[entry.label] = true;
                return next;
              });
              return;
            }
            setOpenGroups((s) => {
              // Accordion: opening a group collapses its same-level siblings;
              // clicking an already-open group just collapses it. Setting a
              // sibling explicitly `false` overrides the childActive auto-open
              // fallback in `expanded` above, so the active-route group also
              // closes when you open a different one (what the user expects).
              if (expanded) return { ...s, [entry.label]: false };
              const next = { ...s };
              for (const sib of GROUP_SIBLINGS[entry.label] ?? []) next[sib] = false;
              next[entry.label] = true;
              return next;
            });
          }}
          className="nav-link nav-link--slide"
          onMouseEnter={() => setHoverKey(`group:${entry.label}`)}
          style={{
            ...navRowStyle,
            width: "100%",
            border: "none",
            cursor: "pointer",
            ...rowPadding(depth),
            ...(childActive ? { color: "var(--text-primary)" } : {}),
          }}
        >
          {hoverPill(`group:${entry.label}`)}
          <Icon size={depth === 0 ? 16 : 15} strokeWidth={1.75} />
          <span className="nav-label" style={{ flex: 1, textAlign: "left" }}>
            {entry.label}
          </span>
          <ChevronDown
            size={14}
            className="nav-chevron"
            style={{
              transition: "transform 0.15s var(--ease)",
              transform: expanded ? "rotate(0deg)" : "rotate(-90deg)",
              opacity: 0.6,
            }}
          />
        </button>
        {expanded && entry.children.map((c) => renderEntry(c, depth + 1))}
      </div>
    );
  }

  return (
    <aside
      // `drawerRef` and the dialog roles apply only while this is the mobile
      // DRAWER. On desktop the same element is ordinary page furniture, and
      // announcing permanent navigation as a modal dialog would be a lie --
      // hence the conditionals rather than fixed attributes.
      ref={drawerRef}
      id="app-nav-drawer"
      className={`app-sidebar${open ? " is-open" : ""}${collapsed ? " is-collapsed" : ""}`}
      role={open ? "dialog" : undefined}
      aria-modal={open ? true : undefined}
      aria-label={open ? "Navigation" : undefined}
      // Focusable only while open, and only programmatically: the focus trap
      // moves focus here on open so the region is announced, and -1 keeps it
      // out of the tab order the rest of the time.
      tabIndex={open ? -1 : undefined}
    >
      <button
        className="app-sidebar-close"
        onClick={onClose}
        aria-label="Close menu"
      >
        <X size={20} strokeWidth={2} />
      </button>
      <div
        className="sidebar-header"
        style={{
          padding: "20px 12px 20px",
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <div className="sidebar-fade" style={{ flex: 1, minWidth: 0 }}>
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
        <NotificationBell placement="sidebar" />
        {onToggleCollapsed && (
          <Tooltip label={collapsed ? "Expand menu" : "Collapse menu"} side="right">
            <button
              type="button"
              className="app-sidebar-toggle"
              onClick={onToggleCollapsed}
              aria-label={collapsed ? "Expand menu" : "Collapse menu"}
              aria-expanded={!collapsed}
            >
              <PanelLeftClose size={15} strokeWidth={1.9} />
            </button>
          </Tooltip>
        )}
      </div>

      <nav ref={navRef} style={{ padding: "8px 8px 12px", flex: 1, overflowY: "auto" }} onMouseLeave={() => setHoverKey(null)}>
        {(showAdonis || showDashboard) && (
          <div
            style={{
              marginBottom: 10,
              paddingBottom: 10,
              borderBottom: "1px solid var(--hairline)",
            }}
          >
            {showAdonis && renderAdonisLink(ADONIS_LINK)}
            {showDashboard && renderLink(DASHBOARD_LINK)}
          </div>
        )}
        {topLinks.length > 0 && (
          <div style={{ marginBottom: 10, paddingBottom: 10, borderBottom: "1px solid var(--hairline)" }}>
            {topLinks.map((l) => renderLink(l, 0))}
          </div>
        )}
        {collapsed
          ? // On the rail a section is one tile; clicking it expands the menu (renderEntry).
            visibleGroups.map((group) => renderEntry(group, 0))
          : visibleGroups.map((group) => (
              <div key={group.label} className="nav-section">
                <div className="nav-heading">{group.labelKey ? vocab[group.labelKey] : group.label}</div>
                {group.children.map((c) => renderEntry(c, 0))}
              </div>
            ))}
      </nav>

      {!collapsed && user.role === "admin" && !homeBaseDismissed && (
        <div className="sb-homebase" role="region" aria-label="Workspace quick setup">
          <div className="sb-homebase-head">
            <div className="sb-homebase-icons" aria-hidden>
              {(["gmail", "google_business", "facebook", "stripe", "gocardless", "whatsapp"] as const).map(
                (id) => (
                  <span key={id} className="sb-homebase-chip">
                    <BrandLogo id={id} size={13} />
                  </span>
                ),
              )}
            </div>
            <button
              type="button"
              className="sb-homebase-close"
              onClick={dismissHomeBase}
              aria-label="Dismiss quick setup card"
            >
              ×
            </button>
          </div>
          <div className="sb-homebase-title">Make Adonis your home base</div>
          <p className="sb-homebase-desc">
            Connect the tools you use every day and invite your team to work in Adonis.
          </p>
          <div className="sb-homebase-actions">
            <Link href="/settings/connections" className="sb-homebase-btn">
              Connect tools
            </Link>
            <Link href="/settings/users" className="sb-homebase-btn">
              Invite team
            </Link>
            <Link href="/guide" className="sb-homebase-link">
              Read how to guide
            </Link>
          </div>
        </div>
      )}

      <div
        className="sidebar-footer"
        style={{
          padding: "14px 16px",
          // Softer than a full hairline: on a floating (background-less) nav a
          // hard rule reads as leftover panel chrome.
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
            fontSize: 12,
            fontWeight: 400,
            flexShrink: 0,
          }}
        >
          {(user.name?.[0] ?? user.email[0] ?? "?").toUpperCase()}
        </div>
        <div className="sidebar-fade" style={{ flex: 1, minWidth: 0 }}>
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
              fontFamily: "var(--font-mono), ui-monospace, monospace",
              color: "var(--text-tertiary)",
              fontSize: 10,
              textTransform: "uppercase",
              letterSpacing: "0.1em",
            }}
          >
            {user.role}
          </div>
        </div>
        <ThemeToggle initialMode={themeMode} />
        <Tooltip label="Sign out">
          <button
            onClick={signOut}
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
        </Tooltip>
      </div>

      <div
        className="sidebar-clock"
        style={{
          padding: "10px 20px 16px",
          borderTop: "1px solid var(--grid)",
          color: "var(--text-tertiary)",
          fontFamily: "var(--font-mono), ui-monospace, monospace",
          fontSize: 11,
        }}
      >
        {now ? (
          <>
            <div style={{ color: "var(--text-secondary)", fontWeight: 500 }}>
              {now.toLocaleDateString("en-IE", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </div>
            <div>
              {now.toLocaleTimeString("en-IE", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              })}
            </div>
          </>
        ) : (
          <div>—</div>
        )}
      </div>
    </aside>
  );
}

/**
 * Brand-header account switcher, shown only when the identity belongs to >=2
 * clinics. Clicking a clinic posts to /api/auth/select-account (which
 * re-validates membership server-side and hard-reloads /dashboard for the new
 * tenant). "Manage accounts" links to the full selector. Single-clinic users
 * never see this — the Sidebar renders the plain Logo instead.
 */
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
        // Hold the branded loader for a full draw cycle, then hard-reload so the
        // ROOT layout re-renders with the new tenant's theme, logo and nav.
        await finishSwitchLoader(startedAt);
      } catch {
        toast.error("Could not reach the server. Try again.");
        setSwitching(null);
      }
    });
  }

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
                <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {a.name}
                </span>
                <span style={{ display: "block", fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)" }}>
                  {busy ? "Opening…" : a.role}
                </span>
              </span>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12 }}>
          <Link href="/select-account">Manage accounts →</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

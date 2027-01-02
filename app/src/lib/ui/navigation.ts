import { pathAllowed, type FeatureFlags } from "@/lib/features";
import { modeAllows, type SchedulingMode } from "@/lib/scheduling/mode";
import type { Vocab } from "@/lib/vocabulary";
import { buildCommands, type Command, type CommandContext } from "./commands";

/**
 * Workspace navigation (CONTEXT.md): single pure module owning the route
 * registry, icon keys, active-route matching, and visibility gates shared by
 * the desktop hover rail, contextual sub-panels, mobile drawer, and Cmd+K.
 *
 * Zero React, zero Lucide, and zero `server-only` imports so every visibility
 * invariant is testable under the plain tsx runner.
 */

export type NavIconKey =
  | "adonis"
  | "home"
  | "activity"
  | "inbox"
  | "calls"
  | "tasks"
  | "leads"
  | "people"
  | "contacts"
  | "appointments"
  | "timetable"
  | "diary"
  | "reports"
  | "campaigns"
  | "outreach"
  | "contentStudio"
  | "ads"
  | "broadcasts"
  | "whatsapp"
  | "automations"
  | "website"
  | "competitors"
  | "calendar"
  | "programmes"
  | "nutrition"
  | "workouts"
  | "forms"
  | "attendance"
  | "commerce"
  | "receipts"
  | "memberships"
  | "packagePlans"
  | "bundles"
  | "vouchers"
  | "settings"
  | "staff"
  | "clientApp"
  | "training"
  | "setup"
  | "squads"
  | "fixtures"
  | "upload"
  | "filter"
  | "billing"
  | "business"
  | "connections"
  | "notifications"
  | "lock"
  | "sparkle"
  | "clock"
  | "alert"
  | "transcript"
  | "guide";

export type SubPanelIconKey = NavIconKey;

export type WorkspaceId =
  | "adonis"
  | "home"
  | "activity"
  | "inbox"
  | "calls"
  | "tasks"
  | "leads"
  | "clients"
  | "schedule"
  | "growth"
  | "programmes"
  | "commerce"
  | "settings"
  | "guide";

export interface RouteVisibilityGate {
  href: string;
  adminOnly?: boolean;
  tenants?: string[];
  mode?: "appointments" | "timetable";
  onlyWhenShowSetup?: boolean;
}

export interface NavLinkDef extends RouteVisibilityGate {
  label: string;
  iconKey: NavIconKey;
  exact?: boolean;
  labelKey?: keyof Vocab;
  dot?: boolean;
}

export interface NavGroupDef {
  label: string;
  labelKey?: keyof Vocab;
  iconKey: NavIconKey;
  adminOnly?: boolean;
  children: NavLinkDef[];
}

export interface RailWorkspaceItem {
  id: WorkspaceId;
  label: string;
  href: string;
  iconKey: NavIconKey;
  /** Numeric badge shown when the hover rail expands (0 = none). */
  badge: number;
  /** True when the slim icon rail should show the attention dot. */
  hasDot: boolean;
  /** Whether the global shell mounts WorkspaceSubPanel for this workspace. */
  hasShellSubPanel: boolean;
}

export interface SubPanelAction {
  label: string;
  href: string;
}

export interface SubPanelItem {
  href: string;
  label: string;
  iconKey: NavIconKey;
  badge?: number;
  dot?: boolean;
  exact?: boolean;
  /** Optional query-param matchers (e.g. `{ filter: "active" }`) for directory filter views. */
  queryMatch?: Record<string, string>;
  /** Require empty query filters when true (e.g. "All clients" on /clients). */
  requireCleanQuery?: boolean;
}

export interface SubPanelSection {
  title?: string;
  items: SubPanelItem[];
}

export interface ResolvedSubPanel {
  workspaceId: WorkspaceId;
  title: string;
  primaryAction?: SubPanelAction;
  sections: SubPanelSection[];
}

export interface WorkspaceNavContext {
  isAdmin: boolean;
  tenantSlug: string;
  schedulingMode: SchedulingMode;
  featureFlags: FeatureFlags;
  vocab: Vocab;
  navBadges?: Record<string, number>;
  showSetup?: boolean;
}

export interface MobileNavModel {
  showAdonis: boolean;
  showDashboard: boolean;
  topLinks: NavLinkDef[];
  groups: NavGroupDef[];
}

interface RawSubPanelItem extends RouteVisibilityGate {
  label: string | ((ctx: WorkspaceNavContext) => string);
  iconKey: NavIconKey;
  exact?: boolean;
  badgeHref?: string;
  dot?: boolean;
  queryMatch?: Record<string, string>;
  requireCleanQuery?: boolean;
}

interface RawSubPanelSection {
  title?: string;
  items: RawSubPanelItem[];
}

export function stripQuery(href: string): string {
  const idx = href.indexOf("?");
  return idx === -1 ? href : href.slice(0, idx);
}

/**
 * Single visibility gate evaluated identically by the desktop rail, sub-panels,
 * mobile drawer, and Cmd+K palette.
 */
export function isRouteAllowed(
  item: RouteVisibilityGate,
  ctx: Pick<WorkspaceNavContext, "isAdmin" | "tenantSlug" | "schedulingMode" | "featureFlags" | "showSetup">,
): boolean {
  if (item.adminOnly && !ctx.isAdmin) return false;
  if (item.tenants && !item.tenants.includes(ctx.tenantSlug)) return false;
  if (!modeAllows(item.mode, ctx.schedulingMode)) return false;
  const cleanPath = stripQuery(item.href);
  if ((item.onlyWhenShowSetup || cleanPath === "/setup") && ctx.showSetup === false) return false;
  if (!pathAllowed(ctx.featureFlags, cleanPath)) return false;
  return true;
}

export const ADONIS_LINK_DEF: NavLinkDef = {
  href: "/adonis",
  label: "Adonis",
  iconKey: "adonis",
};

export const DASHBOARD_LINK_DEF: NavLinkDef = {
  href: "/dashboard",
  label: "Home",
  iconKey: "home",
};

/** Core daily destinations shown at the top of the mobile drawer and indexed in Cmd+K. */
export const NAV_TOP_DEFS: NavLinkDef[] = [
  { href: "/activity", label: "Activity log", iconKey: "activity" },
  { href: "/communication", label: "Inbox", iconKey: "inbox" },
  { href: "/calls", label: "Calls", iconKey: "calls" },
  { href: "/tasks", label: "Tasks", iconKey: "tasks" },
  { href: "/leads", label: "Leads", iconKey: "leads" },
  { href: "/clients", label: "Clients", iconKey: "people", labelKey: "members" },
  { href: "/squads", label: "Squads", iconKey: "squads" },
  { href: "/fixtures", label: "Fixtures", iconKey: "fixtures" },
  { href: "/appointments", label: "Appointments", iconKey: "appointments", labelKey: "bookings", mode: "appointments" },
  { href: "/timetable", label: "Timetable", iconKey: "timetable", mode: "timetable" },
];

/**
 * Four single-level sidebar sections for the mobile drawer (no nested accordions).
 */
export const NAV_GROUP_DEFS: NavGroupDef[] = [
  {
    label: "Growth",
    iconKey: "campaigns",
    children: [
      { href: "/marketing/campaigns", label: "Campaign kits", iconKey: "campaigns", adminOnly: true },
      { href: "/marketing/outreach", label: "Corporate outreach", iconKey: "outreach", adminOnly: true },
      { href: "/campaigns", label: "Broadcasts & email", iconKey: "broadcasts", adminOnly: true },
      { href: "/marketing/ads", label: "Ads", iconKey: "ads", adminOnly: true },
      { href: "/content-studio", label: "Content Studio", iconKey: "contentStudio" },
      { href: "/cms", label: "Website", iconKey: "website", adminOnly: true },
      { href: "/automations", label: "Automations", iconKey: "automations" },
    ],
  },
  {
    label: "Programmes",
    labelKey: "programmes",
    iconKey: "programmes",
    children: [
      { href: "/nutrition", label: "Nutrition", iconKey: "nutrition" },
      { href: "/workout", label: "Workouts", iconKey: "workouts" },
      { href: "/forms", label: "Forms", iconKey: "forms" },
    ],
  },
  {
    label: "Commerce",
    iconKey: "commerce",
    children: [
      { href: "/packages", label: "Bundles & vouchers", iconKey: "bundles", mode: "appointments" },
      { href: "/memberships", label: "Memberships & plans", iconKey: "memberships", mode: "timetable" },
      { href: "/payments", label: "Payments & receipts", iconKey: "receipts" },
      { href: "/reports", label: "Reports", iconKey: "reports", adminOnly: true },
    ],
  },
  {
    label: "Settings",
    iconKey: "settings",
    children: [
      { href: "/settings", label: "Settings", iconKey: "settings" },
      { href: "/staff", label: "Staff", iconKey: "staff", adminOnly: true },
      { href: "/training", label: "Sales training", iconKey: "training", tenants: ["optimal-health", "renova"] },
      { href: "/setup", label: "Set-up guide", iconKey: "setup", adminOnly: true, onlyWhenShowSetup: true, dot: true },
    ],
  },
];

/**
 * Every sub-panel and workspace sub-route indexed in Cmd+K under the exact same
 * visibility gates so Cmd+K never misses a sub-panel destination.
 */
export const PALETTE_SUB_GROUP_DEFS: NavGroupDef[] = [
  {
    label: "Adonis",
    iconKey: "adonis",
    children: [
      { href: "/adonis?tab=queue", label: "Adonis Action Queue", iconKey: "adonis" },
      { href: "/adonis?tab=routines", label: "Adonis Routines", iconKey: "automations" },
      { href: "/adonis?tab=memory", label: "Studio Memory", iconKey: "adonis" },
      { href: "/agents", label: "Adonis model & credits", iconKey: "settings", adminOnly: true },
    ],
  },
  {
    label: "Calls",
    iconKey: "calls",
    children: [
      { href: "/calls/new", label: "Start quick call", iconKey: "calls" },
      { href: "/calls?filter=upcoming", label: "Upcoming calls", iconKey: "calendar" },
      { href: "/calls?filter=transcripts", label: "Call transcripts", iconKey: "transcript" },
    ],
  },
  {
    label: "Leads",
    iconKey: "leads",
    children: [
      { href: "/leads/import", label: "Import leads", iconKey: "upload", adminOnly: true },
      { href: "/activity?category=pipeline", label: "Pipeline & AI log", iconKey: "activity" },
    ],
  },
  {
    label: "People",
    iconKey: "contacts",
    children: [
      { href: "/contacts", label: "All contacts", iconKey: "contacts" },
      { href: "/clients/import", label: "Import clients", iconKey: "upload" },
      { href: "/clients?filter=active", label: "Active clients", iconKey: "filter" },
      { href: "/clients?plan=ending", label: "Expiring plans", iconKey: "clock" },
      { href: "/clients?filter=at-risk", label: "At-risk clients", iconKey: "alert" },
      { href: "/clients?filter=lapsed", label: "Lapsed clients", iconKey: "filter" },
    ],
  },
  {
    label: "Schedule",
    iconKey: "appointments",
    children: [
      { href: "/appointments/rota", label: "Shift rota", iconKey: "appointments", mode: "appointments" },
      { href: "/attendance", label: "Attendance", iconKey: "attendance", mode: "timetable" },
      { href: "/calendar", label: "Diary", iconKey: "diary" },
    ],
  },
  {
    label: "Marketing",
    iconKey: "calendar",
    children: [
      { href: "/marketing/schedule", label: "Publishing schedule", iconKey: "calendar", adminOnly: true },
      { href: "/marketing/calendar", label: "Seasonal calendar", iconKey: "calendar", adminOnly: true },
      { href: "/marketing/research", label: "Competitors", iconKey: "competitors", adminOnly: true },
      { href: "/content-studio/ads", label: "Ad creative library", iconKey: "ads" },
      { href: "/content-studio/library", label: "Content Studio media", iconKey: "contentStudio" },
    ],
  },
  {
    label: "Products",
    iconKey: "commerce",
    children: [
      { href: "/vouchers", label: "Gift vouchers", iconKey: "vouchers" },
      { href: "/memberships", label: "Memberships", iconKey: "memberships", mode: "appointments" },
      { href: "/session-packages", label: "Package plans", iconKey: "packagePlans", mode: "timetable" },
    ],
  },
  {
    label: "Automations",
    iconKey: "automations",
    children: [
      { href: "/automations/sent", label: "Sent automation messages", iconKey: "automations" },
    ],
  },
  {
    label: "Account",
    iconKey: "settings",
    children: [
      { href: "/settings/business", label: "Business profile", iconKey: "business" },
      { href: "/settings/connections", label: "Connections", iconKey: "connections" },
      { href: "/settings/billing", label: "Billing & plan", iconKey: "billing", adminOnly: true },
      { href: "/my-app", label: "Client app & accent", iconKey: "clientApp" },
      { href: "/settings/notifications", label: "Notification settings", iconKey: "notifications" },
      { href: "/guide", label: "How-to guide", iconKey: "guide" },
      { href: "/change-password", label: "Change password", iconKey: "lock" },
    ],
  },
  {
    label: "Broadcasts & email",
    iconKey: "broadcasts",
    children: [
      { href: "/campaigns/whatsapp", label: "WhatsApp broadcasts", iconKey: "whatsapp", adminOnly: true },
      { href: "/campaigns/contacts", label: "Email audience", iconKey: "broadcasts", adminOnly: true },
      { href: "/campaigns/domains", label: "Sending domains", iconKey: "broadcasts", adminOnly: true },
    ],
  },
  {
    label: "Nutrition",
    iconKey: "nutrition",
    children: [
      { href: "/nutrition/meals", label: "Meals", iconKey: "nutrition" },
      { href: "/nutrition/foods", label: "Foods", iconKey: "nutrition" },
    ],
  },
  {
    label: "Workouts",
    iconKey: "workouts",
    children: [
      { href: "/workout/workouts", label: "Workout sessions", iconKey: "workouts" },
      { href: "/workout/exercises", label: "Exercise library", iconKey: "workouts" },
      { href: "/workout/circuits", label: "Circuits", iconKey: "workouts" },
      { href: "/workout/library", label: "Program library", iconKey: "workouts" },
    ],
  },
  {
    label: "Forms",
    iconKey: "forms",
    children: [
      { href: "/forms/contact", label: "Contact forms", iconKey: "forms" },
      { href: "/forms/initial", label: "Initial questionnaire", iconKey: "forms" },
      { href: "/forms/checkin", label: "Check-in form", iconKey: "forms" },
      { href: "/forms/habits", label: "Daily habits", iconKey: "forms" },
      { href: "/forms/terms", label: "Terms and conditions", iconKey: "forms" },
    ],
  },
];

const SUBPANEL_SECTIONS: Partial<Record<WorkspaceId, RawSubPanelSection[]>> = {
  calls: [
    {
      title: "Views",
      items: [
        {
          href: "/calls",
          label: "All calls",
          iconKey: "calls",
          exact: true,
          requireCleanQuery: true,
        },
        {
          href: "/calls?filter=upcoming",
          label: "Upcoming",
          iconKey: "calendar",
          exact: true,
          queryMatch: { filter: "upcoming" },
        },
        {
          href: "/calls?filter=transcripts",
          label: "Transcripts",
          iconKey: "transcript",
          exact: true,
          queryMatch: { filter: "transcripts" },
        },
      ],
    },
  ],
  leads: [
    {
      items: [
        {
          href: "/leads",
          label: "Pipeline board",
          iconKey: "leads",
          exact: true,
          badgeHref: "/leads",
        },
        {
          href: "/leads/import",
          label: "Import leads",
          iconKey: "upload",
          adminOnly: true,
        },
        {
          href: "/activity?category=pipeline",
          label: "Pipeline & AI log",
          iconKey: "activity",
        },
      ],
    },
  ],
  clients: [
    {
      title: "Views",
      items: [
        {
          href: "/clients",
          label: (c) => `All ${c.vocab.members.toLowerCase()}`,
          iconKey: "people",
          exact: true,
          requireCleanQuery: true,
        },
        {
          href: "/clients?filter=active",
          label: "Active",
          iconKey: "filter",
          exact: true,
          queryMatch: { filter: "active" },
        },
        {
          href: "/clients?plan=ending",
          label: "Expiring soon",
          iconKey: "clock",
          exact: true,
          queryMatch: { plan: "ending" },
        },
        {
          href: "/clients?filter=at-risk",
          label: "At risk",
          iconKey: "alert",
          exact: true,
          queryMatch: { filter: "at-risk" },
        },
        {
          href: "/clients?filter=lapsed",
          label: "Lapsed",
          iconKey: "filter",
          exact: true,
          queryMatch: { filter: "lapsed" },
        },
      ],
    },
    {
      title: "Directory",
      items: [
        { href: "/contacts", label: "All contacts", iconKey: "contacts" },
        { href: "/squads", label: "Squads", iconKey: "squads" },
        { href: "/clients/import", label: "Import", iconKey: "upload" },
      ],
    },
  ],
  schedule: [
    {
      items: [
        {
          href: "/appointments",
          label: (c) => c.vocab.bookings,
          iconKey: "appointments",
          mode: "appointments",
          exact: true,
        },
        {
          href: "/appointments/rota",
          label: "Shift rota",
          iconKey: "clock",
          mode: "appointments",
        },
        {
          href: "/timetable",
          label: "Timetable",
          iconKey: "timetable",
          mode: "timetable",
        },
        {
          href: "/attendance",
          label: "Attendance",
          iconKey: "attendance",
          mode: "timetable",
        },
        { href: "/calendar", label: "Diary", iconKey: "diary" },
        { href: "/fixtures", label: "Fixtures", iconKey: "fixtures" },
      ],
    },
  ],
  growth: [
    {
      title: "Campaigns",
      items: [
        { href: "/marketing/campaigns", label: "Campaign kits", iconKey: "campaigns", adminOnly: true },
        { href: "/marketing/outreach", label: "Corporate outreach", iconKey: "outreach", adminOnly: true },
        { href: "/marketing/ads", label: "Ads", iconKey: "ads", adminOnly: true },
        { href: "/marketing/schedule", label: "Publishing schedule", iconKey: "calendar", adminOnly: true },
        { href: "/marketing/calendar", label: "Seasonal calendar", iconKey: "calendar", adminOnly: true },
        { href: "/marketing/research", label: "Competitors", iconKey: "competitors", adminOnly: true },
      ],
    },
    {
      title: "Messaging",
      items: [
        { href: "/campaigns", label: "Broadcasts & email", iconKey: "broadcasts", adminOnly: true, exact: true },
        { href: "/campaigns/whatsapp", label: "WhatsApp broadcasts", iconKey: "whatsapp", adminOnly: true },
        { href: "/campaigns/contacts", label: "Email audience", iconKey: "people", adminOnly: true },
        { href: "/campaigns/domains", label: "Sending domains", iconKey: "website", adminOnly: true },
        { href: "/automations", label: "Automations", iconKey: "automations", exact: true },
        { href: "/automations/sent", label: "Sent automations", iconKey: "clock" },
        { href: "/activity", label: "Activity & AI log", iconKey: "activity" },
      ],
    },
    {
      title: "Studio & web",
      items: [
        { href: "/content-studio", label: "Content Studio", iconKey: "contentStudio", exact: true },
        { href: "/content-studio/ads", label: "Ad creative library", iconKey: "ads" },
        { href: "/content-studio/library", label: "Media library", iconKey: "contentStudio" },
        { href: "/cms", label: "Website", iconKey: "website", adminOnly: true, badgeHref: "/cms" },
      ],
    },
  ],
  programmes: [
    {
      title: "Nutrition",
      items: [
        { href: "/nutrition", label: "Nutrition plans", iconKey: "nutrition", exact: true },
        { href: "/nutrition/meals", label: "Meals", iconKey: "nutrition" },
        { href: "/nutrition/foods", label: "Foods", iconKey: "nutrition" },
      ],
    },
    {
      title: "Workouts",
      items: [
        { href: "/workout", label: "Programs", iconKey: "workouts", exact: true },
        { href: "/workout/workouts", label: "Workout sessions", iconKey: "workouts" },
        { href: "/workout/exercises", label: "Exercise library", iconKey: "workouts" },
        { href: "/workout/circuits", label: "Circuits", iconKey: "workouts" },
        { href: "/workout/library", label: "Program library", iconKey: "workouts" },
      ],
    },
    {
      title: "Forms",
      items: [
        { href: "/forms", label: "All forms", iconKey: "forms", exact: true },
        { href: "/forms/contact", label: "Contact forms", iconKey: "forms" },
        { href: "/forms/initial", label: "Initial questionnaire", iconKey: "forms" },
        { href: "/forms/checkin", label: "Check-in form", iconKey: "forms" },
        { href: "/forms/habits", label: "Daily habits", iconKey: "forms" },
        { href: "/forms/terms", label: "Terms and conditions", iconKey: "forms" },
      ],
    },
  ],
  commerce: [
    {
      title: "Products",
      items: [
        { href: "/packages", label: "Session bundles", iconKey: "bundles", mode: "appointments" },
        { href: "/memberships", label: "Memberships", iconKey: "memberships" },
        { href: "/session-packages", label: "Package plans", iconKey: "packagePlans", mode: "timetable" },
        { href: "/vouchers", label: "Gift vouchers", iconKey: "vouchers" },
      ],
    },
    {
      title: "Money",
      items: [
        { href: "/payments", label: "Payments & receipts", iconKey: "receipts" },
        { href: "/reports", label: "Reports", iconKey: "reports", adminOnly: true },
      ],
    },
  ],
  settings: [
    {
      title: "Workspace",
      items: [
        { href: "/settings", label: "All settings", iconKey: "settings", exact: true },
        { href: "/settings/business", label: "Business profile", iconKey: "business" },
        { href: "/settings/connections", label: "Connections", iconKey: "connections" },
        { href: "/settings/billing", label: "Billing & plan", iconKey: "billing", adminOnly: true },
        { href: "/staff", label: "Staff", iconKey: "staff", adminOnly: true },
        { href: "/my-app", label: "Client app & accent", iconKey: "clientApp" },
        { href: "/settings/notifications", label: "Notifications", iconKey: "notifications" },
        { href: "/agents", label: "Model & AI credits", iconKey: "sparkle", adminOnly: true },
      ],
    },
    {
      title: "Account",
      items: [
        {
          href: "/training",
          label: "Sales training",
          iconKey: "training",
          tenants: ["optimal-health", "renova"],
        },
        {
          href: "/setup",
          label: "Set-up guide",
          iconKey: "setup",
          adminOnly: true,
          onlyWhenShowSetup: true,
          dot: true,
        },
        { href: "/change-password", label: "Change password", iconKey: "lock" },
      ],
    },
  ],
};

/**
 * Resolve any authenticated app pathname to its top-level Macro rail workspace.
 */
export function resolveActiveWorkspace(pathname: string | null | undefined): WorkspaceId {
  const p = (pathname ?? "").trim();
  if (!p || p === "/" || p === "/dashboard" || p.startsWith("/dashboard/")) return "home";
  if (p === "/adonis" || p.startsWith("/adonis/")) return "adonis";
  if (p === "/activity" || p.startsWith("/activity/")) return "activity";
  if (p === "/communication" || p.startsWith("/communication/")) return "inbox";
  if (p === "/calls" || p.startsWith("/calls/")) return "calls";
  if (p === "/tasks" || p.startsWith("/tasks/")) return "tasks";
  if (p === "/leads" || p.startsWith("/leads/")) return "leads";
  if (
    p === "/clients" ||
    p.startsWith("/clients/") ||
    p === "/contacts" ||
    p.startsWith("/contacts/") ||
    p === "/squads" ||
    p.startsWith("/squads/")
  ) {
    return "clients";
  }
  if (
    p === "/appointments" ||
    p.startsWith("/appointments/") ||
    p === "/timetable" ||
    p.startsWith("/timetable/") ||
    p === "/attendance" ||
    p.startsWith("/attendance/") ||
    p === "/calendar" ||
    p.startsWith("/calendar/") ||
    p === "/fixtures" ||
    p.startsWith("/fixtures/")
  ) {
    return "schedule";
  }
  if (
    p === "/marketing" ||
    p.startsWith("/marketing/") ||
    p === "/campaigns" ||
    p.startsWith("/campaigns/") ||
    p === "/content-studio" ||
    p.startsWith("/content-studio/") ||
    p === "/cms" ||
    p.startsWith("/cms/") ||
    p === "/automations" ||
    p.startsWith("/automations/")
  ) {
    return "growth";
  }
  if (
    p === "/nutrition" ||
    p.startsWith("/nutrition/") ||
    p === "/workout" ||
    p.startsWith("/workout/") ||
    p === "/forms" ||
    p.startsWith("/forms/")
  ) {
    return "programmes";
  }
  if (
    p === "/packages" ||
    p.startsWith("/packages/") ||
    p === "/memberships" ||
    p.startsWith("/memberships/") ||
    p === "/session-packages" ||
    p.startsWith("/session-packages/") ||
    p === "/vouchers" ||
    p.startsWith("/vouchers/") ||
    p === "/payments" ||
    p.startsWith("/payments/") ||
    p === "/reports" ||
    p.startsWith("/reports/")
  ) {
    return "commerce";
  }
  if (p === "/guide" || p.startsWith("/guide/")) return "guide";
  if (
    p === "/settings" ||
    p.startsWith("/settings/") ||
    p === "/staff" ||
    p.startsWith("/staff/") ||
    p === "/my-app" ||
    p.startsWith("/my-app/") ||
    p === "/agents" ||
    p.startsWith("/agents/") ||
    p === "/training" ||
    p.startsWith("/training/") ||
    p === "/setup" ||
    p.startsWith("/setup/") ||
    p === "/change-password" ||
    p.startsWith("/change-password/")
  ) {
    return "settings";
  }
  return "home";
}

function resolveSections(
  sections: RawSubPanelSection[],
  ctx: WorkspaceNavContext,
): SubPanelSection[] {
  const badges = ctx.navBadges ?? {};
  const out: SubPanelSection[] = [];
  for (const sec of sections) {
    const items: SubPanelItem[] = [];
    for (const raw of sec.items) {
      if (!isRouteAllowed(raw, ctx)) continue;
      const badge = raw.badgeHref ? (badges[raw.badgeHref] ?? 0) : 0;
      items.push({
        href: raw.href,
        label: typeof raw.label === "function" ? raw.label(ctx) : raw.label,
        iconKey: raw.iconKey,
        badge: badge > 0 ? badge : undefined,
        dot: raw.dot,
        exact: raw.exact,
        queryMatch: raw.queryMatch,
        requireCleanQuery: raw.requireCleanQuery,
      });
    }
    if (items.length > 0) {
      out.push({ title: sec.title, items });
    }
  }
  return out;
}

function firstSubPanelHref(workspaceId: WorkspaceId, ctx: WorkspaceNavContext): string | null {
  const raw = SUBPANEL_SECTIONS[workspaceId];
  if (!raw) return null;
  const resolved = resolveSections(raw, ctx);
  for (const sec of resolved) {
    if (sec.items.length > 0) return sec.items[0]!.href;
  }
  return null;
}

/**
 * Build the primary far-left Macro icon rail items (excluding bottom utilities
 * such as Notifications, Guide, Theme, Settings, and Profile). Every rail entry
 * passes through `pathAllowed` so desktop rail, mobile drawer, and Cmd+K agree.
 */
export function buildPrimaryRailWorkspaces(ctx: WorkspaceNavContext): RailWorkspaceItem[] {
  const badges = ctx.navBadges ?? {};
  const items: RailWorkspaceItem[] = [];

  if (pathAllowed(ctx.featureFlags, "/adonis")) {
    const queueCount = badges["/adonis"] ?? 0;
    items.push({
      id: "adonis",
      label: "Adonis",
      href: "/adonis",
      iconKey: "adonis",
      badge: queueCount,
      hasDot: queueCount > 0,
      hasShellSubPanel: false,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/dashboard")) {
    items.push({
      id: "home",
      label: "Home",
      href: "/dashboard",
      iconKey: "home",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: false,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/communication")) {
    const unread = badges["/communication"] ?? 0;
    items.push({
      id: "inbox",
      label: "Inbox",
      href: "/communication",
      iconKey: "inbox",
      badge: unread,
      hasDot: unread > 0,
      hasShellSubPanel: false,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/calls")) {
    items.push({
      id: "calls",
      label: "Calls",
      href: "/calls",
      iconKey: "calls",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: true,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/tasks")) {
    items.push({
      id: "tasks",
      label: "Tasks",
      href: "/tasks",
      iconKey: "tasks",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: false,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/leads")) {
    const waiting = badges["/leads"] ?? 0;
    items.push({
      id: "leads",
      label: "Leads",
      href: "/leads",
      iconKey: "leads",
      badge: waiting,
      hasDot: waiting > 0,
      hasShellSubPanel: true,
    });
  }

  const clientsHref = firstSubPanelHref("clients", ctx);
  if (clientsHref) {
    items.push({
      id: "clients",
      label: ctx.vocab.members,
      href: pathAllowed(ctx.featureFlags, "/clients") ? "/clients" : clientsHref,
      iconKey: "people",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: true,
    });
  }

  const scheduleHref = firstSubPanelHref("schedule", ctx);
  if (scheduleHref) {
    const label =
      scheduleHref === "/fixtures"
        ? "Fixtures"
        : ctx.schedulingMode === "timetable"
          ? "Timetable"
          : ctx.schedulingMode === "hybrid"
            ? "Schedule"
            : ctx.vocab.bookings;
    const iconKey: NavIconKey =
      scheduleHref === "/fixtures"
        ? "fixtures"
        : ctx.schedulingMode === "timetable"
          ? "timetable"
          : "appointments";
    items.push({
      id: "schedule",
      label,
      href: scheduleHref,
      iconKey,
      badge: 0,
      hasDot: false,
      hasShellSubPanel: true,
    });
  }

  const growthHref = firstSubPanelHref("growth", ctx);
  if (growthHref) {
    const cmsPending = ctx.isAdmin ? (badges["/cms"] ?? 0) : 0;
    items.push({
      id: "growth",
      label: "Growth",
      href: growthHref,
      iconKey: "campaigns",
      badge: cmsPending,
      hasDot: cmsPending > 0,
      hasShellSubPanel: true,
    });
  }

  const programmesHref = firstSubPanelHref("programmes", ctx);
  if (programmesHref) {
    items.push({
      id: "programmes",
      label: ctx.vocab.programmes,
      href: programmesHref,
      iconKey: "programmes",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: true,
    });
  }

  const commerceHref = firstSubPanelHref("commerce", ctx);
  if (commerceHref) {
    items.push({
      id: "commerce",
      label: "Commerce",
      href: commerceHref,
      iconKey: "commerce",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: true,
    });
  }

  if (pathAllowed(ctx.featureFlags, "/activity")) {
    items.push({
      id: "activity",
      label: "Activity",
      href: "/activity",
      iconKey: "activity",
      badge: 0,
      hasDot: false,
      hasShellSubPanel: false,
    });
  }

  return items;
}

/**
 * Build the contextual left sub-panel for a workspace. Returns null for
 * full-width workspaces and workspaces that render their own left rail.
 */
export function buildSubPanelForWorkspace(
  workspaceId: WorkspaceId,
  ctx: WorkspaceNavContext,
): ResolvedSubPanel | null {
  if (
    workspaceId === "home" ||
    workspaceId === "activity" ||
    workspaceId === "adonis" ||
    workspaceId === "inbox" ||
    workspaceId === "tasks" ||
    workspaceId === "guide"
  ) {
    return null;
  }

  const raw = SUBPANEL_SECTIONS[workspaceId];
  if (!raw) return null;
  const sections = resolveSections(raw, ctx);
  if (sections.length === 0) return null;

  let title: string;
  let primaryAction: SubPanelAction | undefined;

  switch (workspaceId) {
    case "calls":
      title = "Calls";
      if (pathAllowed(ctx.featureFlags, "/calls/new")) {
        primaryAction = { label: "Quick call", href: "/calls/new" };
      }
      break;
    case "leads":
      title = "Leads";
      if (pathAllowed(ctx.featureFlags, "/leads/new")) {
        primaryAction = { label: "New lead", href: "/leads/new" };
      }
      break;
    case "clients":
      title = ctx.vocab.members;
      if (pathAllowed(ctx.featureFlags, "/clients/new")) {
        primaryAction = {
          label: `New ${ctx.vocab.member.toLowerCase()}`,
          href: "/clients/new",
        };
      }
      break;
    case "schedule":
      title =
        ctx.schedulingMode === "timetable"
          ? "Timetable"
          : ctx.schedulingMode === "hybrid"
            ? "Schedule"
            : ctx.vocab.bookings;
      if (
        modeAllows("appointments", ctx.schedulingMode) &&
        pathAllowed(ctx.featureFlags, "/appointments/new")
      ) {
        primaryAction = {
          label: `New ${ctx.vocab.booking.toLowerCase()}`,
          href: "/appointments/new",
        };
      }
      break;
    case "growth":
      title = "Growth";
      break;
    case "programmes":
      title = ctx.vocab.programmes;
      break;
    case "commerce":
      title = "Commerce";
      break;
    case "settings":
      title = "Settings";
      break;
    default:
      return null;
  }

  return {
    workspaceId,
    title,
    primaryAction,
    sections,
  };
}

/**
 * Determine whether a sub-panel link is active for the current pathname + search params.
 */
export function isSubPanelItemActive(
  item: SubPanelItem,
  pathname: string | null | undefined,
  searchParams?: URLSearchParams | null,
): boolean {
  const p = pathname ?? "";
  const cleanHref = stripQuery(item.href);

  if (item.queryMatch) {
    if (p !== cleanHref) return false;
    if (!searchParams) return false;
    return Object.entries(item.queryMatch).every(([k, v]) => searchParams.get(k) === v);
  }

  if (item.requireCleanQuery) {
    if (p !== cleanHref) return false;
    if (!searchParams) return true;
    const filter = searchParams.get("filter");
    const plan = searchParams.get("plan");
    return (!filter || filter === "all") && (!plan || plan === "all");
  }

  if (item.exact) {
    return p === cleanHref;
  }

  return p === cleanHref || p.startsWith(`${cleanHref}/`);
}

/**
 * Build the mobile slide-over drawer links under the exact same visibility gates
 * as the desktop rail and sub-panels.
 */
export function buildMobileNav(ctx: WorkspaceNavContext): MobileNavModel {
  const showAdonis = isRouteAllowed(ADONIS_LINK_DEF, ctx);
  const showDashboard = isRouteAllowed(DASHBOARD_LINK_DEF, ctx);
  const topLinks = NAV_TOP_DEFS.filter((l) => isRouteAllowed(l, ctx));
  const groups: NavGroupDef[] = [];
  for (const g of NAV_GROUP_DEFS) {
    if (g.adminOnly && !ctx.isAdmin) continue;
    const children = g.children.filter((c) => isRouteAllowed(c, ctx));
    if (children.length > 0) groups.push({ ...g, children });
  }
  return { showAdonis, showDashboard, topLinks, groups };
}

/** True if a mobile drawer link matches the current route family. */
export function isMobileLinkActive(
  item: Pick<NavLinkDef, "href" | "exact">,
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

/**
 * Build the deduplicated, visibility-gated Cmd+K command list directly from
 * the canonical route definitions (no dependency on Sidebar.tsx).
 */
export function buildWorkspaceCommands(ctx: CommandContext): Command[] {
  const flat = buildCommands(
    [ADONIS_LINK_DEF, DASHBOARD_LINK_DEF, ...NAV_TOP_DEFS, ...NAV_GROUP_DEFS, ...PALETTE_SUB_GROUP_DEFS],
    ctx,
  );
  const seen = new Set<string>();
  return flat.filter((c) => (seen.has(c.href) ? false : (seen.add(c.href), true)));
}

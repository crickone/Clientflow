import type { Vocab } from "@/lib/vocabulary";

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
  | "fixtures";

export interface NavLinkDef {
  href: string;
  label: string;
  iconKey: NavIconKey;
  adminOnly?: boolean;
  tenants?: string[];
  mode?: "appointments" | "timetable";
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

/** Core daily destinations — flat at the top of the rail, one click away. */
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
 * Four clean single-level sections (zero 2-level nested accordions). Sub-pages
 * for People, Schedule, Marketing, Broadcasts & email, Products, Nutrition,
 * Workouts, and Forms live in workspace tab bars and remain individually
 * indexed in Cmd+K via PALETTE_SUB_GROUP_DEFS.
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
      { href: "/setup", label: "Set-up guide", iconKey: "setup", adminOnly: true, dot: true },
    ],
  },
];

/**
 * Workspace sub-routes rendered as top tabs inside their parent workspace,
 * indexed in Cmd+K so every destination stays one shortcut away without
 * cluttering the sidebar with nested sub-menus.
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
    label: "People",
    iconKey: "contacts",
    children: [
      { href: "/contacts", label: "All contacts", iconKey: "contacts" },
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
      { href: "/my-app", label: "Client app & accent", iconKey: "clientApp" },
      { href: "/settings/notifications", label: "Notification settings", iconKey: "settings" },
      { href: "/change-password", label: "Change password", iconKey: "settings" },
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

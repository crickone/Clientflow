/**
 * Which modules a business has.
 *
 * The app has around twenty-five destinations; they collapse to the dozen
 * below, because a client either does nutrition or does not, and the three
 * nutrition pages travel together. A base price plus add-ons was the pricing
 * already agreed, so the switch is per module rather than per tier; tiers
 * can arrive later as presets that set the same flags.
 *
 * UNSET MEANS EVERYTHING ON. A tenant with no `features` key behaves exactly
 * as it did before this existed, which is what makes the change safe to ship
 * to a live fleet. Only an explicit `false` turns something off.
 *
 * NO SERVER IMPORTS. The sidebar (a client component) and the route guard (a
 * server module) both read this, so it stays pure.
 */

export interface ModuleDef {
  key: string;
  label: string;
  /** What the client loses if it is switched off, in their terms. */
  blurb: string;
  /** Path prefixes this module owns. The guard matches on these. */
  paths: string[];
  /**
   * The platform rollout before an owner has set one in the console. Absent
   * means everyone. A module that is not ready for the fleet says "none".
   */
  defaultRollout?: "all" | "none";
}

export const MODULE_CATALOG: ModuleDef[] = [
  { key: "leads", label: "Leads", blurb: "The pipeline board and lead intake.", paths: ["/leads"] },
  { key: "communication", label: "Communication", blurb: "The combined inbox: email and WhatsApp.", paths: ["/communication"] },
  { key: "calendar", label: "Calendar and appointments", blurb: "One-to-one bookings and the calendar.", paths: ["/calendar", "/appointments"] },
  { key: "timetable", label: "Timetable and attendance", blurb: "Group classes, the schedule and attendance.", paths: ["/timetable", "/attendance"] },
  { key: "nutrition", label: "Nutrition", blurb: "Nutrition plans, meals and the food library.", paths: ["/nutrition"] },
  { key: "workout", label: "Workout", blurb: "Programs, workouts, circuits and the exercise library.", paths: ["/workout"] },
  { key: "programs", label: "Programs", blurb: "The program library members run on their own, and DIY training mode.", paths: ["/workout/library"], defaultRollout: "none" },
  { key: "forms", label: "Forms", blurb: "Questionnaires, check-ins, habits and contact forms.", paths: ["/forms"] },
  { key: "automations", label: "Automations", blurb: "Trigger-based message series.", paths: ["/automations"] },
  { key: "products", label: "Memberships and packages", blurb: "Memberships, packages, session bundles and vouchers.", paths: ["/memberships", "/session-packages", "/packages", "/vouchers"] },
  { key: "staff", label: "Staff and reports", blurb: "The staff roster, payroll and reporting.", paths: ["/staff", "/reports"] },
  { key: "marketing", label: "Marketing and websites", blurb: "Campaigns, the seasonal calendar, research, the CMS and the schedule.", paths: ["/marketing", "/cms"] },
  { key: "content_studio", label: "Content Studio", blurb: "Designed posts, blogs and video.", paths: ["/content-studio"] },
  { key: "email_campaigns", label: "Email campaigns", blurb: "Bulk email, contacts and sending domains.", paths: ["/campaigns"] },
  { key: "client_app", label: "Client app", blurb: "The members' own app and its branding.", paths: ["/my-app"] },
  { key: "adonis_map", label: "Adonis business map", blurb: "Adonis reads people, bookings, memberships, packages, orders and messages as one connected map.", paths: [] },
  { key: "adonis_sandbox", label: "Adonis Sandbox Studio", blurb: "Isolated cloud microVM with terminal, browser, FFmpeg, HyperFrames, Remotion, and Python for custom motion graphics and automation.", paths: [] },
  { key: "voucher_store", label: "Online voucher store", blurb: "Gift vouchers sold on the business's own website, paid into its own Stripe.", paths: ["/vouchers/store"], defaultRollout: "none" },
  { key: "gaa", label: "GAA Squads & Fixtures", blurb: "Multi-squad rosters, match and pitch training planner, player RSVP, and 1–15 GAA pitch team sheets.", paths: ["/squads", "/fixtures"] },
];

export const MODULE_KEYS: readonly string[] = MODULE_CATALOG.map((m) => m.key);

/** A tenant's flags. Absent keys, and an absent object, mean on. */
export type FeatureFlags = Record<string, boolean>;

/**
 * Default module set for a GAA Club (`venueType === "gaa_club"`): keeps the
 * sidebar focused on Squads, Fixtures, 1–15 Team Sheets, Workouts/Cardio/Circuits,
 * Nutrition, Forms, Player App, Inbox, Club Memberships & Staff while switching
 * off gym/clinic sales clutter (Leads, Timetable, Calendar, Ads/Marketing,
 * Content Studio, Automations, Voucher Store) unless explicitly enabled in
 * Admin Console → Features.
 */
export const GAA_CLUB_DEFAULT_MODULES: FeatureFlags = {
  gaa: true,
  workout: true,
  nutrition: true,
  forms: true,
  client_app: true,
  communication: true,
  products: true,
  staff: true,
  leads: false,
  timetable: false,
  calendar: false,
  marketing: false,
  content_studio: false,
  email_campaigns: false,
  automations: false,
  voucher_store: false,
};

export function parseFeatureFlags(raw: unknown): FeatureFlags {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: FeatureFlags = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (MODULE_KEYS.includes(k) && typeof v === "boolean") out[k] = v;
  }
  return out;
}

export function isModuleOn(flags: FeatureFlags, key: string): boolean {
  return flags[key] !== false;
}

/**
 * The module that owns a path, or null when no module claims it (the
 * dashboard, settings, Adonis: never switchable, because a business with no
 * settings page cannot be supported).
 *
 * Longest prefix wins, so `/nutrition/foods` resolves to nutrition rather
 * than to anything that happens to share a shorter prefix.
 */
export function moduleForPath(pathname: string): ModuleDef | null {
  let best: { def: ModuleDef; length: number } | null = null;
  for (const def of MODULE_CATALOG) {
    for (const p of def.paths) {
      if ((pathname === p || pathname.startsWith(`${p}/`)) && (!best || p.length > best.length)) {
        best = { def, length: p.length };
      }
    }
  }
  return best?.def ?? null;
}

/** Whether a path may be opened with these flags. Unclaimed paths are always allowed. */
export function pathAllowed(flags: FeatureFlags, pathname: string): boolean {
  const def = moduleForPath(pathname);
  return def ? isModuleOn(flags, def.key) : true;
}

/**
 * Staged rollout of a module across the fleet, set from the console. A
 * tenant's own explicit `false` always wins; the rollout only decides for
 * tenants that have not been switched off by hand.
 */
export interface PlatformFlag {
  key: string;
  mode: "all" | "none" | "percent" | "allow";
  percent: number;
  allow: number[];
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function rolloutIncludes(flag: PlatformFlag, tenantId: number): boolean {
  switch (flag.mode) {
    case "all": return true;
    case "none": return false;
    case "allow": return flag.allow.includes(tenantId);
    case "percent": return fnv(`${flag.key}:${tenantId}`) % 100 < Math.max(0, Math.min(100, flag.percent));
    default: return true;
  }
}

export function applyRollout(tenantFlags: FeatureFlags, platform: PlatformFlag[], tenantId: number): FeatureFlags {
  const out: FeatureFlags = { ...tenantFlags };
  for (const f of platform) {
    if (!MODULE_KEYS.includes(f.key)) continue;
    if (!rolloutIncludes(f, tenantId)) out[f.key] = false;
  }
  return out;
}

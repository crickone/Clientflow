import "server-only";
import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { controlSqlite } from "@/lib/db/control";
import {
  getFeatureFlags,
  getFeatureFlagsForTenant,
  getVenueType,
  getVenueTypeForTenant,
  readKey,
  readKeyForTenant,
  setKey,
  type VenueType,
} from "@/lib/settings";
import { isModuleOn, type FeatureFlags } from "@/lib/features";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { isEmailConfiguredForTenant } from "@/lib/email";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import { listFacebookPages } from "@/lib/facebook/pages";
import { isGoogleProfileConnected } from "@/lib/google/business";
import { getSendingDomain } from "@/lib/marketing/domains";
import { getVocab, type Vocab } from "@/lib/vocabulary";

export type SetupGroup = "foundation" | "channels" | "data";
export type SetupAction =
  | { kind: "link"; href: string; secondaryHref?: string }
  | { kind: "inline-business" }
  | { kind: "ack-venue" };
export interface SetupStepDef {
  id: string; group: SetupGroup; title: string; blurb: string;
  agencyNote?: string; optional?: boolean; action: SetupAction;
  labelKey?: "services" | "members";
}
export interface SetupStepStatus extends SetupStepDef { done: boolean; skipped: boolean }
export interface SetupSummary {
  steps: SetupStepStatus[];
  requiredDone: number; requiredTotal: number; resolved: number; total: number;
  allResolved: boolean; nextHref: string | null; nextTitle: string | null;
}

/**
 * Default full step catalog (clinic/gym with all modules on). Preserved for
 * callers and tests that inspect the canonical full checklist.
 */
export const SETUP_STEPS: SetupStepDef[] = [
  { id: "business", group: "foundation", title: "Business essentials",
    blurb: "Your name, contact details and website — shown across the app and used in AI content.",
    action: { kind: "inline-business" } },
  { id: "venue", group: "foundation", title: "Venue type & scheduling",
    blurb: "Tell us whether you run a clinic, gym or GAA club, and how you schedule.",
    action: { kind: "ack-venue" } },
  { id: "ai_context", group: "foundation", title: "Teach the AI your business",
    blurb: "Answer a few questions and Adonis writes your brief, marketing brain and photo style, so content sounds like you.",
    action: { kind: "link", href: "/settings/business/interview" } },
  { id: "branding", group: "foundation", title: "Logo",
    blurb: "Upload your logo (used on posts, cards and the app).",
    action: { kind: "link", href: "/settings/branding" } },
  { id: "services", group: "foundation", title: "Services", labelKey: "services",
    blurb: "Add what you offer so it can be booked, sold and written about.",
    action: { kind: "link", href: "/settings/therapies" } },
  { id: "email", group: "channels", title: "Connect email",
    blurb: "Send from your own address — connect Gmail or your verified domain.",
    action: { kind: "link", href: "/settings/email" } },
  { id: "whatsapp", group: "channels", title: "WhatsApp", optional: true,
    blurb: "Message leads and clients from a connected WhatsApp number.",
    action: { kind: "link", href: "/settings/integrations/whatsapp" } },
  { id: "facebook", group: "channels", title: "Facebook Lead Ads", optional: true,
    blurb: "Pull Lead Ads leads in automatically once your Page is connected.",
    agencyNote: "Client Pages need our Meta app approved — your account manager connects this with you.",
    action: { kind: "link", href: "/settings/integrations/facebook" } },
  { id: "google", group: "channels", title: "Google Business Profile", optional: true,
    blurb: "Post to Google, answer your reviews and see how people find you in Search and Maps.",
    action: { kind: "link", href: "/settings/integrations/google" } },
  { id: "domain", group: "channels", title: "Campaign sending domain", optional: true,
    blurb: "Verify a domain to send bulk email campaigns at scale.",
    agencyNote: "Agency-managed — only needed for bulk email marketing.",
    action: { kind: "link", href: "/campaigns/domains" } },
  { id: "clients", group: "data", title: "Import your clients", labelKey: "members",
    blurb: "Bring your existing list in from a CSV (Mindbody, Glofox, TeamUp…), or add one by hand.",
    action: { kind: "link", href: "/clients/import", secondaryHref: "/clients/new" } },
  { id: "team", group: "data", title: "Invite your team", optional: true,
    blurb: "Add staff and admin accounts so your team can log in.",
    action: { kind: "link", href: "/settings/users" } },
];

/**
 * PURE: Build the setup checklist tailored to this business's venue type AND
 * enabled module flags — so a GAA club never sees Facebook Lead Ads or Clinic
 * therapy setup, and a pure Coaching PT never sees disabled marketing channels.
 */
export function setupStepsForBusiness(venueType: VenueType, flags: FeatureFlags): SetupStepDef[] {
  const hasLeads = isModuleOn(flags, "leads");
  const hasComms = isModuleOn(flags, "communication");
  const hasMarketing = isModuleOn(flags, "marketing");
  const hasContentStudio = isModuleOn(flags, "content_studio");
  const hasEmailCampaigns = isModuleOn(flags, "email_campaigns");
  const hasCalendar = isModuleOn(flags, "calendar");
  const hasTimetable = isModuleOn(flags, "timetable");
  const hasWorkout = isModuleOn(flags, "workout");
  const hasGaa = isModuleOn(flags, "gaa");
  const hasCreative = hasMarketing || hasContentStudio;

  const steps: SetupStepDef[] = [];

  if (venueType === "gaa_club") {
    // ── Club basics ──
    steps.push(
      {
        id: "business",
        group: "foundation",
        title: "Club essentials",
        blurb: "Your club name, home pitch address, contact phone and website — shown on team sheets and the Player App.",
        action: { kind: "inline-business" },
      },
      {
        id: "branding",
        group: "foundation",
        title: "Club crest & colours",
        blurb: "Upload your club crest (used on 1–15 matchday graphics, squad cards and the Player App).",
        action: { kind: "link", href: "/settings/branding" },
      },
      {
        id: "ai_context",
        group: "foundation",
        title: "Brief Adonis on your club",
        blurb: "Answer a few quick questions about your codes, grades and training style so Adonis plans sessions and writes messages like your management team.",
        action: { kind: "link", href: "/settings/business/interview" },
      },
    );

    if (hasGaa) {
      steps.push(
        {
          id: "gaa_squads",
          group: "foundation",
          title: "Create your first squad",
          blurb: "Set up your squads (Senior, Junior, Minor, LGFA, Camogie) with jersey colours and match format.",
          action: { kind: "link", href: "/squads" },
        },
        {
          id: "gaa_fixtures",
          group: "foundation",
          title: "Schedule a match or pitch session",
          blurb: "Add an upcoming fixture or pitch training with throw-in time, meet time and venue Eircode so players can RSVP.",
          action: { kind: "link", href: "/fixtures" },
        },
        {
          id: "gaa_team_sheet",
          group: "foundation",
          title: "Build a 1–15 team sheet",
          optional: true,
          blurb: "Drag players into your 1–15 formation, publish it to the Player App or export a WhatsApp-ready matchday PNG.",
          action: { kind: "link", href: "/fixtures" },
        },
      );
    }

    if (hasWorkout) {
      steps.push({
        id: "training_plan",
        group: "foundation",
        title: "Add a conditioning or gym plan",
        optional: true,
        blurb: "Create a pitch conditioning circuit, cardio block or strength programme to assign straight to a squad.",
        action: { kind: "link", href: "/workout/circuits", secondaryHref: "/workout" },
      });
    }

    // ── Channels (strictly module-gated) ──
    if (hasComms) {
      steps.push(
        {
          id: "email",
          group: "channels",
          title: "Connect club email",
          blurb: "Send club notices, Player App invites and fixture updates from your own club address.",
          action: { kind: "link", href: "/settings/email" },
        },
        {
          id: "whatsapp",
          group: "channels",
          title: "WhatsApp",
          optional: true,
          blurb: "Message players and parents directly from a connected club WhatsApp number.",
          action: { kind: "link", href: "/settings/integrations/whatsapp" },
        },
      );
    }
    if (hasLeads) {
      steps.push({
        id: "facebook",
        group: "channels",
        title: "Facebook Lead Ads",
        optional: true,
        blurb: "Pull new member or juvenile sign-up enquiries in automatically from your Facebook Page.",
        agencyNote: "Client Pages need our Meta app approved — your account manager connects this with you.",
        action: { kind: "link", href: "/settings/integrations/facebook" },
      });
    }
    if (hasMarketing) {
      steps.push({
        id: "google",
        group: "channels",
        title: "Google Business Profile",
        optional: true,
        blurb: "Keep your clubhouse hours, pitch location and updates synced on Google Search and Maps.",
        action: { kind: "link", href: "/settings/integrations/google" },
      });
    }
    if (hasEmailCampaigns) {
      steps.push({
        id: "domain",
        group: "channels",
        title: "Campaign sending domain",
        optional: true,
        blurb: "Verify a club domain to send newsletters and club updates at scale.",
        agencyNote: "Agency-managed — only needed for bulk email campaigns.",
        action: { kind: "link", href: "/campaigns/domains" },
      });
    }

    // ── Panel & management ──
    steps.push(
      {
        id: "clients",
        group: "data",
        title: "Add or import your players",
        blurb: "Upload your panel from a CSV spreadsheet (Foireann export, Excel…), or add players one by one.",
        action: { kind: "link", href: "/clients/import", secondaryHref: "/clients/new" },
      },
      {
        id: "team",
        group: "data",
        title: "Invite coaches & selectors",
        optional: true,
        blurb: "Add coaches, selectors and club officers so management can run squads and fixtures together.",
        action: { kind: "link", href: "/settings/users" },
      },
    );

    return steps;
  }

  // ── Clinic & Gym ──
  const isClinic = venueType === "clinic";

  steps.push(
    {
      id: "business",
      group: "foundation",
      title: "Business essentials",
      blurb: isClinic
        ? "Your clinic name, contact details, location and website — shown on bookings, receipts and the app."
        : "Your gym name, contact details, location and website — shown across the app and member portal.",
      action: { kind: "inline-business" },
    },
    {
      id: "venue",
      group: "foundation",
      title: "Venue type & scheduling",
      blurb: "Confirm whether you run a clinic, gym or GAA club, and how you schedule.",
      action: { kind: "ack-venue" },
    },
    {
      id: "ai_context",
      group: "foundation",
      title: "Teach the AI your business",
      blurb: hasCreative
        ? "Answer a few questions and Adonis writes your brief, marketing brain and photo style, so content and replies sound like you."
        : isClinic
          ? "Answer a few questions about your treatments, opening hours and policies so Adonis drafts accurate client replies."
          : "Answer a few questions about your coaching style, classes and policies so Adonis helps your members accurately.",
      action: { kind: "link", href: "/settings/business/interview" },
    },
    {
      id: "branding",
      group: "foundation",
      title: "Logo",
      blurb: hasCreative
        ? "Upload your logo (used on posts, cards, receipts and the app)."
        : "Upload your logo (used on receipts, cards and the member app).",
      action: { kind: "link", href: "/settings/branding" },
    },
  );

  if (hasCalendar || hasTimetable) {
    steps.push({
      id: "services",
      group: "foundation",
      title: isClinic ? "Therapies" : "Classes",
      labelKey: "services",
      blurb: isClinic
        ? "Add the therapies and treatments you offer with durations and prices so clients can book."
        : "Add the classes and sessions you run so members can book onto your timetable.",
      action: { kind: "link", href: "/settings/therapies" },
    });
  } else if (hasWorkout) {
    // Pure coaching plan (e.g. Adonis Coach) — no timetable/calendar enabled, so prompt their first programme!
    steps.push({
      id: "training_plan",
      group: "foundation",
      title: "Build your first programme",
      blurb: "Create a workout programme, cardio block or conditioning circuit ready to assign to clients.",
      action: { kind: "link", href: "/workout", secondaryHref: "/workout/circuits" },
    });
  }

  // ── Channels (strictly module-gated) ──
  if (hasComms) {
    steps.push(
      {
        id: "email",
        group: "channels",
        title: "Connect email",
        blurb: "Send confirmations, reminders and replies from your own address — connect Gmail or your verified domain.",
        action: { kind: "link", href: "/settings/email" },
      },
      {
        id: "whatsapp",
        group: "channels",
        title: "WhatsApp",
        optional: true,
        blurb: hasLeads
          ? isClinic
            ? "Message enquiries and clients from a connected WhatsApp number."
            : "Message leads and members from a connected WhatsApp number."
          : isClinic
            ? "Message clients directly from a connected WhatsApp number."
            : "Message members directly from a connected WhatsApp number.",
        action: { kind: "link", href: "/settings/integrations/whatsapp" },
      },
    );
  }
  if (hasLeads) {
    steps.push({
      id: "facebook",
      group: "channels",
      title: "Facebook Lead Ads",
      optional: true,
      blurb: "Pull Lead Ads leads in automatically once your Page is connected.",
      agencyNote: "Client Pages need our Meta app approved — your account manager connects this with you.",
      action: { kind: "link", href: "/settings/integrations/facebook" },
    });
  }
  if (hasMarketing) {
    steps.push({
      id: "google",
      group: "channels",
      title: "Google Business Profile",
      optional: true,
      blurb: "Post to Google, answer your reviews and see how people find you in Search and Maps.",
      action: { kind: "link", href: "/settings/integrations/google" },
    });
  }
  if (hasEmailCampaigns) {
    steps.push({
      id: "domain",
      group: "channels",
      title: "Campaign sending domain",
      optional: true,
      blurb: "Verify a domain to send bulk email campaigns at scale.",
      agencyNote: "Agency-managed — only needed for bulk email marketing.",
      action: { kind: "link", href: "/campaigns/domains" },
    });
  }

  // ── Data & team ──
  steps.push(
    {
      id: "clients",
      group: "data",
      title: isClinic ? "Import your clients" : "Import your members",
      labelKey: "members",
      blurb: isClinic
        ? "Bring your existing client list in from a CSV (Cliniko, Fresha, Phorest…), or add one by hand."
        : "Bring your existing member list in from a CSV (Glofox, Mindbody, TeamUp…), or add one by hand.",
      action: { kind: "link", href: "/clients/import", secondaryHref: "/clients/new" },
    },
    {
      id: "team",
      group: "data",
      title: "Invite your team",
      optional: true,
      blurb: isClinic
        ? "Add therapists, reception and admin accounts so your team can log in."
        : "Add coaches and admin accounts so your team can log in.",
      action: { kind: "link", href: "/settings/users" },
    },
  );

  return steps;
}

/** PURE: apply detections + skips to the defs, compute counts / allResolved / nextHref. */
export function summarizeSetup(
  defs: SetupStepDef[], detections: Record<string, boolean>, skips: Record<string, boolean>, vocab: Vocab,
): SetupSummary {
  const steps: SetupStepStatus[] = defs.map((d) => ({
    ...d,
    title: d.labelKey === "services" ? vocab.services
         : d.labelKey === "members" ? `Import your ${vocab.members.toLowerCase()}`
         : d.title,
    done: detections[d.id] === true,
    skipped: !detections[d.id] && skips[d.id] === true,
  }));
  const required = steps.filter((s) => !s.optional);
  const requiredDone = required.filter((s) => s.done).length;
  const resolved = steps.filter((s) => s.done || s.skipped).length;
  const firstUnresolved = steps.find((s) => !s.done && !s.skipped);
  const nextHref = firstUnresolved
    ? (firstUnresolved.action.kind === "link" ? firstUnresolved.action.href : "/setup")
    : null;
  return {
    steps,
    requiredDone, requiredTotal: required.length,
    resolved, total: steps.length,
    allResolved: firstUnresolved === undefined,
    nextHref,
    nextTitle: firstUnresolved?.title ?? null,
  };
}

function serviceCount(): number {
  return db.select({ n: sql<number>`COUNT(*)` }).from(schema.therapies).get()?.n ?? 0;
}
function clientCount(): number {
  return db.select({ n: sql<number>`COUNT(*)` }).from(schema.clients).get()?.n ?? 0;
}
function gaaSquadCount(): number {
  try {
    return db
      .select({ n: sql<number>`COUNT(*)` })
      .from(schema.gaaSquads)
      .where(sql`${schema.gaaSquads.isArchived} = 0`)
      .get()?.n ?? 0;
  } catch {
    return 0;
  }
}
function gaaFixtureCount(): number {
  try {
    return db.select({ n: sql<number>`COUNT(*)` }).from(schema.gaaEvents).get()?.n ?? 0;
  } catch {
    return 0;
  }
}
function gaaTeamSheetCount(): number {
  try {
    return db.select({ n: sql<number>`COUNT(*)` }).from(schema.gaaTeamSheets).get()?.n ?? 0;
  } catch {
    return 0;
  }
}
function trainingPlanCount(): number {
  try {
    const circuits = db.select({ n: sql<number>`COUNT(*)` }).from(schema.circuits).get()?.n ?? 0;
    if (circuits > 0) return circuits;
    const programs = db.select({ n: sql<number>`COUNT(*)` }).from(schema.workoutPrograms).get()?.n ?? 0;
    if (programs > 0) return programs;
    const workouts = db.select({ n: sql<number>`COUNT(*)` }).from(schema.workouts).get()?.n ?? 0;
    return workouts;
  } catch {
    return 0;
  }
}
function membershipCount(tenantId: number): number {
  const row = controlSqlite.prepare("SELECT COUNT(*) c FROM memberships WHERE tenant_id = ?").get(tenantId) as { c: number };
  return row.c;
}

/** Detections for an explicit tenant. Everything that reads the tenant DB runs under runWithTenant. */
function detectForTenant(tenantId: number): {
  defs: SetupStepDef[];
  detections: Record<string, boolean>;
  skips: Record<string, boolean>;
  vocab: Vocab;
} {
  return runWithTenant(tenantId, () => {
    const venueType = getVenueTypeForTenant(tenantId);
    const flags = getFeatureFlagsForTenant(tenantId);
    const defs = setupStepsForBusiness(venueType, flags);
    const p = getBusinessProfileForTenant(tenantId);

    const detections: Record<string, boolean> = {
      business: p.businessName.trim().length > 0 && (p.phone.trim().length > 0 || p.location.trim().length > 0),
      venue: readKeyForTenant<boolean>(tenantId, "setup_ack_venue", false) === true,
      ai_context: p.brief.trim().length > 0 || p.marketingBrain.trim().length > 0,
      branding: logoForTenant(tenantId) !== null,
      services: serviceCount() > 0,
      gaa_squads: gaaSquadCount() > 0,
      gaa_fixtures: gaaFixtureCount() > 0,
      gaa_team_sheet: gaaTeamSheetCount() > 0,
      training_plan: trainingPlanCount() > 0,
      email: isEmailConfiguredForTenant(tenantId),
      whatsapp: isWhatsAppConfiguredForTenant(tenantId),
      facebook: listFacebookPages(tenantId).length > 0,
      google: isGoogleProfileConnected(tenantId),
      domain: getSendingDomain(tenantId)?.state === "verified",
      clients: clientCount() > 0,
      team: membershipCount(tenantId) > 1,
    };
    const skips: Record<string, boolean> = Object.fromEntries(
      defs.filter((s) => s.optional).map((s) => [s.id, readKeyForTenant<boolean>(tenantId, `setup_skip_${s.id}`, false) === true]),
    );
    return { defs, detections, skips, vocab: getVocab(venueType) };
  });
}

function logoForTenant(tenantId: number): string | null {
  const v = readKeyForTenant<string | null>(tenantId, "branding_logo_filename", null);
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** The console's view: no request, the tenant named explicitly. */
export function getSetupSummaryForTenant(tenantId: number): SetupSummary {
  const { defs, detections, skips, vocab } = detectForTenant(tenantId);
  return summarizeSetup(defs, detections, skips, vocab);
}

/** WIRES live detections for the current (request) tenant. */
export function getSetupSummary(): SetupSummary {
  return getSetupSummaryForTenant(getCurrentTenant().id);
}

export function isSetupDismissed(): boolean { return readKey<boolean>("setup_complete", false) === true; }
export function setSetupDismissed(v: boolean): void { setKey("setup_complete", v); }
export function ackVenue(): void { setKey("setup_ack_venue", true); }
export function skipStep(id: string): void {
  const defs = setupStepsForBusiness(getVenueType(), getFeatureFlags());
  const step = defs.find((s) => s.id === id) ?? SETUP_STEPS.find((s) => s.id === id);
  if (!step || !step.optional) throw new Error("Only optional steps can be skipped.");
  setKey(`setup_skip_${id}`, true);
}

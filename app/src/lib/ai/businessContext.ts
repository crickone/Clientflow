import "server-only";

import type { ConfiguredFacts } from "@/lib/ai/factCheck";

import { db } from "@/lib/db";
import {
  blockOuts,
  gaaEvents,
  gaaSquadMembers,
  gaaSquads,
  gaaTeamSheets,
  googleReviews,
  therapies,
} from "@/lib/db/schema";
import { asc, desc, eq, inArray } from "drizzle-orm";
import type { BrandFooterMeta } from "@/lib/design/archetypes";
import { getSettings, getVenueType } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getPlanBriefing } from "@/lib/marketing/calendarNotes";
import { signoffRule, type CopyFormat } from "@/lib/ai/signoff";
import { NATURAL_WRITING_RULES } from "@/lib/ai/naturalVoice";
import { formatCatalog } from "@/lib/ai/businessCatalog";
import type { VenueType } from "@/lib/vocabulary";

/**
 * Shared, venue-aware prompt header for the Content Studio generators
 * (draftBlog, generateCarousel, planCut, refreshSlides). It supplies the business
 * identity (from the editable Business Profile), the real list of services from
 * the DB, and a voice block chosen by venue type — so the SAME generators produce
 * business-specific, clinic- or gym-appropriate copy.
 */

const VENUE_VOICE: Record<VenueType, string> = {
  clinic: `Voice & rules:
- Irish English (analyse, organise, behaviour) — never American spellings.
- Grounded, informative, and human. Short paragraphs, varied sentence length.
- NEVER promise therapeutic outcomes or cures. Describe what a service *is*, not
  what it *does to disease*. Use phrasing like "many clients find…", "research
  suggests…", "people often visit us when they're…".
- Avoid hype words ("revolutionary", "miracle", "unlock", "game-changer").
- Keep calls to action understated — an invitation, not a hard sell.`,
  gym: `Voice & rules:
- Irish English (analyse, organise, behaviour) — never American spellings.
- Energetic and motivational, but real — speak to results, consistency, and the
  community/atmosphere. Short, punchy paragraphs.
- Encourage without over-promising: no guaranteed results, no body-shaming, no
  fake medical claims. Describe what a session/class *is* and how it *feels*.
- Avoid hype words ("revolutionary", "miracle", "unlock", "game-changer").
- Use confident, action-led calls to action ("book your first class", "come and
  try it").`,
  gaa_club: `Voice & rules:
- Irish English (analyse, organise, behaviour) — never American spellings.
- Proud, grounded, community-first GAA club voice — clear matchday updates,
  squad news, fundraising, and training culture without clichés or corporate fluff.
- Keep details concrete: throw-in times, venues, squads, and club initiatives.
- Never invent scores, fixtures, sponsors, or player news that are not in the facts.
- Avoid hype words ("revolutionary", "miracle", "unlock", "game-changer").`,
};

/**
 * The sign-off rule for one format, with the sign-up URL filled in from the
 * Business Profile. The rules themselves live in the pure ./signoff module
 * (also imported by the campaign prompt builders, which run without a DB).
 */
export function getSignoffRule(format: CopyFormat): string {
  return signoffRule(format, getBusinessProfile().signupUrl);
}

/** The business identity line, composed from the editable Business Profile. */
export function getBusinessName(): string {
  const p = getBusinessProfile();
  const head = [p.businessName, p.tagline].filter(Boolean).join(", ");
  const where = p.location ? ` at ${p.location}` : "";
  const contact = [p.website, p.phone].filter(Boolean).join(" / ");
  const tail = contact ? ` (${contact})` : "";
  return `${head}${where}${tail}`;
}

/** Active services as bullet lines, built from the DB (not hardcoded). */
function formatServices(): string {
  const rows = db
    .select()
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all();

  if (rows.length === 0) {
    return "(No services are currently configured.)";
  }

  const lines = rows.map((t) => {
    const meta = `${t.defaultDurationMinutes} minutes, €${t.defaultPriceEur}`;
    const desc = t.description ? ` — ${t.description}` : "";
    return `- ${t.name} (${meta})${desc}`;
  });

  return (
    lines.join("\n") +
    "\n\nThese are the ONLY services offered. Do not invent or mention services " +
    "not in this list."
  );
}

/**
 * Just the services list — for generators (e.g. the B-roll planner) that need
 * the service context but not the copywriter role or voice rules.
 */
export function getServicesList(): string {
  return formatServices();
}

/**
 * The tenant's own durations and prices, as numbers rather than prose.
 *
 * formatServices puts the same values into the prompt as words. This returns
 * them as data so a finished slide can be CHECKED against them -- the prompt
 * has always forbidden inventing a session length and a carousel still came
 * back saying fifteen minutes on one slide and twelve on the next. See
 * lib/ai/factCheck.
 */
export function getConfiguredFacts(): ConfiguredFacts {
  const rows = db
    .select()
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all();
  return {
    durations: [
      ...new Set(
        rows
          .map((t) => t.defaultDurationMinutes)
          .filter((n): n is number => typeof n === "number" && n > 0),
      ),
    ],
    prices: [
      ...new Set(
        rows
          .map((t) => t.defaultPriceEur)
          .filter((n): n is number => typeof n === "number" && n > 0),
      ),
    ],
  };
}

/** Active GAA squads & upcoming fixtures snapshot for GAA club tenants. */
function formatGaaClubSnapshot(): string | null {
  try {
    const squads = db
      .select()
      .from(gaaSquads)
      .where(eq(gaaSquads.isArchived, false))
      .orderBy(asc(gaaSquads.name))
      .all();
    if (squads.length === 0) return null;

    const squadIds = squads.map((s) => s.id);
    const members = db
      .select({
        squadId: gaaSquadMembers.squadId,
        availabilityStatus: gaaSquadMembers.availabilityStatus,
      })
      .from(gaaSquadMembers)
      .where(inArray(gaaSquadMembers.squadId, squadIds))
      .all();

    const today = new Date().toISOString().slice(0, 10);
    const events = db
      .select()
      .from(gaaEvents)
      .where(inArray(gaaEvents.squadId, squadIds))
      .orderBy(asc(gaaEvents.date), asc(gaaEvents.startTime))
      .all();
    const upcoming = events
      .filter((e) => (e.status === "scheduled" || e.status === "postponed") && e.date >= today)
      .slice(0, 8);
    const recent = upcoming.length === 0 ? events.slice(-4).reverse() : [];
    const shownEvents = upcoming.length > 0 ? upcoming : recent;

    const eventIds = shownEvents.map((e) => e.id);
    const sheets = eventIds.length
      ? db
          .select({ eventId: gaaTeamSheets.eventId, status: gaaTeamSheets.status })
          .from(gaaTeamSheets)
          .where(inArray(gaaTeamSheets.eventId, eventIds))
          .all()
      : [];
    const sheetStatusByEvent = new Map(
      sheets.filter((s) => s.eventId != null).map((s) => [s.eventId!, s.status]),
    );
    const squadNameById = new Map(squads.map((s) => [s.id, s.name]));

    const lines: string[] = ["GAA club squads:"];
    for (const sq of squads) {
      const ms = members.filter((m) => m.squadId === sq.id);
      const injured = ms.filter(
        (m) => m.availabilityStatus === "injured" || m.availabilityStatus === "unavailable",
      ).length;
      lines.push(
        `- ${sq.name} (id #${sq.id}, ${sq.code}, ${sq.defaultFormat}-a-side, ${ms.length} players${injured ? `, ${injured} injured` : ""})`,
      );
    }

    if (shownEvents.length > 0) {
      lines.push("", upcoming.length > 0 ? "Upcoming fixtures & pitch sessions:" : "Recent fixtures & pitch sessions:");
      for (const ev of shownEvents) {
        const sheetStatus = sheetStatusByEvent.get(ev.id);
        const sheetNote = sheetStatus ? ` · team sheet ${sheetStatus}` : "";
        lines.push(
          `- #${ev.id} [${squadNameById.get(ev.squadId) ?? "Squad"}] ${ev.title} — ${ev.date} ${ev.startTime}${ev.venueName ? ` at ${ev.venueName}` : ""} (${ev.kind}, ${ev.status}${sheetNote})`,
        );
      }
    }

    return lines.join("\n");
  } catch {
    return null;
  }
}

/**
 * The composed system-prompt header: identity + services + venue voice.
 * Generators prepend this to their own format/structure rules.
 */
export function getBusinessContext(): string {
  const profile = getBusinessProfile();
  const venueType = getVenueType();

  const parts: string[] = [
    `You are a copywriter for ${getBusinessName()}.`,
    "",
    "Services offered:",
    formatServices(),
  ];

  if (venueType === "gaa_club") {
    const gaaSnapshot = formatGaaClubSnapshot();
    if (gaaSnapshot) {
      parts.push("", gaaSnapshot);
    }
  }

  if (profile.brief.trim()) {
    parts.push("", "About the business:", profile.brief.trim());
  }

  // The "marketing brain", when set, is the authoritative directive for tone and
  // subject matter — it overrides the generic venue voice so each account (gym,
  // clinic, …) generates on-brand, on-topic content. Falls back to the built-in
  // venue voice when no brain has been written.
  const brain = profile.marketingBrain.trim();
  if (brain) {
    parts.push(
      "",
      "Marketing brain — follow these instructions for tone, subject matter and content; they take priority over any default voice:",
      brain,
    );
  } else {
    parts.push("", VENUE_VOICE[venueType]);
  }

  if (profile.voiceNotes.trim()) {
    parts.push("", `Additional tone notes: ${profile.voiceNotes.trim()}`);
  }

  parts.push("", NATURAL_WRITING_RULES);

  // The operator's own plan for the year + the notes on the months coming up
  // (from the seasonal calendar). This is direction the AI cannot infer from a
  // date alone — what's being launched when, what to push, what to hold back.
  const plan = getPlanBriefing();
  if (plan) {
    parts.push(
      "",
      "The operator's marketing plan — follow this direction when it applies to what you're writing:",
      plan,
    );
  }

  return parts.join("\n");
}

const DOW = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** Opening hours as readable lines, from clinic settings (Mon to Sun). */
export function formatOpeningHours(): string {
  const { openingHours } = getSettings();
  const byDow = new Map(openingHours.map((h) => [h.dow, h]));
  const fmt = (d: number) => {
    const h = byDow.get(d);
    const open = h && !h.closed && h.open && h.close;
    return `- ${DOW[d]}: ${open ? `${h!.open} to ${h!.close}` : "closed"}`;
  };
  return [1, 2, 3, 4, 5, 6, 0].map(fmt).join("\n");
}

/**
 * Compact brand footer metadata for compiled social slide templates.
 */
export function getBrandFooterMeta(): BrandFooterMeta {
  const p = getBusinessProfile();
  // Trim full street addresses down to a clean footer-length location when possible.
  const rawLoc = (p.location ?? "").trim();
  let shortLocation = rawLoc;
  if (rawLoc.length > 36) {
    const parts = rawLoc
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    shortLocation =
      parts.length >= 2 ? `${parts[parts.length - 2]}, ${parts[parts.length - 1]}` : rawLoc.slice(0, 36);
  }
  return {
    businessName: p.businessName.trim() || "Studio",
    shortLocation: shortLocation || undefined,
    website: p.website?.trim() || undefined,
    phone: p.phone?.trim() || undefined,
  };
}

/**
 * Live situational grounding for social content generation:
 * - Today's exact Irish date and day of week (Europe/Dublin)
 * - Standard opening hours + upcoming one-off closures / holiday schedule notes
 * - Up to 5 recent real 5-star Google reviews (so review slides quote verbatim, never invented)
 */
export function getLiveSocialContext(): string {
  const now = new Date();
  const todayLabel = new Intl.DateTimeFormat("en-IE", {
    timeZone: "Europe/Dublin",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);

  const dublinIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const horizon = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000);
  const horizonIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(horizon);

  const parts: string[] = [
    `LIVE BUSINESS SNAPSHOT (use only when relevant to the post topic; never force irrelevant hours or reviews in):`,
    `Today's date: ${todayLabel} (${dublinIso}).`,
    "",
    "Standard opening hours:",
    formatOpeningHours(),
  ];

  // Upcoming one-off closures or special hours over the next 3 weeks
  try {
    const blocks = db
      .select()
      .from(blockOuts)
      .where(eq(blockOuts.type, "one_off"))
      .orderBy(asc(blockOuts.date), asc(blockOuts.startTime))
      .all()
      .filter((b) => {
        if (!b.date) return false;
        const end = b.endDate || b.date;
        return end >= dublinIso && b.date <= horizonIso;
      })
      .slice(0, 10);

    if (blocks.length > 0) {
      parts.push("", "Upcoming schedule overrides / closures (next 21 days):");
      for (const b of blocks) {
        const range = b.endDate && b.endDate !== b.date ? `${b.date} to ${b.endDate}` : b.date;
        const times =
          b.startTime === "00:00" && (b.endTime === "23:59" || b.endTime === "24:00")
            ? "all day"
            : `${b.startTime} to ${b.endTime}`;
        parts.push(`- ${range} (${times}): ${b.reason}`);
      }
    }
  } catch {
    // Non-critical: table may not exist in minimal test fixtures
  }

  // Real 5-star Google reviews
  try {
    const reviews = db
      .select({
        reviewer: googleReviews.reviewer,
        rating: googleReviews.rating,
        comment: googleReviews.comment,
      })
      .from(googleReviews)
      .where(eq(googleReviews.rating, 5))
      .orderBy(desc(googleReviews.reviewedAt))
      .all()
      .filter((r) => r.comment.trim().length >= 30 && r.comment.trim().length <= 320)
      .slice(0, 5);

    if (reviews.length > 0) {
      parts.push(
        "",
        "Real 5-star Google reviews (ONLY use these verbatim if you include a review-spotlight slide; never invent or embellish a review):",
      );
      for (const r of reviews) {
        const cleanComment = r.comment.replace(/\s+/g, " ").trim();
        parts.push(`- "${cleanComment}" — ${r.reviewer}`);
      }
    }
  } catch {
    // Non-critical
  }

  return parts.join("\n");
}

/**
 * Factual business grounding for the AI inbox (triage + FAQ auto-replies):
 * identity, services with prices, opening hours, policies, and key FAQs — all
 * from the editable Business Profile + DB. The triage engine treats this as the
 * ONLY source of truth; if a question can't be answered from it, confidence is
 * low and the reply is drafted, not auto-sent.
 */
export function getInboxBusinessFacts(): string {
  const p = getBusinessProfile();
  const parts: string[] = [
    `Business: ${getBusinessName()}.`,
    "",
    "Services:",
    formatServices(),
  ];
  const catalog = formatCatalog();
  if (catalog) parts.push("", catalog);
  parts.push("", "Opening hours:", formatOpeningHours());
  if (p.brief.trim()) parts.push("", "About the business:", p.brief.trim());
  if (p.policies.trim()) parts.push("", "Policies:", p.policies.trim());
  const faqs = (p.faqs ?? []).filter((f) => f.q.trim() && f.a.trim());
  if (faqs.length > 0) {
    parts.push("", "Key FAQs:");
    for (const f of faqs) parts.push(`Q: ${f.q.trim()}\nA: ${f.a.trim()}`);
  }
  return parts.join("\n");
}

/**
 * For anything written TO a customer (email replies, lead follow-ups): the
 * copywriter context plus every fact a customer might ask about -- offers,
 * packages, memberships, gift vouchers, opening hours, policies and FAQs --
 * read live, so a reply quotes today's price. Content generators keep using
 * getBusinessContext: marketing copy carries no prices by house rule.
 */
export function getCustomerReplyContext(): string {
  const p = getBusinessProfile();
  const parts = [getBusinessContext()];
  const catalog = formatCatalog();
  if (catalog) parts.push("", catalog);
  parts.push("", "Opening hours:", formatOpeningHours());
  if (p.policies.trim()) parts.push("", "Policies:", p.policies.trim());
  const faqs = (p.faqs ?? []).filter((f) => f.q.trim() && f.a.trim());
  if (faqs.length > 0) {
    parts.push("", "Key FAQs:");
    for (const f of faqs) parts.push(`Q: ${f.q.trim()}\nA: ${f.a.trim()}`);
  }
  return parts.join("\n");
}

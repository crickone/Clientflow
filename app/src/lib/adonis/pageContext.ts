import type { Vocab } from "@/lib/vocabulary";

export interface PageContextInfo {
  label: string;
  suggestions: string[];
}

export type ScreenEntityType =
  | "client"
  | "lead"
  | "appointment"
  | "campaign"
  | "ad_campaign";

export interface EntityRouteRef {
  entityType: ScreenEntityType;
  entityId: number;
}

export interface ResolvedScreenContext {
  entityType: ScreenEntityType;
  entityId: number;
  chipLabel: string;
  subtitle: string;
  suggestions: string[];
  /** Compact structured context injected into Adonis's system prompt strictly before SAFETY_RAILS. */
  promptContext: string;
}

const ENTITY_PATTERNS: ReadonlyArray<{ type: ScreenEntityType; re: RegExp }> = [
  { type: "client", re: /^\/clients\/(\d+)(?:\/|$)/ },
  { type: "lead", re: /^\/leads\/(\d+)(?:\/|$)/ },
  { type: "appointment", re: /^\/appointments\/(\d+)(?:\/|$)/ },
  { type: "campaign", re: /^\/campaigns\/(\d+)(?:\/|$)/ },
  { type: "ad_campaign", re: /^\/marketing\/ads\/(\d+)(?:\/|$)/ },
];

/**
 * Pure parser: extracts the active record type and numeric ID when the staff
 * member is viewing a specific entity detail screen. Returns null on list or
 * top-level pages.
 */
export function parseEntityRoute(pathname: string | null | undefined): EntityRouteRef | null {
  if (!pathname) return null;
  const clean = pathname.split("?")[0]?.split("#")[0]?.trim().toLowerCase() ?? "";
  for (const { type, re } of ENTITY_PATTERNS) {
    const m = clean.match(re);
    if (m) {
      const id = Number(m[1]);
      if (Number.isInteger(id) && id > 0) return { entityType: type, entityId: id };
    }
  }
  return null;
}

/** Bounded prompt block formatter for screen context (pure, testable). */
export function formatScreenContextSection(screenContext: string | null | undefined): string {
  const clean = (screenContext ?? "").trim().slice(0, 1800);
  if (!clean) return "";
  return (
    "\n\n=== CURRENT SCREEN CONTEXT ===\n" +
    "The operator currently has this exact record open on their screen. Resolve pronouns like 'her', 'him', 'this client', 'this booking', or 'this campaign' to this record without asking them to repeat the name or ID:\n" +
    clean
  );
}

/**
 * Maps the active staff route + venue vocabulary to a concise Copilot Drawer
 * context label and three tailored one-click starter actions. Pure, so the
 * mapping stays testable without React or Next.js routing.
 */
export function resolvePageContext(
  pathname: string | null | undefined,
  vocab: Vocab,
): PageContextInfo {
  const path = (pathname ?? "").toLowerCase();
  const people = vocab.members.toLowerCase();

  if (path.startsWith("/timetable") || path.startsWith("/attendance")) {
    return {
      label: "Timetable",
      suggestions: [
        "Which upcoming classes are under-filled this week?",
        "Show recent no-shows and draft warm win-back messages",
        `Suggest ${people} to invite into tomorrow's open class spots`,
      ],
    };
  }

  if (path.startsWith("/appointments") || path.startsWith("/calendar")) {
    return {
      label: "Schedule",
      suggestions: [
        `Find open slots tomorrow and suggest warm ${people} with unused credits`,
        "Show recent no-shows and draft quick rebooking messages",
        "Summarize today's bookings and expected revenue",
      ],
    };
  }

  if (path.startsWith("/communication")) {
    return {
      label: "Inbox",
      suggestions: [
        "Draft replies for the leads waiting longest right now",
        "Review AI drafts waiting for approval and summarize what's ready",
        "Surface any urgent or unanswered conversations today",
      ],
    };
  }

  if (path.startsWith("/leads")) {
    return {
      label: "Leads",
      suggestions: [
        "Prioritise today's hottest leads and draft their first replies",
        "Which leads went quiet in the last 7 days and need a nudge?",
        "Summarize lead-to-booking conversion this week by source",
      ],
    };
  }

  if (path.startsWith("/marketing/ads")) {
    return {
      label: "Meta Ads",
      suggestions: [
        "How are my Meta ads performing this week across all ad sets?",
        "Which ad sets are overspending or losing pace vs target CPA?",
        "Draft fresh ad copy for our strongest current offer",
      ],
    };
  }

  if (path.startsWith("/content-studio")) {
    return {
      label: "Content Studio",
      suggestions: [
        "Plan next week's posts (3 carousels + 2 singles) in our brand voice",
        "Which rendered posts are ready to schedule or export?",
        "Check our top-performing social posts from the last 30 days",
      ],
    };
  }

  if (
    path.startsWith("/marketing") ||
    path.startsWith("/campaigns") ||
    path.startsWith("/cms") ||
    path.startsWith("/automations")
  ) {
    return {
      label: "Growth",
      suggestions: [
        "Plan a new end-to-end seasonal campaign kit",
        "How is our latest campaign performing on leads, cash, and ROAS?",
        "Show what emails, posts, and blogs are scheduled this week",
      ],
    };
  }

  if (
    path.startsWith("/clients") ||
    path.startsWith("/contacts") ||
    path.startsWith("/nutrition") ||
    path.startsWith("/workout") ||
    path.startsWith("/forms")
  ) {
    return {
      label: vocab.members,
      suggestions: [
        `Which ${people} haven't booked or visited in the last 30 days?`,
        `List ${people} with unused package credits expiring soon`,
        `Draft warm check-ins for our most quiet ${people}`,
      ],
    };
  }

  if (
    path.startsWith("/memberships") ||
    path.startsWith("/session-packages") ||
    path.startsWith("/packages") ||
    path.startsWith("/vouchers") ||
    path.startsWith("/reports")
  ) {
    return {
      label: "Commerce",
      suggestions: [
        "Summarize cash collected, online offers, and vouchers this week",
        `Which ${people} are nearing the end of their prepaid bundles?`,
        "Show Google Business Profile and social metrics vs last period",
      ],
    };
  }

  return {
    label: "Overview",
    suggestions: [
      "Give me today's operational brief: leads, bookings, and gaps",
      "Reply to today's hottest waiting leads",
      "How are our ads and bookings pacing this week?",
    ],
  };
}

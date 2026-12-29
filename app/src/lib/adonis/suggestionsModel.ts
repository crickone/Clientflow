/**
 * Pure business-tailored prompt library for the /adonis opening screen.
 * Builds 4 quick pills + a categorised "More ideas" menu adapted to the
 * tenant's scheduling mode (1-to-1 appointments vs group classes), real
 * services/classes, video library folders, location, and connected tools.
 */

import { hasTimetable, type SchedulingMode } from "@/lib/scheduling/mode";

export type AdonisSuggestionItem = {
  label: string;
  prompt: string;
};

export type AdonisSuggestionGroup = {
  id: string;
  label: string;
  items: AdonisSuggestionItem[];
};

export type AdonisSuggestions = {
  quick: string[];
  groups: AdonisSuggestionGroup[];
};

export interface SuggestionContext {
  businessName: string;
  city?: string | null;
  venueType?: string | null;
  schedulingMode: SchedulingMode;
  /** Active therapy/treatment names (appointments), distinct class names (timetable), or both (hybrid). */
  services: string[];
  /** Real Media Library folders that contain video footage (excluding export folders). */
  videoFolders: string[];
  hasMetaAds?: boolean;
  hasGoogleBusiness?: boolean;
  hasPackages?: boolean;
}

const SKIP_VIDEO_FOLDERS = new Set([
  "b-roll",
  "broll",
  "sandbox exports",
  "adonis exports",
  "exports",
  "unfiled",
]);

function cleanUnique(items: string[], max = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export function buildAdonisSuggestions(ctx: SuggestionContext): AdonisSuggestions {
  const biz = ctx.businessName.trim() || "my business";
  const city = ctx.city?.trim() || "";
  if (ctx.venueType === "gaa_club") {
    return {
      quick: [
        "Who is available for our next match?",
        "Build a 4-week pre-season conditioning program",
        "Draft our 1–15 starting team sheet",
        "Schedule next week's pitch training",
      ],
      groups: [
        {
          id: "gaa-matchday",
          label: "Squads, fixtures & team sheets",
          items: [
            {
              label: "Check match availability & injuries",
              prompt: "Check our upcoming matches and show who is In, Doubtful, Out, or injured across our squads.",
            },
            {
              label: "Draft a 1–15 starting team sheet",
              prompt: "Review available players for our next match and draft a 1–15 starting lineup plus subs bench.",
            },
            {
              label: "Schedule pitch training sessions",
              prompt: "Schedule Tuesday and Thursday pitch training sessions for our Senior squad next week.",
            },
            {
              label: "Record a match result",
              prompt: "Record the final GAA Goals-Points scoreline for our most recent match.",
            },
          ],
        },
        {
          id: "gaa-conditioning",
          label: "Strength, cardio & circuits",
          items: [
            {
              label: "Build a pre-season conditioning block",
              prompt: "Build a 6-week GAA pre-season program mixing gym strength, pitch shuttles/MAS cardio, and finisher circuits, then prepare to assign it to our Senior squad.",
            },
            {
              label: "Assign a program to forwards or backs",
              prompt: "List our squads and workout programs so I can assign a conditioning block to a specific unit.",
            },
            {
              label: "Create a matchday nutrition plan",
              prompt: "Create a GAA matchday and training-day nutrition plan focused on carb loading and recovery.",
            },
          ],
        },
        {
          id: "gaa-club",
          label: "Players & club memberships",
          items: [
            {
              label: "Summarise club squad numbers",
              prompt: "Give me a summary of all our squads, player counts, and current injury flags.",
            },
            {
              label: "Message players about training",
              prompt: "Check unread messages in the inbox and draft quick replies for any players who messaged.",
            },
          ],
        },
      ],
    };
  }
  const isGym = hasTimetable(ctx.schedulingMode) || ctx.venueType === "gym";
  const services = cleanUnique(ctx.services, 5);
  const videoTopics = cleanUnique(
    ctx.videoFolders.filter((f) => !SKIP_VIDEO_FOLDERS.has(f.trim().toLowerCase())),
    3,
  );
  const primaryService = services[0] ?? null;
  const secondService = services[1] ?? null;
  const primaryVideoTopic = videoTopics[0] ?? primaryService;

  // ── 4 quick pills visible immediately under the composer ─────────────────
  const quick: string[] = [];
  if (primaryVideoTopic) {
    quick.push(`Make a video for ${primaryVideoTopic}`);
  } else {
    quick.push("Plan next week's posts");
  }
  quick.push("Reply to today's leads");
  if (ctx.hasMetaAds) {
    quick.push("How are my ads doing this week?");
  } else {
    quick.push("Plan next week's posts");
  }
  quick.push(isGym ? "Which classes have open spots tomorrow?" : "Who hasn't booked in 30 days?");

  // Dedupe quick pills while preserving order
  const uniqueQuick = cleanUnique(quick, 4);
  if (uniqueQuick.length < 4) {
    for (const fallback of [
      "Plan next week's posts",
      "Check unanswered Google reviews",
      "Show this month's revenue vs last month",
    ]) {
      if (uniqueQuick.length >= 4) break;
      if (!uniqueQuick.includes(fallback)) uniqueQuick.push(fallback);
    }
  }

  // ── Categorised groups for the "More ideas" dropdown ─────────────────────
  const contentItems: AdonisSuggestionItem[] = [];
  if (videoTopics.length > 0) {
    for (const topic of videoTopics.slice(0, 2)) {
      contentItems.push({
        label: `Make a 30s video for ${topic}`,
        prompt: `Make a 30-second vertical video reel for ${topic} using our footage.`,
      });
    }
  } else if (primaryService) {
    contentItems.push({
      label: `Make a 30s video for ${primaryService}`,
      prompt: `Make a 30-second vertical video reel for ${primaryService}.`,
    });
  } else {
    contentItems.push({
      label: "Make a short promo video reel",
      prompt: `Make a 30-second vertical promo video reel for ${biz}.`,
    });
  }

  contentItems.push({
    label: "Plan next week's social posts",
    prompt: primaryService
      ? `Plan a week of social posts for ${biz} (3 carousels and 2 single images), including one around ${primaryService}.`
      : `Plan a week of social posts for ${biz} (3 carousels and 2 single images).`,
  });
  contentItems.push({
    label: secondService
      ? `Write a carousel educating clients on ${secondService}`
      : primaryService
        ? `Write a carousel educating clients on ${primaryService}`
        : "Write an educational Instagram carousel",
    prompt: secondService
      ? `Create an educational carousel post explaining how ${secondService} works and who it suits.`
      : primaryService
        ? `Create an educational carousel post explaining how ${primaryService} works and who it suits.`
        : `Create an educational carousel post for ${biz} in our brand voice.`,
  });
  contentItems.push({
    label: primaryService ? `Write an SEO blog post on ${primaryService}` : "Write a local SEO blog post",
    prompt: primaryService
      ? `Draft a helpful local SEO blog post about ${primaryService}${city ? ` in ${city}` : ""} ready to publish on our website.`
      : `Draft a helpful local SEO blog post for ${biz}${city ? ` in ${city}` : ""} ready to publish on our website.`,
  });
  contentItems.push({
    label: "Show what's scheduled to post this week",
    prompt: "Show everything currently scheduled to post or email this week.",
  });

  const opsItems: AdonisSuggestionItem[] = isGym
    ? [
        {
          label: "Which classes have empty spots tomorrow?",
          prompt: "Check tomorrow's class timetable and show which sessions have open spots we can fill.",
        },
        {
          label: "Members who haven't trained in 14 days",
          prompt: "Find active members who haven't checked into a class in 14+ days and draft warm check-in messages.",
        },
        {
          label: "Follow up this week's class no-shows",
          prompt: "Find recent class no-shows and draft friendly check-in messages to get them rebooked.",
        },
        {
          label: "Check new members from this month",
          prompt: "List members who joined this month and draft a friendly onboarding check-in for anyone who hasn't booked yet.",
        },
        {
          label: "Review active memberships & renewals",
          prompt: "Give me a breakdown of active memberships, upcoming renewals, and any paused or failed payments.",
        },
      ]
    : [
        {
          label: "Today's bookings & open slots tomorrow",
          prompt: "Show today's appointment schedule and any open slots tomorrow we can fill.",
        },
        {
          label: "Who hasn't booked in 30 days?",
          prompt: "Find regular clients who haven't booked in 30+ days and draft warm rebooking messages.",
        },
        ...(ctx.hasPackages !== false
          ? [
              {
                label: "Clients with 1–2 package sessions left",
                prompt: "Find clients with 1 or 2 sessions left on their package and draft friendly renewal nudges.",
              },
            ]
          : []),
        {
          label: "Follow up this week's no-shows",
          prompt: "Check recent no-shows and cancelled appointments, and draft warm rebooking messages.",
        },
        {
          label: "Update treatment prices or slot times in bulk",
          prompt: "List our active treatments with their current prices and durations so I can update them in bulk.",
        },
      ];

  const leadsItems: AdonisSuggestionItem[] = [
    {
      label: "Draft replies to today's waiting leads",
      prompt: "Review the leads waiting longest for a reply and draft prioritised responses for each.",
    },
    {
      label: "Follow up leads that went quiet this week",
      prompt: "Find enquiries from the last 14 days that never booked and draft a short, natural follow-up.",
    },
    ...(ctx.hasGoogleBusiness !== false
      ? [
          {
            label: "Check unanswered Google reviews",
            prompt: "List any unanswered Google reviews and draft warm, personal replies for each.",
          },
          {
            label: "Run a Google Review recovery sprint",
            prompt: `Plan a 4-week Google Review sprint for our top loyal clients at ${biz}: draft a short, personal WhatsApp and email message asking for an honest Google review so we build owned Google Maps authority.`,
          },
        ]
      : []),
    {
      label: city
        ? `Find corporate wellness leads in ${city}`
        : "Find local corporate wellness leads",
      prompt: city
        ? `Suggest local businesses and employers around ${city} we could approach for a corporate wellness offer for ${biz}.`
        : `Suggest local businesses and employers we could approach for a corporate wellness offer for ${biz}.`,
    },
  ];

  const marketingItems: AdonisSuggestionItem[] = [
    {
      label: "Build a gift voucher campaign",
      prompt: `Build a gift voucher campaign for ${biz} with a landing page, 3 emails, social posts, and ads.`,
    },
    {
      label: primaryService
        ? `Build a promo campaign for ${primaryService}`
        : "Build a seasonal promo campaign",
      prompt: primaryService
        ? `Plan a full campaign to promote ${primaryService} at ${biz} (landing page, emails, social posts, and ad angles).`
        : `Plan a seasonal promo campaign for ${biz} (landing page, emails, social posts, and ad angles).`,
    },
    ...(ctx.hasMetaAds !== false
      ? [
          {
            label: "How are my Meta ads doing this week?",
            prompt: "Show how all my Facebook and Instagram ads are performing this week vs last week (spend, leads, cost per lead).",
          },
          {
            label: "Spot underperforming ads to pause",
            prompt: "Audit my active Meta ads and highlight any ad sets with high cost per lead or weak results.",
          },
        ]
      : []),
    {
      label: "Draft a broadcast email to clients",
      prompt: `Draft a short, high-converting broadcast email to our client list for ${biz}.`,
    },
  ];

  const numbersItems: AdonisSuggestionItem[] = [
    {
      label: "This month's revenue & cash vs last month",
      prompt: "Compare this month's revenue, cash taken, and bookings against last month.",
    },
    {
      label: isGym ? "Most popular classes this month" : "Top-earning treatments this month",
      prompt: isGym
        ? "Break down class attendance and fill rates by class type over the last 30 days."
        : "Break down bookings and revenue by treatment over the last 30 days.",
    },
    {
      label: "Google Search, Maps & website traffic",
      prompt: "Show our Google Business Profile views, calls, website clicks, and top search terms vs the previous period.",
    },
    {
      label: "Best-performing social posts recently",
      prompt: "Show our social media reach, engagement, and top-performing posts from the last 30 days.",
    },
  ];

  const groups: AdonisSuggestionGroup[] = [
    { id: "content", label: "Content & video", items: contentItems },
    { id: "ops", label: isGym ? "Members & classes" : "Clients & bookings", items: opsItems },
    { id: "leads", label: "Leads & inbox", items: leadsItems },
    { id: "marketing", label: "Campaigns & ads", items: marketingItems },
    { id: "numbers", label: "Numbers & reports", items: numbersItems },
  ];

  return { quick: uniqueQuick, groups };
}

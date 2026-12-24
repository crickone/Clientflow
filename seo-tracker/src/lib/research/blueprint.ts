import type { ResearchIntent } from "./classifier";

export interface PageBlueprint {
  slug: string;
  seoTitle: string;
  seoTitleLength: number;
  metaDescription: string;
  metaDescriptionLength: number;
  h1: string;
  h2Sections: string[];
  primaryKeyword: string;
  secondaryKeywords: string[];
  faqs: string[];
  schemaType: string;
  wordCountTarget: string;
  internalLinkNotes: string;
  checklist: string[];
}

function titleCase(str: string): string {
  const minor = new Set(["in", "of", "at", "on", "for", "and", "or", "to", "a", "an", "the", "near"]);
  return str
    .trim()
    .split(/\s+/)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function toSlug(str: string): string {
  const clean = str
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `/${clean || "service-page"}`;
}

function shortenBrand(brand: string | null | undefined): string {
  if (!brand) return "";
  const cleaned = brand
    .replace(/\b(ltd|limited|inc|llc|ireland|clonmel|cork|dublin)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 18) return cleaned;
  const words = cleaned.split(" ");
  let out = "";
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > 18) break;
    out = next;
  }
  return out || cleaned.slice(0, 18).trim();
}

function detectSchemaType(keyword: string): string {
  const lower = keyword.toLowerCase();
  if (/\b(cafe|coffee|espresso|brunch|tea)\b/.test(lower)) return "CafeOrCoffeeShop";
  if (/\b(restaurant|dining|dinner|bistro|lunch|deli|delicatessen|catering|bakery)\b/.test(lower)) {
    return "Restaurant";
  }
  if (/\b(gym|fitness|personal trainer|hyrox|pilates|yoga|strength)\b/.test(lower)) {
    return "ExerciseGym";
  }
  if (/\b(clinic|physio|therapy|hbot|infrared|pemf|massage|dental|dentist|medical)\b/.test(lower)) {
    return "MedicalBusiness / HealthAndBeautyBusiness";
  }
  return "LocalBusiness";
}

function ensureTownInPhrase(phrase: string, town: string): string {
  if (!town) return phrase;
  if (phrase.toLowerCase().includes(town.toLowerCase())) return phrase;
  return `${phrase} ${town}`;
}

/**
 * Produces a 50-60 character SEO <title> containing the primary service,
 * town name, and shortened brand name (when linked).
 */
export function buildSeoTitle(
  primaryKeyword: string,
  town: string,
  businessName?: string | null,
): string {
  const basePhrase = titleCase(ensureTownInPhrase(primaryKeyword, town));
  const brand = shortenBrand(businessName);

  const candidates: string[] = [];
  if (brand) {
    candidates.push(`${basePhrase} | ${brand}`);
    candidates.push(`Best ${basePhrase} | ${brand}`);
    candidates.push(`${basePhrase} — Local Guide | ${brand}`);
  }
  candidates.push(`${basePhrase} — Local Info, Hours & Booking`);
  candidates.push(`Best ${basePhrase} — Menus, Reviews & Info`);
  candidates.push(`${basePhrase} | Local Specialist & Info`);

  for (const c of candidates) {
    if (c.length >= 50 && c.length <= 60) return c;
  }

  let best = brand ? `${basePhrase} | ${brand}` : basePhrase;
  if (best.length < 50) {
    const suffix = brand
      ? ` — Book or Visit in ${town}`
      : ` — Local Guide, Hours & Info`;
    best = `${best}${suffix}`;
  }
  if (best.length > 60) {
    best = best.slice(0, 60).replace(/\s+\S*$/, "").replace(/[|—-]+$/, "").trim();
  }
  return best;
}

/**
 * Produces a 140-160 character meta description naming the service and town
 * and closing with a clear local action.
 */
export function buildMetaDescription(
  primaryKeyword: string,
  town: string,
  businessName?: string | null,
  intent: ResearchIntent = "local_commercial",
): string {
  const service = titleCase(ensureTownInPhrase(primaryKeyword, town));
  const who = businessName?.trim() ? businessName.trim() : `our local team in ${town}`;
  const cta =
    intent === "informational"
      ? `Read our local guide and contact ${who} for personalised advice.`
      : `View details, opening hours, and book or visit ${who} today.`;

  const base = `Looking for ${service}? Discover freshly prepared options, honest local expertise, and convenient service in ${town}. ${cta}`;
  if (base.length >= 140 && base.length <= 160) return base;

  if (base.length > 160) {
    const shorter = `Looking for ${service}? Visit ${who} for trusted local service, clear details, and opening hours in ${town}. Book online or call today.`;
    if (shorter.length <= 160 && shorter.length >= 140) return shorter;
    if (shorter.length > 160) {
      return `${shorter.slice(0, 157).replace(/\s+\S*$/, "")}...`;
    }
    return shorter;
  }

  return base;
}

export function buildPageBlueprint(input: {
  primaryKeyword: string;
  secondaryKeywords: string[];
  location: string;
  businessName?: string | null;
  businessDomain?: string | null;
  intent: ResearchIntent;
  paaQuestions?: string[];
  weakSignals?: string[];
}): PageBlueprint {
  const town = input.location.split(",")[0]?.trim() || "Ireland";
  const primaryDisplay = titleCase(ensureTownInPhrase(input.primaryKeyword, town));
  const seoTitle = buildSeoTitle(input.primaryKeyword, town, input.businessName);
  const metaDescription = buildMetaDescription(
    input.primaryKeyword,
    town,
    input.businessName,
    input.intent,
  );
  const schemaType = detectSchemaType(input.primaryKeyword);

  const h2Sections =
    input.intent === "informational"
      ? [
          `What to Know About ${primaryDisplay}`,
          `Key Options and Pricing in ${town}`,
          `How to Choose the Right Local Option`,
          `Frequently Asked Questions`,
          `Visit or Contact Us in ${town}`,
        ]
      : [
          `Why Locals Choose Us for ${primaryDisplay}`,
          `What We Offer (Highlights, Menu & Options)`,
          `Opening Hours, Location & Parking in ${town}`,
          `Customer Reviews from ${town}`,
          `Frequently Asked Questions`,
        ];

  const defaultFaqs = [
    `Where can I find ${input.primaryKeyword.toLowerCase()} in ${town}?`,
    `What are the opening hours for ${primaryDisplay}?`,
    `Do I need to book ahead for ${primaryDisplay}?`,
  ];

  const faqs = Array.from(
    new Set([...(input.paaQuestions ?? []), ...defaultFaqs]),
  ).slice(0, 5);

  const secondary = input.secondaryKeywords
    .filter((k) => k.toLowerCase() !== input.primaryKeyword.toLowerCase())
    .slice(0, 10);

  return {
    slug: toSlug(ensureTownInPhrase(input.primaryKeyword, town)),
    seoTitle,
    seoTitleLength: seoTitle.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    h1: primaryDisplay,
    h2Sections,
    primaryKeyword: input.primaryKeyword,
    secondaryKeywords: secondary,
    faqs,
    schemaType,
    wordCountTarget: input.intent === "informational" ? "900 - 1,400 words" : "600 - 950 words",
    internalLinkNotes:
      "Link from the homepage navigation/services section, cross-link to 2 related local service pages, and link to your Contact / Booking page with clear anchor text.",
    checklist: [
      `Use exact H1 ("${primaryDisplay}") once at the top of the page`,
      `Include ${town} and your street address / Eircode visibly on the page`,
      `Embed Google Maps location and add ${schemaType} JSON-LD structured data`,
      `Add original local photography with descriptive alt text`,
      `Link your Google Business Profile website/service URL to this page where relevant`,
    ],
  };
}

export function renderBlueprintMarkdown(
  clusterTitle: string,
  blueprint: PageBlueprint,
  meta?: {
    demandScore?: number;
    difficultyScore?: number;
    opportunityScore?: number;
    monthlyVolume?: number | null;
    weakSignals?: string[];
  },
): string {
  const lines: string[] = [
    `# SEO Page Blueprint: ${clusterTitle}`,
    "",
    `- **Target URL Slug:** \`${blueprint.slug}\``,
    `- **Primary Keyword:** ${blueprint.primaryKeyword}`,
    `- **Word Count Target:** ${blueprint.wordCountTarget}`,
    `- **Schema Markup:** ${blueprint.schemaType}`,
  ];

  if (meta) {
    if (typeof meta.monthlyVolume === "number") {
      lines.push(`- **Est. Monthly Volume:** ${meta.monthlyVolume.toLocaleString()}/mo`);
    } else if (typeof meta.demandScore === "number") {
      lines.push(`- **Google Demand Signal:** ${meta.demandScore}/100`);
    }
    if (typeof meta.opportunityScore === "number") {
      lines.push(
        `- **Opportunity / Difficulty:** ${meta.opportunityScore}/100 opportunity (${meta.difficultyScore ?? "--"}/100 difficulty)`,
      );
    }
  }

  lines.push(
    "",
    "## Meta Tags",
    `- **Title (${blueprint.seoTitleLength} chars):** ${blueprint.seoTitle}`,
    `- **Meta Description (${blueprint.metaDescriptionLength} chars):** ${blueprint.metaDescription}`,
    `- **H1:** ${blueprint.h1}`,
    "",
    "## Recommended Page Outline (H2 Sections)",
    ...blueprint.h2Sections.map((h2, idx) => `${idx + 1}. ${h2}`),
  );

  if (blueprint.secondaryKeywords.length > 0) {
    lines.push(
      "",
      "## Secondary Keywords to Weave In Naturally",
      ...blueprint.secondaryKeywords.map((kw) => `- ${kw}`),
    );
  }

  if (blueprint.faqs.length > 0) {
    lines.push(
      "",
      "## FAQ Questions to Answer",
      ...blueprint.faqs.map((q) => `- ${q}`),
    );
  }

  if (meta?.weakSignals && meta.weakSignals.length > 0) {
    lines.push(
      "",
      "## Why This Page Can Win (Weak SERP Signals)",
      ...meta.weakSignals.map((s) => `- ${s}`),
    );
  }

  lines.push(
    "",
    "## Internal Linking & On-Page Checklist",
    `- ${blueprint.internalLinkNotes}`,
    ...blueprint.checklist.map((item) => `- [ ] ${item}`),
    "",
  );

  return lines.join("\n");
}

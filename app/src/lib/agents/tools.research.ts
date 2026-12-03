import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { AiCapError } from "@/lib/ai/usage";
import {
  getSelfCompetitor,
  hydrateCompetitors,
  latestMetric,
  listCompetitors,
  listEvents,
  type HydratedCompetitor,
} from "@/lib/research/store";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";

/**
 * Live web research and local studio competitor intelligence tools for Adonis.
 *
 * Both tools are strictly READ-only (no `write` property -> never in WRITE_TOOLS).
 * All external web content and competitor text (names, Google reviews, Meta ads)
 * are fenced inside `<untrusted_external_content>` via `fenceUntrusted(...)`.
 */

export type WebSearchSource = { title: string; url: string };

export type WebSearchOutput =
  | { ok: true; answer: string; sources: WebSearchSource[] }
  | { ok: false; error: string };

export type WebSearchRunner = (args: {
  tenantId: number;
  query: string;
  country: string;
  focus?: string;
}) => Promise<WebSearchOutput>;

const MAX_QUERY_CHARS = 400;
const MAX_SOURCES = 8;

const WEB_RESEARCH_SYSTEM =
  "You are a concise market research assistant for a gym or wellness clinic owner. " +
  "Use web_search to verify current facts, local pricing, local events, competitor offerings, or industry benchmarks. " +
  "Report only facts confirmed in the search results — never invent numbers, dates, or quotes. " +
  "Keep the answer crisp, structured in plain text or short bullets, with real prices, dates, and concrete takeaways.";

function normalizeCountryCode(raw: unknown): string {
  if (typeof raw !== "string") return "IE";
  const clean = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : "IE";
}

function extractSourcesFromMessage(message: Anthropic.Message): WebSearchSource[] {
  const seen = new Set<string>();
  const sources: WebSearchSource[] = [];
  const add = (url: unknown, title: unknown) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
    if (seen.has(url) || sources.length >= MAX_SOURCES) return;
    seen.add(url);
    const cleanTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 140) : url;
    sources.push({ title: cleanTitle, url });
  };

  for (const block of message.content) {
    if (block.type === "text" && Array.isArray(block.citations)) {
      for (const c of block.citations) {
        if (c && c.type === "web_search_result_location") {
          add(c.url, c.title);
        }
      }
    }
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const item of block.content) {
        if (item && item.type === "web_search_result") {
          add(item.url, item.title);
        }
      }
    }
  }
  return sources;
}

export async function runAnthropicWebSearch(args: {
  tenantId: number;
  query: string;
  country: string;
  focus?: string;
}): Promise<WebSearchOutput> {
  const prompt = args.focus
    ? `Question: ${args.query}\nFocus especially on: ${args.focus}`
    : `Question: ${args.query}`;

  try {
    const message = await meteredCreate(
      { tenantId: args.tenantId, agentKey: "research" },
      () => ({
        model: MODELS.haiku,
        max_tokens: 2048,
        system: WEB_RESEARCH_SYSTEM,
        tools: [
          {
            type: "web_search_20250305",
            name: "web_search",
            max_uses: 3,
            user_location: { type: "approximate", country: args.country },
          },
        ],
        messages: [{ role: "user", content: prompt }],
      }),
    );

    const answer = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    if (!answer) {
      return { ok: false, error: "Web search returned no summary for that query. Try a narrower question." };
    }

    return { ok: true, answer, sources: extractSourcesFromMessage(message) };
  } catch (err) {
    if (err instanceof AiCapError) {
      return { ok: false, error: "Your monthly AI allowance is reached, so live web research is paused right now." };
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/ANTHROPIC_API_KEY/.test(msg)) {
      return { ok: false, error: "Live web research requires the AI service to be configured first." };
    }
    console.error("[tools.research] research_web failed:", err);
    return { ok: false, error: "Live web search is temporarily unavailable. Try again shortly." };
  }
}

export async function researchWebTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
  deps: { runSearch?: WebSearchRunner } = {},
): Promise<ToolResult> {
  const query = typeof input.query === "string" ? input.query.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_CHARS) : "";
  if (!query) {
    return { text: "Pass a clear search question in `query` (for example, local pricing, competitor websites, or local event dates)." };
  }
  const country = normalizeCountryCode(input.country);
  const focus = typeof input.focus === "string" && input.focus.trim() ? input.focus.trim().slice(0, 200) : undefined;

  const runner = deps.runSearch ?? runAnthropicWebSearch;
  const res = await runner({ tenantId: ctx.tenantId, query, country, focus });
  if (!res.ok) return { text: res.error };

  const bodyParts = [res.answer];
  if (res.sources.length > 0) {
    bodyParts.push(
      "Sources:\n" + res.sources.map((s) => `- ${s.title} (${s.url})`).join("\n"),
    );
  }

  return {
    text: `Web research for "${query}" (${country}):\n${fenceUntrusted(bodyParts.join("\n\n"))}`,
  };
}

// ---------------------------------------------------------------- list_competitor_intelligence

function formatStars(ratingMilli: number | null): string {
  if (ratingMilli == null || !Number.isFinite(ratingMilli)) return "no rating";
  return `${(ratingMilli / 1000).toFixed(1)}/5`;
}

function parseThemes(themesJson: string | null): string[] {
  if (!themesJson) return [];
  try {
    const parsed = JSON.parse(themesJson) as { themes?: unknown };
    if (Array.isArray(parsed.themes)) {
      return parsed.themes.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 3);
    }
  } catch {
    // ignore malformed cache
  }
  return [];
}

function parseAdAngle(adAngleJson: string | null): string | null {
  if (!adAngleJson) return null;
  try {
    const parsed = JSON.parse(adAngleJson) as { angle?: unknown };
    if (typeof parsed.angle === "string" && parsed.angle.trim()) return parsed.angle.trim();
  } catch {
    // ignore malformed cache
  }
  return null;
}

function formatCompetitorBlock(h: HydratedCompetitor, detailed: boolean): string {
  const c = h.competitor;
  const rating = formatStars(h.metric?.ratingMilli ?? null);
  const reviewsLabel =
    h.metric?.reviewCount != null ? `${h.metric.reviewCount} reviews` : "review count unknown";
  const dist = Number.isFinite(c.distanceKm) ? `${c.distanceKm.toFixed(1)} km away` : "";
  const activeAds = h.ads.filter((a) => a.active);

  const lines: string[] = [
    `- ${c.name} (${[dist, rating, reviewsLabel].filter(Boolean).join(" | ")})`,
  ];
  if (c.address) lines.push(`  Address: ${c.address}`);
  lines.push(`  Meta ads: ${activeAds.length} active (${h.ads.length} tracked total)`);

  const angle = parseAdAngle(c.adAngleJson);
  if (angle) lines.push(`  Ad angle: ${angle}`);

  const themes = parseThemes(c.themesJson);
  if (themes.length > 0) {
    lines.push(`  Review themes: ${themes.join(" ; ")}`);
  }

  if (detailed) {
    if (activeAds.length > 0) {
      lines.push("  Active Meta ad samples:");
      for (const ad of activeAds.slice(0, 3)) {
        const snippet = [ad.linkTitle, ad.bodies[0]].filter(Boolean).join(" — ").replace(/\s+/g, " ").trim().slice(0, 220);
        if (snippet) lines.push(`    * ${snippet}`);
      }
    }
    if (h.reviews.length > 0) {
      lines.push("  Sample Google reviews:");
      for (const rev of h.reviews.slice(0, 3)) {
        const txt = rev.text.replace(/\s+/g, " ").trim().slice(0, 200);
        lines.push(`    * (${formatStars(rev.ratingMilli)}) ${txt || "(no text)"}`);
      }
    }
  }

  return lines.join("\n");
}

export async function listCompetitorIntelligenceTool(
  _ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const filterName =
    typeof input.competitorName === "string" && input.competitorName.trim()
      ? input.competitorName.trim()
      : undefined;
  const includeEvents = input.includeEvents !== false;

  const self = getSelfCompetitor();
  const selfMetric = self ? latestMetric(self.id) : null;
  const tracked = hydrateCompetitors(listCompetitors({ trackedOnly: true, excludeSelf: true }));

  if (tracked.length === 0) {
    return {
      text:
        "No tracked local competitors are saved yet in Market Research (/marketing/research). " +
        "You can use research_web right now to check local competitors online, or run a competitor scan from Marketing > Research.",
    };
  }

  let shown = tracked;
  if (filterName) {
    const q = filterName.toLowerCase();
    shown = tracked.filter((h) => h.competitor.name.toLowerCase().includes(q));
    if (shown.length === 0) {
      const names = tracked.map((h) => h.competitor.name).join(", ");
      return {
        text: `No tracked competitor matches "${filterName}". Tracked competitors: ${fenceUntrusted(names)}`,
      };
    }
  }

  const sections: string[] = [];

  if (self) {
    const selfRating = formatStars(selfMetric?.ratingMilli ?? null);
    const selfCount =
      selfMetric?.reviewCount != null ? `${selfMetric.reviewCount} reviews` : "review count unknown";
    sections.push(`Your studio benchmark: ${self.name} (${selfRating} | ${selfCount})`);
  }

  const detailed = Boolean(filterName) || shown.length <= 3;
  sections.push(
    `Tracked local competitors (${shown.length}${filterName ? ` matching "${filterName}"` : ""}):\n` +
      shown.slice(0, 15).map((h) => formatCompetitorBlock(h, detailed)).join("\n\n"),
  );

  if (includeEvents) {
    const events = listEvents({ limit: 10 });
    if (events.length > 0) {
      const evLines = events.map((e) => `- [${e.occurredAt.slice(0, 10)}] (${e.type}) ${e.summary}`);
      sections.push(`Recent competitor changes:\n${evLines.join("\n")}`);
    }
  }

  return {
    text: `Competitor intelligence from Market Research:\n${fenceUntrusted(sections.join("\n\n"))}`,
  };
}

export const RESEARCH_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "research_web",
    description:
      "Search the live web for current external information that is not inside this studio's database — local competitor websites and pricing, local events or races, seasonal wellness trends, Meta/Google policy updates, or industry benchmarks. Returns a concise grounded summary with source links. Read-only; does not change anything.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Specific question or search topic (include town/city for local results).",
        },
        country: {
          type: "string",
          description: "Optional 2-letter ISO country code for local search relevance (defaults to IE).",
        },
        focus: {
          type: "string",
          description: "Optional specific facts to extract (e.g. pricing, packages, dates).",
        },
      },
      required: ["query"],
    },
    category: "general",
    stepLabel: "Searching the web",
    run: (ctx, input) => researchWebTool(ctx, input),
  }),
  defineTool({
    name: "list_competitor_intelligence",
    description:
      "Read this studio's tracked local competitor watchlist from Market Research: your own Google rating benchmark alongside nearby competitors' ratings, review counts, cached review themes, active Meta ads and ad angles, and recent competitor changes. Pass competitorName to drill into one rival's active ad copy and review samples. Read-only; does not change anything.",
    inputSchema: {
      type: "object",
      properties: {
        competitorName: {
          type: "string",
          description: "Optional competitor name (or part of it) to drill into their active ads and review samples.",
        },
        includeEvents: {
          type: "boolean",
          description: "Include recent competitor change events (default true).",
        },
      },
    },
    category: "ads",
    stepLabel: "Checking local competitors",
    run: (ctx, input) => listCompetitorIntelligenceTool(ctx, input),
  }),
];

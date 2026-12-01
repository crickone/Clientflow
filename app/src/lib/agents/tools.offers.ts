import "server-only";


import { getCampaign } from "@/lib/campaigns/store";
import { listOffersForCampaign, setCampaignOffersActive, setCampaignOffersSchedule } from "@/lib/offers/store";
import { getStripeConnection } from "@/lib/stripe/connection";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { formatDublin, parseWhen } from "@/lib/agents/tools.schedule";

/**
 * Adonis and the offers sold on a campaign page (Sell online): read them,
 * change the sale dates for every offer on a campaign, and put them on or
 * off sale. The same rules as the campaign page's own buttons
 * (app/marketing/campaigns/actions.ts). Reads run freely; the two changes
 * go through the approval gate.
 */

export const OFFERS_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_campaign_offers",
    description:
      "The offers sold on a campaign page (Sell online): each offer's title, price, on sale or not, state (on sale, scheduled, ended, sold out), sale start and end, use-by date, and how many sold.",
    inputSchema: { type: "object", properties: { campaignId: { type: "integer", description: "The campaign (get_campaign / campaigns list), not an ad campaign." } }, required: ["campaignId"] },
    category: "ads",
    run: (ctx, input) => listCampaignOffersTool(ctx, input),
  }),
  defineTool({
    name: "set_offer_sale_dates",
    description:
      "Change when the offers on a campaign page are on sale, for every offer on that campaign at once (the page's Change for all). Pass saleEndsAt to run a sale longer or end it sooner. Anything left out keeps its current value. The ads have their own end dates: move those with set_ad_end_date.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer" },
        saleEndsAt: { type: "string", description: "ISO date and time with offset, e.g. 2026-12-07T23:59:00+00:00." },
        saleStartsAt: { type: "string", description: "Optional new start, same format." },
        useByDate: { type: "string", description: "Optional YYYY-MM-DD the sessions must be used by." },
      },
      required: ["campaignId"],
    },
    category: "ads",
    write: { label: "Change sale dates", summarize: ({ v }) => { const parts: string[] = []; const end = parseWhen(v("saleEndsAt")); const start = parseWhen(v("saleStartsAt")); if (start) parts.push(`starts ${formatDublin(start.getTime())}`); if (end) parts.push(`ends ${formatDublin(end.getTime())}`); if (v("useByDate")) parts.push(`use by ${v("useByDate")}`); return `Change the sale on campaign #${v("campaignId") || "?"}: ${parts.join(", ") || "?"}`; } },
    run: (ctx, input) => setOfferSaleDatesTool(ctx, input),
  }),
  defineTool({
    name: "set_offers_on_sale",
    description: "Put every offer on a campaign page on sale (buyers can pay) or take them all off sale. Going on sale needs Stripe connected.",
    inputSchema: {
      type: "object",
      properties: { campaignId: { type: "integer" }, onSale: { type: "boolean" } },
      required: ["campaignId", "onSale"],
    },
    category: "ads",
    write: { label: "Offers on or off sale", summarize: ({ v, input }) => `${input.onSale === true ? "Put" : "Take"} every offer on campaign #${v("campaignId") || "?"} ${input.onSale === true ? "on sale" : "off sale"}` },
    run: (ctx, input) => setOffersOnSaleTool(ctx, input),
  }),
];

const fail = (error: string): ToolResult => ({ text: JSON.stringify({ error }) });

function parseInstant(v: unknown): number | null | "bad" {
  if (v === undefined || v === null || v === "") return null;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : "bad";
}

/** READ */
export function listCampaignOffersTool(_ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const campaign = getCampaign(Number(input.campaignId));
  if (!campaign) return fail("Campaign not found.");
  const offers = listOffersForCampaign(campaign.id).map((o) => ({
    offerId: o.id,
    title: o.title,
    priceEur: o.priceCents / 100,
    onSale: o.isActive,
    state: o.state,
    saleStartsAt: o.saleStartsAt ? new Date(o.saleStartsAt).toISOString() : null,
    saleEndsAt: o.saleEndsAt ? new Date(o.saleEndsAt).toISOString() : null,
    useByDate: o.useByDate,
    sold: o.sold,
    left: o.left,
  }));
  return { text: fenceUntrusted(JSON.stringify({ campaign: campaign.name, offers })) };
}

/** WRITE */
export function setOfferSaleDatesTool(_ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const campaign = getCampaign(Number(input.campaignId));
  if (!campaign) return fail("Campaign not found.");
  const offers = listOffersForCampaign(campaign.id);
  if (offers.length === 0) return fail("This campaign has no offers. Add them under Sell online on the campaign page.");
  const ends = parseInstant(input.saleEndsAt);
  const starts = parseInstant(input.saleStartsAt);
  if (ends === "bad" || starts === "bad") return fail("Dates must look like 2026-12-07T23:59:00+00:00.");
  const useByRaw = input.useByDate === undefined || input.useByDate === null || input.useByDate === "" ? null : String(input.useByDate);
  if (useByRaw !== null && !/^\d{4}-\d{2}-\d{2}$/.test(useByRaw)) return fail("useByDate must be YYYY-MM-DD.");
  if (ends === null && starts === null && useByRaw === null) return fail("Say what to change: saleEndsAt, saleStartsAt or useByDate.");
  // Left out = keep. The page's Change for all sets one window on every
  // offer, so the current values come from the first offer.
  const first = offers[0];
  const next = {
    saleStartsAt: starts ?? first.saleStartsAt,
    saleEndsAt: ends ?? first.saleEndsAt,
    useByDate: useByRaw ?? first.useByDate,
  };
  if (next.saleStartsAt !== null && next.saleEndsAt !== null && next.saleEndsAt <= next.saleStartsAt) return fail("The sale has to end after it starts.");
  if (ends !== null && ends <= Date.now()) return fail("The new end has to be in the future.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.useByDate)) return fail("Give a use-by date (YYYY-MM-DD).");
  const changed = setCampaignOffersSchedule(campaign.id, next);
  return {
    text: JSON.stringify({
      result: `Sale dates changed on ${changed} offer${changed === 1 ? "" : "s"} for "${campaign.name}".`,
      saleStartsAt: next.saleStartsAt ? new Date(next.saleStartsAt).toISOString() : null,
      saleEndsAt: next.saleEndsAt ? new Date(next.saleEndsAt).toISOString() : null,
      useByDate: next.useByDate,
    }),
  };
}

/** WRITE */
export function setOffersOnSaleTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const campaign = getCampaign(Number(input.campaignId));
  if (!campaign) return fail("Campaign not found.");
  const onSale = input.onSale === true;
  if (onSale && !getStripeConnection(ctx.tenantId)) return fail("Connect Stripe first (Settings, Stripe), so buyers can pay.");
  const changed = setCampaignOffersActive(campaign.id, onSale);
  return { text: JSON.stringify({ result: `${changed} offer${changed === 1 ? "" : "s"} ${onSale ? "on sale" : "taken off sale"} for "${campaign.name}".` }) };
}

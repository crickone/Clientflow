import "server-only";

import { and, eq, gte, isNotNull, lt, lte, notInArray, or, sql, type SQL } from "drizzle-orm";

import { campaignLeadCount, isSale, type CampaignLeadRow } from "@/lib/campaigns/campaignMoney";
import { listCampaigns } from "@/lib/campaigns/store";
import { campaignLeadScope, campaignUsesVoucherStore, getCampaignScoreboard, type CampaignRef } from "@/lib/campaigns/scoreboardData";
import { voucherAttributionWindow } from "@/lib/campaigns/voucherAttribution";
import type { Scoreboard } from "@/lib/campaigns/scoreboard";
import { db, schema } from "@/lib/db";
import type { Campaign } from "@/lib/db/schema";
import { listCampaignOrders } from "@/lib/offers/store";
import { upcomingDates } from "@/lib/marketing/seasonalCalendar";
import { getSelfCompetitor, latestMetric, listCompetitors } from "@/lib/research/store";
import { mergeUpcoming, type UpcomingItem } from "./marketing";
import { bucketIndex, seriesBuckets } from "./stats";

const d = (ms: number) => new Date(ms);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Inclusive UTC day strings covering [fromMs, toMs). */
export const dayRange = (fromMs: number, toMs: number) => ({ from: dayOf(fromMs), to: dayOf(Math.max(fromMs, toMs - 1)) });

export type CampaignRow = {
  id: number;
  name: string;
  slug: string;
  status: string;
  adSpendCents: number;
  landingViews: number;
  startsOn: string | null;
  endsOn: string | null;
  createdAt: Date;
};

export function campaignsByStatus(): { active: number; ready: number } {
  const all = listCampaigns();
  return { active: all.filter((c) => c.status === "active").length, ready: all.filter((c) => c.status === "ready").length };
}

const inRange = (fromMs: number, toMs: number) =>
  and(gte(schema.leads.createdAt, d(fromMs)), lt(schema.leads.createdAt, d(toMs)));

const leadRowsWhere = (where: SQL | undefined): CampaignLeadRow[] =>
  db
    .select({ id: schema.leads.id, clientId: schema.leads.clientId, source: schema.leads.source, inboxOnly: schema.leads.inboxOnly })
    .from(schema.leads)
    .where(where)
    .all();

/**
 * People who came in through one campaign in [fromMs, toMs), by the
 * scoreboard's rule (campaignLeadCount): its board's leads (else, made before
 * boards, leads labelled with its name) made in range, plus buyers whose
 * order was paid in range. Inbox-only rows and unfinished checkouts never count.
 */
export function campaignLeadsIn(c: Pick<Campaign, "id" | "name">, fromMs: number, toMs: number): number {
  const rows = leadRowsWhere(and(campaignLeadScope(c), inRange(fromMs, toMs)));
  const buyers = listCampaignOrders(c.id)
    .filter((o) => {
      const at = o.paidAt ?? o.createdAt;
      return isSale(o) && o.clientId != null && at >= fromMs && at < toMs;
    })
    .map((o) => o.clientId as number);
  return campaignLeadCount(rows, buyers);
}

/** Leads in range per campaign id (campaignLeadsIn for each campaign). */
export function campaignLeadCountsIn(fromMs: number, toMs: number): Map<number, number> {
  return new Map(listCampaigns().map((c) => [c.id, campaignLeadsIn(c, fromMs, toMs)]));
}

/**
 * Leads in range with a campaign label that belongs to no campaign here (a
 * lead-ad label sent by an intake integration) and that sit on no
 * campaign's board, with their label.
 */
function unmatchedCampaignLeadRows(campaigns: Campaign[], fromMs: number, toMs: number): Array<CampaignLeadRow & { label: string }> {
  const boards = db
    .select({ id: schema.pipelines.id, campaignId: schema.pipelines.campaignId })
    .from(schema.pipelines)
    .where(isNotNull(schema.pipelines.campaignId))
    .all();
  const boardIds = boards.map((b) => b.id);
  const boardCampaignIds = new Set(boards.map((b) => b.campaignId as number));
  // Names counted by the name fallback (campaigns with no board).
  const fallbackNames = campaigns.filter((c) => !boardCampaignIds.has(c.id)).map((c) => c.name);
  return db
    .select({
      id: schema.leads.id,
      clientId: schema.leads.clientId,
      source: schema.leads.source,
      inboxOnly: schema.leads.inboxOnly,
      label: schema.leads.campaign,
    })
    .from(schema.leads)
    .where(
      and(
        isNotNull(schema.leads.campaign),
        inRange(fromMs, toMs),
        fallbackNames.length ? notInArray(schema.leads.campaign, fallbackNames) : undefined,
        boardIds.length ? notInArray(schema.leads.pipelineId, boardIds) : undefined,
      ),
    )
    .all()
    .map((r) => ({ ...r, label: r.label as string }));
}

/**
 * All campaign leads in range: every campaign's leads (campaignLeadsIn), plus
 * leads with a campaign label that belongs to no campaign here (a lead-ad
 * label sent by an intake integration) and that sit on no campaign's board.
 * Inbox-only rows never count.
 */
export function countCampaignLeadsIn(fromMs: number, toMs: number): number {
  const campaigns = listCampaigns();
  let total = 0;
  for (const c of campaigns) total += campaignLeadsIn(c, fromMs, toMs);
  return total + campaignLeadCount(unmatchedCampaignLeadRows(campaigns, fromMs, toMs), []);
}

/**
 * Leads in range per campaign, as the campaign pages count them
 * (campaignLeadsIn, under the campaign's name), plus leads whose campaign
 * label matches no campaign here, under that label. Zero rows are left out.
 */
export function campaignLeadsByLabelIn(fromMs: number, toMs: number): { label: string; value: number }[] {
  const campaigns = listCampaigns();
  const out = new Map<string, number>();
  const add = (label: string, n: number) => {
    if (n > 0) out.set(label, (out.get(label) ?? 0) + n);
  };
  for (const c of campaigns) add(c.name, campaignLeadsIn(c, fromMs, toMs));
  const byLabel = new Map<string, CampaignLeadRow[]>();
  for (const r of unmatchedCampaignLeadRows(campaigns, fromMs, toMs)) {
    const list = byLabel.get(r.label) ?? [];
    list.push(r);
    byLabel.set(r.label, list);
  }
  for (const [label, rows] of byLabel) add(label, campaignLeadCount(rows, []));
  return [...out].map(([label, value]) => ({ label, value }));
}

export type ScoredCampaign = { campaign: CampaignRow; score: Scoreboard };

/**
 * Active and complete campaigns with their all-time scoreboard. The AI build
 * cost is not part of any dashboard figure (CAC and ROAS use ad spend and
 * revenue only), so it is passed as 0 rather than estimated per campaign.
 */
export async function scoredCampaigns(): Promise<ScoredCampaign[]> {
  const set = listCampaigns().filter((c) => c.status === "active" || c.status === "complete");
  return Promise.all(set.map(async (c) => ({ campaign: c, score: await getCampaignScoreboard(c, 0) })));
}

/** Tracker rows for a campaign slug's landing page (production host path or dev mount path). */
const landingPath = (slug: string) =>
  or(eq(schema.sitePageViewsDaily.path, `/c/${slug}`), sql`${schema.sitePageViewsDaily.path} LIKE ${`/site/%/c/${slug}`}`);

const sumViews = (where: SQL | undefined): number =>
  Number(
    db
      .select({ n: sql<number>`coalesce(sum(${schema.sitePageViewsDaily.views}), 0)` })
      .from(schema.sitePageViewsDaily)
      .where(where)
      .get()?.n ?? 0,
  );

/** Landing-page views in range for a campaign slug (bot-filtered site tracker). */
export function landingViewsIn(slug: string, fromMs: number, toMs: number): number {
  const { from, to } = dayRange(fromMs, toMs);
  return sumViews(and(gte(schema.sitePageViewsDaily.day, from), lte(schema.sitePageViewsDaily.day, to), landingPath(slug)));
}

/** Every landing-page view the bot-filtered site tracker has counted for a campaign slug. */
export function landingViewsAllTime(slug: string): number {
  return sumViews(landingPath(slug));
}

const voucherStorePath = () =>
  or(eq(schema.sitePageViewsDaily.path, "/vouchers"), sql`${schema.sitePageViewsDaily.path} LIKE '/site/%/vouchers'`);

/**
 * Tracked page views for a campaign in [fromMs, toMs): its `/c/<slug>` landing
 * page, plus `/vouchers` store views inside the intersection of [fromMs, toMs)
 * and the campaign's flight window whenever its linked Meta ads target `/vouchers`.
 */
export function campaignLandingViewsIn(
  campaign: CampaignRef & { slug: string },
  fromMs: number,
  toMs: number,
): number {
  let views = landingViewsIn(campaign.slug, fromMs, toMs);
  if (campaignUsesVoucherStore(campaign.id)) {
    const { from, to } = dayRange(fromMs, toMs);
    const { startIso, endIso } = voucherAttributionWindow(campaign, toMs);
    const winFrom = from > startIso ? from : startIso;
    const winTo = to < endIso ? to : endIso;
    if (winFrom <= winTo) {
      views += sumViews(
        and(
          gte(schema.sitePageViewsDaily.day, winFrom),
          lte(schema.sitePageViewsDaily.day, winTo),
          voucherStorePath(),
        ),
      );
    }
  }
  return views;
}

/**
 * All tracked page views for a campaign: its `/c/<slug>` landing page, plus
 * `/vouchers` store views during its flight window whenever its linked Meta
 * ads send traffic straight to `/vouchers`.
 */
export function campaignLandingViewsAllTime(
  campaign: CampaignRef & { slug: string },
  nowMs = Date.now(),
): number {
  let views = landingViewsAllTime(campaign.slug);
  if (campaignUsesVoucherStore(campaign.id)) {
    const { startIso, endIso } = voucherAttributionWindow(campaign, nowMs);
    views += sumViews(
      and(
        gte(schema.sitePageViewsDaily.day, startIso),
        lte(schema.sitePageViewsDaily.day, endIso),
        voucherStorePath(),
      ),
    );
  }
  return views;
}

/** Unique visitors summed across the tenant's sites, per series bucket. */
export function visitorsSeries(fromMs: number, toMs: number): { labels: string[]; values: number[]; total: number } {
  const buckets = seriesBuckets(fromMs, toMs);
  const values = buckets.map(() => 0);
  const { from, to } = dayRange(fromMs, toMs);
  const rows = db
    .select({ day: schema.siteVisitorsDaily.day, n: sql<number>`sum(${schema.siteVisitorsDaily.uniques})` })
    .from(schema.siteVisitorsDaily)
    .where(and(gte(schema.siteVisitorsDaily.day, from), lte(schema.siteVisitorsDaily.day, to)))
    .groupBy(schema.siteVisitorsDaily.day)
    .all();
  for (const r of rows) {
    const i = bucketIndex(buckets, Date.parse(`${r.day}T00:00:00Z`));
    if (i >= 0) values[i] += Number(r.n);
  }
  return { labels: buckets.map((b) => b.label), values, total: values.reduce((a, b) => a + b, 0) };
}

export function visitorsTotal(fromMs: number, toMs: number): number {
  return visitorsSeries(fromMs, toMs).total;
}

/** Page views in range grouped by raw (utm, referrer) pair; labelling is done by the caller. */
export function trafficRows(fromMs: number, toMs: number): { utm: string; referrer: string; views: number }[] {
  const { from, to } = dayRange(fromMs, toMs);
  return db
    .select({
      utm: schema.sitePageViewsDaily.utmSource,
      referrer: schema.sitePageViewsDaily.referrerDomain,
      views: sql<number>`sum(${schema.sitePageViewsDaily.views})`,
    })
    .from(schema.sitePageViewsDaily)
    .where(and(gte(schema.sitePageViewsDaily.day, from), lte(schema.sitePageViewsDaily.day, to)))
    .groupBy(schema.sitePageViewsDaily.utmSource, schema.sitePageViewsDaily.referrerDomain)
    .all()
    .map((r) => ({ ...r, views: Number(r.views) }));
}

export function formSubmissionsIn(fromMs: number, toMs: number): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.formSubmissions)
    .where(and(gte(schema.formSubmissions.createdAt, d(fromMs)), lt(schema.formSubmissions.createdAt, d(toMs))))
    .get();
  return Number(row?.n ?? 0);
}

/** Scheduled posts and emails in the next `days` days, soonest first. */
export function upcomingSendItems(nowMs: number, days: number, limit: number): UpcomingItem[] {
  const end = nowMs + days * 86_400_000;
  const posts = db
    .select({ name: schema.carouselSets.name, at: schema.scheduledPosts.scheduledFor })
    .from(schema.scheduledPosts)
    .innerJoin(schema.carouselSets, eq(schema.carouselSets.id, schema.scheduledPosts.carouselSetId))
    .where(
      and(
        eq(schema.scheduledPosts.status, "scheduled"),
        gte(schema.scheduledPosts.scheduledFor, d(nowMs)),
        lt(schema.scheduledPosts.scheduledFor, d(end)),
      ),
    )
    .all();
  const emails = db
    .select({ name: schema.emailCampaigns.name, at: schema.emailCampaigns.scheduledAt })
    .from(schema.emailCampaigns)
    .where(
      and(
        eq(schema.emailCampaigns.status, "scheduled"),
        isNotNull(schema.emailCampaigns.scheduledAt),
        gte(schema.emailCampaigns.scheduledAt, d(nowMs)),
        lt(schema.emailCampaigns.scheduledAt, d(end)),
      ),
    )
    .all();
  return mergeUpcoming(
    posts.map((p) => ({ name: p.name, atMs: p.at.getTime() })),
    emails.map((e) => ({ name: e.name, atMs: (e.at as Date).getTime() })),
    limit,
  );
}

/** Today's date in Dublin as YYYY-MM-DD. */
export function dublinToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function seasonalDates(now: Date, limit: number) {
  const today = dublinToday(now);
  const base = Date.parse(`${today}T00:00:00Z`);
  return upcomingDates(today, 60)
    .slice(0, limit)
    .map((x) => ({ ...x, inDays: Math.round((Date.parse(`${x.iso}T00:00:00Z`) - base) / 86_400_000) }));
}

export type RatingGap = { self: number | null; others: number | null; competitors: number; hasSelf: boolean };

export function ratingGap(): RatingGap {
  const self = getSelfCompetitor();
  const comps = listCompetitors({ trackedOnly: true, excludeSelf: true });
  const ratings = comps
    .map((c) => latestMetric(c.id)?.ratingMilli)
    .filter((r): r is number => r != null)
    .map((r) => r / 1000);
  const selfMilli = self ? latestMetric(self.id)?.ratingMilli ?? null : null;
  return {
    hasSelf: self !== null,
    self: selfMilli == null ? null : selfMilli / 1000,
    others: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
    competitors: comps.length,
  };
}


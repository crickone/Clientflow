/**
 * Pure campaign-kit asset plan + ordering helpers (Campaign Engine Slice 1).
 * Zero imports — loads under the plain-tsx test runner with no DB/React/Next
 * module graph behind it (mirrors src/lib/pipeline/roles.ts). Kept separate
 * from store.ts, which holds the drizzle CRUD behind `server-only` + the
 * ambient `db` — importing store.ts drags in @/lib/db's full tenancy chain
 * (react `cache`, next/headers, better-sqlite3), so anything that needs to
 * run DB-free lives here instead and gets re-exported by store.ts.
 */

/**
 * The 8 artifact kinds a campaign kit can hold, in the order the Marketing
 * agent builds them. Matches campaign_assets.kind's DB enum exactly.
 */
export const ASSET_ORDER = [
  "offer",
  "landing_page",
  "blog",
  "social",
  "google_post",
  "email",
  "ad_copy",
  "video_script",
] as const;

export type AssetKind = (typeof ASSET_ORDER)[number];
export type AssetStatus = "pending" | "drafted" | "approved";
export type CampaignStatus =
  | "building"
  | "ready"
  | "active"
  | "complete"
  | "archived";

export interface AssetDef {
  kind: AssetKind;
  title: string;
  sortOrder: number;
}

/** How many distinct static ad designs (angles) each product in a campaign kit gets. */
export const STATIC_ADS_PER_PRODUCT = 3;

/**
 * The default 12-asset kit, in build order: one offer, one landing page, one
 * blog post, 3 social posts (two carousels and one single image -- the mix a
 * week of posting actually needs; see socialFormatFromTitle), one dedicated
 * Google Business Profile post (native Offer/Update for Google Search & Maps),
 * 3 emails, one static ad set (3 distinct static ad versions — separate from
 * organic social posts), one video script.
 * sortOrder is 0..11 and doubles as campaign_assets.sort_order at insert
 * time — store.ts's addAssets(campaignId, DEFAULT_ASSET_PLAN) inserts these
 * verbatim under a freshly created campaign. landing_page sits right after
 * offer (sortOrder 1) since it's generated straight from the offer, same as
 * every other asset in the kit — see ./prompts's landingPagePrompt.
 */
export const DEFAULT_ASSET_PLAN: AssetDef[] = [
  { kind: "offer", title: "Offer", sortOrder: 0 },
  { kind: "landing_page", title: "Landing page", sortOrder: 1 },
  { kind: "blog", title: "Blog post", sortOrder: 2 },
  { kind: "social", title: "Social post 1 (carousel)", sortOrder: 3 },
  { kind: "social", title: "Social post 2 (carousel)", sortOrder: 4 },
  { kind: "social", title: "Social post 3 (single image)", sortOrder: 5 },
  { kind: "google_post", title: "Google Business post", sortOrder: 6 },
  { kind: "email", title: "Email — Announce", sortOrder: 7 },
  { kind: "email", title: "Email — Proof", sortOrder: 8 },
  { kind: "email", title: "Email — Last chance", sortOrder: 9 },
  { kind: "ad_copy", title: `Static ads (${STATIC_ADS_PER_PRODUCT} versions)`, sortOrder: 10 },
  { kind: "video_script", title: "Video script", sortOrder: 11 },
];

/** Canonical asset title for a product's set of 3 dedicated static ads. */
export function staticAdAssetTitle(product?: string | null): string {
  const clean = (product ?? "").replace(/\s+/g, " ").trim();
  return clean
    ? `Static ads — ${clean} (${STATIC_ADS_PER_PRODUCT} versions)`
    : `Static ads (${STATIC_ADS_PER_PRODUCT} versions)`;
}

/**
 * Extract the product/service name from an `ad_copy` asset title, or null for
 * a campaign-wide generic title ("Ad copy", "Static ads (3 versions)").
 * campaign_assets has no product column, so the title carries the product name
 * the same way socialFormatFromTitle and emailAngleFromTitle carry format/angle.
 */
export function adProductFromTitle(title: string): string | null {
  const clean = title.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const withoutCount = clean.replace(/\s*\(\d+\s+(?:versions?|ads?|static ads?)\)\s*$/i, "").trim();
  const match = withoutCount.match(/^(?:static\s+ads?|paid\s+ads?|ad\s+copy|ads?)\s*(?:—|–|-|:)\s*(.+)$/i);
  if (!match) return null;
  const product = match[1].trim();
  return product || null;
}

/**
 * Build a campaign kit's asset plan with 3 dedicated static ads per distinct
 * product/service promoted by the campaign.
 *
 * - Empty `products`: returns a fresh copy of DEFAULT_ASSET_PLAN (one 3-version
 *   static ad set covering the campaign offer).
 * - One product: labels that static ad set with the product name.
 * - Multiple products (capped at 12): creates one 3-version static ad set per
 *   product in the `ad_copy` slot so every product gets its own 3 distinct
 *   static ads (never shared with organic social posts), with gapless 0-based
 *   sortOrder.
 */
export function buildCampaignAssetPlan(products?: readonly string[] | null): AssetDef[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of products ?? []) {
    const p = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (!p) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(p);
    if (cleaned.length >= 12) break;
  }

  const out: AssetDef[] = [];
  for (const item of DEFAULT_ASSET_PLAN) {
    if (item.kind !== "ad_copy") {
      out.push({ ...item });
      continue;
    }
    if (cleaned.length === 0) {
      out.push({ kind: "ad_copy", title: staticAdAssetTitle(), sortOrder: 0 });
    } else {
      for (const product of cleaned) {
        out.push({ kind: "ad_copy", title: staticAdAssetTitle(product), sortOrder: 0 });
      }
    }
  }
  return out.map((a, i) => ({ ...a, sortOrder: i }));
}

export type SocialFormat = "single" | "carousel";

/**
 * Which shape a social asset takes, read from its title. campaign_assets has
 * no format column, and a title the operator (or plan_campaign) wrote is the
 * one place the intent already lives -- "Social post 3 (single image)" says
 * it outright. Anything that does not say "single" is a carousel, which is
 * what every social asset was before singles existed.
 */
export function socialFormatFromTitle(title: string): SocialFormat {
  return /\bsingle\b/i.test(title) ? "single" : "carousel";
}

/** The minimal asset shape nextPendingAsset needs — matches both a real CampaignAsset row and a bare test fixture. */
export interface AssetLike {
  sortOrder: number;
  status: AssetStatus;
}

/**
 * The next asset the operator/agent should work on: the lowest-sortOrder
 * asset that isn't yet approved, or null once every asset is approved. Pure
 * — takes whatever asset list the caller already has, so it works
 * identically over a real ordered CampaignAsset[] (store.ts's listAssets)
 * and the plain fixtures in store.test.ts.
 *
 * Two overload signatures rather than one plain generic: with a single
 * `<T extends AssetLike>(assets: T[]): T | null` signature, TypeScript
 * infers T as the *constraint* (AssetLike) — not `any` — when called with an
 * `any`-typed array (as store.test.ts's bare `{id,sortOrder,status} as any`
 * fixtures do), which would make `.id` a type error there. Declaring the
 * generic array overload first (so real, strongly-typed callers keep full
 * inference) and a bare `(assets: any): any` fallback last resolves `any`
 * call sites to that fallback instead, without loosening the real signature.
 */
export function nextPendingAsset<T extends AssetLike>(assets: T[]): T | null;
export function nextPendingAsset(assets: any): any;
export function nextPendingAsset<T extends AssetLike>(assets: T[]): T | null {
  let lowest: T | null = null;
  for (const asset of assets) {
    if (asset.status === "approved") continue;
    if (lowest === null || asset.sortOrder < lowest.sortOrder) lowest = asset;
  }
  return lowest;
}

/**
 * Campaign statuses that no longer accept edits. Later tasks (materialise /
 * launch) should check this before writing to a campaign or its assets —
 * 'complete'/'archived' are the two end states; everything else is still
 * open for the agent/operator to work on.
 */
export function isTerminalStatus(status: CampaignStatus): boolean {
  return status === "complete" || status === "archived";
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

/**
 * True when an `"active"` campaign has a valid `endsOn` calendar date strictly
 * before `todayIso` (`YYYY-MM-DD`, Europe/Dublin). Campaigns stay active through
 * their `endsOn` date inclusive; open-ended (`endsOn === null`) and non-active
 * campaigns never auto-complete.
 */
export function isCampaignPastEnd(
  campaign: { status: CampaignStatus; endsOn: string | null },
  todayIso: string,
): boolean {
  if (campaign.status !== "active") return false;
  if (!campaign.endsOn || !ISO_DATE_RE.test(campaign.endsOn)) return false;
  return campaign.endsOn.slice(0, 10) < todayIso;
}

/**
 * Effective campaign status on `todayIso` (`YYYY-MM-DD`, Europe/Dublin): flips
 * an `"active"` campaign past its `endsOn` date to `"complete"` so reads stay
 * accurate immediately after midnight before the background ticker persists it.
 */
export function effectiveCampaignStatus(
  campaign: { status: CampaignStatus; endsOn: string | null },
  todayIso: string,
): CampaignStatus {
  return isCampaignPastEnd(campaign, todayIso) ? "complete" : campaign.status;
}

/** The minimal asset shape findApprovedLandingAsset needs — matches both a real CampaignAsset row and a bare test fixture. */
export interface LandingAssetLike {
  kind: AssetKind;
  status: AssetStatus;
}

/**
 * The public landing-page render gate (Campaign Engine Slice 2, Task 3): a
 * campaign's `/site/<slug>/c/<campaignSlug>` route renders ONLY when BOTH
 * hold —
 *   1. the campaign itself is live: status is 'ready' (an approved-but-not-
 *      launched preview) or 'active' (launched) — 'building'/'complete'/
 *      'archived' must never render, mirroring the status check
 *      `/api/campaigns/signup` (lib/campaigns/signupToken.ts's route) makes
 *      independently on the same two values;
 *   2. there is an APPROVED `landing_page` asset to render — a drafted-but-
 *      not-yet-approved landing page (or none at all) has nothing safe to
 *      show a public visitor, even if the campaign is otherwise live.
 *
 * Returns the matching asset (so the caller can parse its `body` — see
 * ./assetBody's parseLandingBody) or `null` if either condition fails. Pure
 * + generic (same shape as nextPendingAsset above) so it's unit-testable
 * with plain fixtures and still returns the CALLER's full asset type (e.g. a
 * real CampaignAsset, with `.body`) rather than just the narrow
 * LandingAssetLike view. When more than one asset qualifies (shouldn't
 * happen — DEFAULT_ASSET_PLAN seeds exactly one landing_page per campaign —
 * but nothing enforces uniqueness at the DB level) this deterministically
 * returns the first match in array order rather than throwing.
 */
export function findApprovedLandingAsset<T extends LandingAssetLike>(
  campaignStatus: CampaignStatus,
  assets: T[],
): T | null {
  if (campaignStatus !== "ready" && campaignStatus !== "active") return null;
  return assets.find((a) => a.kind === "landing_page" && a.status === "approved") ?? null;
}

// ─── What the tenant's websites allow ────────────────────────────────────────

/**
 * Some campaign assets are not self-contained: they only exist as a page on
 * one of the tenant's websites. If the tenant has no website in the system,
 * those assets can be written, approved and reported as done while producing
 * nothing anybody can visit.
 *
 * That used to be exactly what happened. A landing page for a tenant with no
 * site was saved to `campaign_assets`, materialise returned null for it by
 * design, and launch simply left the URL line out of its summary — so the
 * operator was told the campaign was live and never told the landing page had
 * nowhere to live. A blog asset failed the same way, needing not just a site
 * but EXACTLY one, since with two it cannot tell which was meant.
 *
 * So the plan is filtered against the tenant's sites up front, and drafting a
 * blocked asset is refused rather than quietly producing a dead artifact. The
 * check is pure and takes a count, not a database, so the rule is testable on
 * its own and reads the same everywhere it is applied.
 */
export interface SiteAvailability {
  /** How many CMS sites the tenant has. */
  siteCount: number;
}

/**
 * Why this asset kind cannot be built for this tenant, phrased for the
 * operator, or `null` if it can. The text names the fix, because "we cannot
 * build this" without "here is how to make it buildable" is a dead end.
 */
export function assetBlockedReason(kind: AssetKind, sites: SiteAvailability): string | null {
  if (kind === "landing_page" && sites.siteCount === 0) {
    return "a landing page has to live on a website, and this business has no website in the system yet. Add one under CMS, Sites, then the landing page can be built.";
  }
  if (kind === "blog" && sites.siteCount === 0) {
    return "a blog post has to be published to a website, and this business has no website in the system yet. Add one under CMS, Sites, then the blog post can be built.";
  }
  if (kind === "blog" && sites.siteCount > 1) {
    return `a blog post is published to one website, and this business has ${sites.siteCount} of them, so there is no way to tell which was meant. Ask the operator which site it should go on.`;
  }
  return null;
}

export interface FilteredPlan {
  /** The assets that can actually be built, re-sequenced so sortOrder stays 0-based and gapless. */
  assets: AssetDef[];
  /** What was removed and why, so the operator is told rather than left to notice. */
  dropped: Array<{ kind: AssetKind; title: string; reason: string }>;
}

/**
 * Drop the assets this tenant cannot build, and say what went and why.
 *
 * sortOrder is re-sequenced rather than left with holes: it doubles as
 * `campaign_assets.sort_order` and drives `nextPendingAsset`, so a gap would
 * be a second, subtler bug on top of the one this prevents.
 */
export function filterPlanForSites(plan: AssetDef[], sites: SiteAvailability): FilteredPlan {
  const dropped: FilteredPlan["dropped"] = [];
  const kept: AssetDef[] = [];
  for (const asset of plan) {
    const reason = assetBlockedReason(asset.kind, sites);
    if (reason) dropped.push({ kind: asset.kind, title: asset.title, reason });
    else kept.push(asset);
  }
  return {
    assets: kept.map((a, i) => ({ ...a, sortOrder: i })),
    dropped,
  };
}

import "server-only";

import { getLibraryAsset, libraryFilePath } from "@/lib/image/library";
import { getBusinessProfile } from "@/lib/businessProfile";
import fs from "node:fs";
import { desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { adCampaigns, clients } from "@/lib/db/schema";
import { getCurrentTenant } from "@/lib/db/tenant";
import { GRAPH_BASE, isConnectionRefused, metaApiError } from "@/lib/facebook/graph";
import { noteGrantRefusal } from "@/lib/facebook/health";
import { metaUncountedEvents, pixelFor } from "@/lib/facebook/capi";
import { normEmail, normPhone, sha256 } from "@/lib/facebook/capiModel";
import { controlSqlite } from "@/lib/db/control";
import { getGrantToken, listAdAccounts, type AdAccountRow } from "@/lib/facebook/grants";
import { getPostingPage } from "@/lib/facebook/pages";
import { getPreferredPostingPageId } from "@/lib/social/publisher";
import { postableRenders } from "@/lib/social/schedule";
import { renderFilePath } from "@/lib/image/renderStore";
import { logActivity } from "@/lib/queries";
import { getCampaign } from "@/lib/campaigns/store";
import { writeMetaCampaignLink } from "./campaignLink";
import { actionCount, resultKindFor, RESULT_LABEL, reviewStateOf } from "@/lib/ads/accountInsightsModel";
import {
  AD_SET_OPTIMISATION_LABEL,
  adSetIndexOf,
  checkEndDate,
  checkOwnership,
  cleanMetaIds,
  dropAd,
  dropAdSet,
  META_STATUS,
  describeOptimisation,
  isPublishedAdSet,
  PUBLISHED_OPTIMISATION_REFUSAL,
  optimisationParams,
  PIXEL_EVENT_OF,
  sameAdAccount,
  statusWord,
  type AdSetOptimisation,
  type MetaLevel,
  type MetaObjectInfo,
  type MetaStatusChange,
} from "./controlsModel";
import {
  AD_URL_TAGS,
  CONVERSION_EVENTS,
  PIXEL_OBJECTIVES,
  RETARGET_LABEL,
  websiteAudienceRule,
  type Retarget,
  buildAdSetParams,
  buildCampaignParams,
  buildCreativeParams,
  buildLeadFormParams,
  buildAssetFeedCreativeParams,
  buildPlacementImageParams,
  buildPlacementVideoParams,
  buildSingleVideoParams,
  buildTargeting,
  buildVideoCreativeParams,
  hasVariants,
  placementProblems,
  platformsOf,
  PLATFORM_LABEL,
  PLATFORMS,
  type Platforms,
  splitVariants,
  toMinorUnits,
  usesCampaignBudget,
  validateSpec,
  withConversionDefault,
  type AdSpec,
  type CampaignSpec,
  type ConversionEvent,
  type InterestRef,
  type Objective,
  type VideoAsset,
} from "./spec";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import { adVersionSizes, getAdCreative } from "./creatives";
import { signRenderToken, renderTokensConfigured } from "@/lib/social/renderToken";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getProject, uploadDir } from "@/lib/video/projects";
import { adCreatives } from "@/lib/db/schema";
import { copyableCreative, ctaForPlan, hasDestination, mergeCallToAction, type MetaCreativeRead } from "./copyCreative";
import { pixelTrackingSpecs, RESUMABLE_MIN_BYTES, transferWindow, videoStatusVerdict, type MetaVideoStatus } from "./metaVideoModel";

/**
 * The ads manager's side effects: Meta Marketing API calls with the tenant's
 * grant token (lib/facebook/grants), and the ad_campaigns rows that track
 * them. Every function here SPENDS or can spend the business's money, so each
 * is reached only from an admin action or an approved Adonis write; none runs
 * on a timer except the read-only results refresh.
 */

export class AdsError extends Error {}

type MetaIds = {
  campaignId?: string;
  leadFormId?: string;
  adSets?: Array<{ adSetId: string; adIds: string[] }>;
};

export interface AdCampaignRow {
  id: number;
  adAccountId: string;
  pageId: string | null;
  name: string;
  objective: Objective;
  status: "draft" | "launching" | "active" | "paused" | "error" | "archived";
  spec: CampaignSpec;
  metaIds: MetaIds;
  error: string | null;
  insights: AdInsights | null;
  insightsAt: Date | null;
  launchedAt: Date | null;
  createdAt: Date;
  /** The marketing campaign these ads are part of (campaigns.id), or null (lib/ads/campaignLink.ts). */
  marketingCampaignId: number | null;
}

export interface AdInsights {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  results: number;
  resultLabel: string;
  costPerResult: number | null;
  adSets: Array<{ adSetId: string; name: string; spend: number; results: number }>;
  /** Meta's review of the ads while the campaign is on: all still being checked, or all refused. */
  reviewState?: "in_review" | "rejected" | null;
}

function toRow(r: typeof adCampaigns.$inferSelect): AdCampaignRow {
  return {
    id: r.id,
    adAccountId: r.adAccountId,
    pageId: r.pageId,
    name: r.name,
    objective: r.objective as Objective,
    status: r.status,
    spec: JSON.parse(r.spec) as CampaignSpec,
    metaIds: r.metaIds ? (JSON.parse(r.metaIds) as MetaIds) : {},
    error: r.error,
    insights: r.insights ? (JSON.parse(r.insights) as AdInsights) : null,
    insightsAt: r.insightsAt,
    launchedAt: r.launchedAt,
    createdAt: r.createdAt,
    marketingCampaignId: r.campaignId ?? null,
  };
}

export function listAdCampaigns(): AdCampaignRow[] {
  return db.select().from(adCampaigns).orderBy(desc(adCampaigns.id)).all().map(toRow);
}

export function getAdCampaign(id: number): AdCampaignRow | null {
  const r = db.select().from(adCampaigns).where(eq(adCampaigns.id, id)).get();
  return r ? toRow(r) : null;
}

function update(id: number, set: Partial<typeof adCampaigns.$inferInsert>): void {
  db.update(adCampaigns).set({ ...set, updatedAt: new Date() }).where(eq(adCampaigns.id, id)).run();
}

// ── Meta plumbing ─────────────────────────────────────────────────────────

function requireToken(): string {
  const token = getGrantToken(getCurrentTenant().id);
  if (!token) throw new AdsError("Facebook is not connected for ads. Connect it in Settings > Integrations > Facebook and tick your ad account.");
  return token;
}

function requireAdAccount(adAccountId: string): AdAccountRow {
  const acct = listAdAccounts(getCurrentTenant().id).find((a) => a.adAccountId === adAccountId);
  if (!acct) throw new AdsError("That ad account is not connected to this business.");
  return acct;
}

async function graph<T = Record<string, unknown>>(method: "GET" | "POST" | "DELETE", path: string, token: string, params: Record<string, unknown> = {}): Promise<T> {
  const flat: Record<string, string> = { access_token: token };
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    flat[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  const qs = new URLSearchParams(flat);
  const res =
    method === "GET"
      ? await metaFetch(path, `${GRAPH_BASE}/${path}?${qs}`, {})
      : await metaFetch(path, `${GRAPH_BASE}/${path}`, { method, body: qs });
  return readGraph<T>(res, method, path, params);
}

/** How long one Meta request may take before it is given up. Tests shorten it. */
export const META_TIMEOUT = { ms: 120_000 };

/** fetch with a time limit; a network failure or timeout becomes a plain AdsError. */
async function metaFetch(path: string, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(META_TIMEOUT.ms) });
  } catch (e) {
    const where = path.replace(/^act_\d+\//, "act_*/");
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error(`[ads] Meta request ${where} failed: ${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`);
    throw new AdsError(timedOut ? "Meta did not answer in time. Try again in a few minutes." : "Could not reach Meta. Check the connection and try again.");
  }
}

/**
 * POST to Meta as multipart form data (a piece of a video upload), with the
 * same time limit and error handling as graph(). `host` is the Graph base to
 * use (video uploads go to graph-video.facebook.com).
 */
async function graphMultipart<T = Record<string, unknown>>(base: string, path: string, token: string, fields: Record<string, string>, file?: { field: string; name: string; bytes: Uint8Array }): Promise<T> {
  const form = new FormData();
  form.set("access_token", token);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set(file.field, new Blob([file.bytes as BlobPart]), file.name);
  const res = await metaFetch(path, `${base}/${path}`, { method: "POST", body: form });
  return readGraph<T>(res, "POST", path, fields);
}

/** Meta's answer, or its refusal as an AdsError (logged with the codes, never the token). */
async function readGraph<T>(res: Response, method: "GET" | "POST" | "DELETE", path: string, params: Record<string, unknown>): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; error_user_msg?: string; error_user_title?: string; code?: number; error_subcode?: number; fbtrace_id?: string; error_data?: unknown };
  };
  if (!res.ok || json.error) {
    const e = json.error;
    // Meta's user message often hides the reason ("There's an issue publishing
    // this ad set"); the codes say which rule or restriction it was. Logged
    // with the endpoint (never the token) so a refusal can be diagnosed.
    const where = path.replace(/^act_\d+\//, "act_*/");
    console.error(`[ads] Meta refused ${method} ${where}: code ${e?.code ?? "?"}/${e?.error_subcode ?? "?"} "${e?.error_user_title ?? ""}" ${e?.message ?? ""} (trace ${e?.fbtrace_id ?? "?"})`);
    // error_data names the offending field (blame_field_specs); the request's
    // own parameter NAMES and the targeting (no token, no ids beyond Meta's)
    // show what was sent.
    if (e?.error_data) console.error(`[ads]   error_data: ${JSON.stringify(e.error_data).slice(0, 800)}`);
    if (method !== "GET" && path.endsWith("/adsets")) {
      const sent = { ...params } as Record<string, unknown>;
      console.error(`[ads]   sent: ${JSON.stringify({ keys: Object.keys(sent), targeting: sent.targeting, optimization_goal: sent.optimization_goal, billing_event: sent.billing_event, destination_type: sent.destination_type, promoted_object: sent.promoted_object }).slice(0, 1500)}`);
    }
    if (/dsa_(beneficiary|payor)/.test(JSON.stringify(e?.error_data ?? ""))) {
      throw new AdsError(
        "Meta did not accept the advertiser name shown in the EU (who the ad is for and who paid). In Meta Ads Manager open the ad account's settings, set its beneficiary and payer, then launch again, or type that exact name in the Advertiser field on the Campaign step.",
      );
    }
    // A refused token (removed app, lost access, withdrawn permission) marks
    // the ads connection for reconnect and tells the admins.
    const refusal = metaApiError(json, res.status, `Meta ${path} failed (${res.status}).`);
    if (isConnectionRefused(refusal)) await noteGrantRefusal(getCurrentTenant().id, refusal).catch(() => false);
    throw new AdsError(e?.error_user_msg || e?.message || `Meta ${path} failed (${res.status}).`);
  }
  return json;
}

/** The Page (and its Instagram account) ads run from: the business's posting Page. */
function adsPage(): { pageId: string; pageToken: string; igUserId: string | null; pageName: string | null } {
  const tenantId = getCurrentTenant().id;
  const page = getPostingPage(tenantId, getPreferredPostingPageId(tenantId));
  if (!page) throw new AdsError("No Facebook Page is connected. Ads run from your Page, so connect it first.");
  return { pageId: page.pageId, pageToken: page.pageAccessToken, igUserId: page.igUserId ?? null, pageName: page.pageName ?? null };
}

/** Instagram only needs an Instagram account behind the Page, or Meta has nowhere to show the ads. */
function requirePlacementPossible(spec: CampaignSpec, page: { igUserId: string | null }): void {
  if (platformsOf(spec) === "instagram" && !page.igUserId) {
    throw new AdsError("Instagram only needs an Instagram account linked to your Facebook Page. Link it in Meta Business Suite, then reconnect Facebook in Settings.");
  }
}

async function uploadDesignImages(adAccountId: string, token: string, designId: number, cache: Map<number, string[]>): Promise<string[]> {
  const hit = cache.get(designId);
  if (hit) return hit;
  const { filenames } = postableRenders(designId);
  if (filenames.length === 0) throw new AdsError(`Content Studio design #${designId} has no rendered images. Open it in Content Studio and generate it.`);
  const hashes: string[] = [];
  for (const f of filenames.slice(0, 10)) {
    const bytes = fs.readFileSync(renderFilePath(f)).toString("base64");
    const r = await graph<{ images?: Record<string, { hash: string }> }>("POST", `${adAccountId}/adimages`, token, { bytes });
    const first = r.images ? Object.values(r.images)[0] : undefined;
    if (!first?.hash) throw new AdsError("Meta did not accept one of the images.");
    hashes.push(first.hash);
  }
  cache.set(designId, hashes);
  return hashes;
}

/**
 * The EU beneficiary and payer names Meta will accept for this ad account:
 * its saved defaults (set in Ads Manager), else Meta's recommendations, else
 * the Page name. Fail-soft: lookups that error fall through to the next.
 */
async function dsaNames(adAccountId: string, token: string, fallback: string): Promise<{ beneficiary: string; payor: string }> {
  let beneficiary = "";
  let payor = "";
  try {
    const acct = await graph<{ default_dsa_beneficiary?: string; default_dsa_payor?: string }>("GET", adAccountId, token, { fields: "default_dsa_beneficiary,default_dsa_payor" });
    beneficiary = acct.default_dsa_beneficiary ?? "";
    payor = acct.default_dsa_payor ?? "";
  } catch {
    // fall through
  }
  if (!beneficiary) {
    try {
      const rec = await graph<{ data?: Array<{ recommendations?: string[] }> }>("GET", `${adAccountId}/dsa_recommendations`, token);
      beneficiary = rec.data?.[0]?.recommendations?.[0] ?? "";
    } catch {
      // fall through
    }
  }
  console.log(`[ads] DSA names: beneficiary ${beneficiary ? "from ad account" : "from Page name"}, payor ${payor ? "from ad account" : "same as beneficiary"}`);
  beneficiary = beneficiary || fallback;
  return { beneficiary, payor: payor || beneficiary };
}

/**
 * Upload a Content Studio video ad's two renders to the ad account: each by
 * a signed link Meta fetches itself, with a still from the video uploaded as
 * its thumbnail. Waits for Meta to finish processing (a creative made on an
 * unprocessed video is refused). Returns the feed (square) and tall (9:16).
 */
async function uploadAdVideos(adAccountId: string, token: string, adCreativeId: number, cache: Map<number, { feed: VideoAsset; tall: VideoAsset }>) {
  const hit = cache.get(adCreativeId);
  if (hit) return hit;
  const ad = getAdCreative(adCreativeId);
  if (!ad || ad.kind !== "video" || !ad.videoProjectId) throw new AdsError("That video ad is no longer in Content Studio.");
  const row = db.select({ outputs: adCreatives.videoOutputs }).from(adCreatives).where(eq(adCreatives.id, adCreativeId)).get();
  const outputs = (row?.outputs ? JSON.parse(row.outputs) : {}) as Record<string, string>;
  if (!outputs["9:16"] || !outputs["1:1"]) throw new AdsError(`The video ad "${ad.name}" has not finished rendering. Open it in Content Studio.`);
  if (!renderTokensConfigured()) throw new AdsError("Video upload is not configured on the server (SOCIAL_TOKEN_SECRET or EMAIL_TOKEN_SECRET missing).");
  if (!getProject(ad.videoProjectId)) throw new AdsError("The clip behind this video ad is gone.");
  const dir = uploadDir(ad.videoProjectId);
  const tenantId = getCurrentTenant().id;

  const one = async (file: string): Promise<VideoAsset> => {
    const local = path.join(dir, file);
    if (!fs.existsSync(local)) throw new AdsError(`The video file for "${ad.name}" is missing. Make the ad again in Content Studio.`);
    // No "/" in the claim: verifyRenderToken refuses one (api/social/video/[token]).
    const signed = signRenderToken({ tenantId, filename: `v-${ad.videoProjectId}-${file}` }, 6 * 60 * 60 * 1000);
    const url = `${getAppBaseUrl()}/api/social/video/${encodeURIComponent(signed!)}`;
    const up = await graph<{ id: string }>("POST", `${adAccountId}/advideos`, token, { file_url: url, name: `${ad.name} ${file}` });

    // A still from one second in, as the thumbnail.
    const thumb = await uploadStill(adAccountId, token, local);
    if (!thumb) throw new AdsError("Could not take a still from the video for its thumbnail.");

    // Meta processes the upload before a creative can use it.
    await waitForVideo(up.id, token, ad.name);
    return { videoId: up.id, thumbnailHash: thumb };
  };

  const result = { feed: await one(outputs["1:1"]), tall: await one(outputs["9:16"]) };
  cache.set(adCreativeId, result);
  return result;
}

/** How long to wait for Meta to process an uploaded video. Tests shorten the interval. */
export const VIDEO_PROCESSING = { intervalMs: 5000, maxWaitMs: 10 * 60 * 1000 };

/**
 * Wait until Meta has processed an uploaded video (a creative made on an
 * unprocessed video is refused). Reads the overall status and the upload and
 * processing steps; a refusal names Meta's own reason. Times out plainly.
 */
async function waitForVideo(videoId: string, token: string, label: string): Promise<void> {
  const deadline = Date.now() + VIDEO_PROCESSING.maxWaitMs;
  for (;;) {
    const st = await graph<{ status?: MetaVideoStatus }>("GET", videoId, token, { fields: "status" });
    const verdict = videoStatusVerdict(st.status);
    if (verdict.state === "ready") return;
    if (verdict.state === "failed") throw new AdsError(`Meta could not take the video "${label}": ${verdict.reason} Check it plays, then try again.`);
    if (Date.now() >= deadline) {
      throw new AdsError(`Meta is still processing the video "${label}". Try again in a few minutes.`);
    }
    await new Promise((r) => setTimeout(r, VIDEO_PROCESSING.intervalMs));
  }
}

const FFMPEG = (ffmpegStatic as unknown as string) || "ffmpeg";

/** Run ffmpeg without blocking the server; false when it fails or runs past `timeoutMs` (then it is stopped). */
function runFfmpeg(args: string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const child = spawn(FFMPEG, args, { stdio: "ignore" });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill("SIGKILL");
      resolve(false);
    }, timeoutMs);
    child.on("error", () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/** WebM to MP4 (H.264 + AAC), which every Meta placement takes. A temp file the caller removes; null when it cannot be made. */
async function transcodeToMp4(src: string): Promise<string | null> {
  const out = path.join(os.tmpdir(), `advideo-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);
  const ok = await runFfmpeg(["-y", "-i", src, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", out], 15 * 60 * 1000);
  if (ok && fs.existsSync(out) && fs.statSync(out).size > 0) return out;
  fs.rmSync(out, { force: true });
  return null;
}

/** A still from one second into a local video, uploaded as an ad image; its hash, or null when no still could be taken. */
async function uploadStill(adAccountId: string, token: string, local: string): Promise<string | null> {
  const still = path.join(os.tmpdir(), `adthumb-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
  await runFfmpeg(["-y", "-ss", "1", "-i", local, "-frames:v", "1", "-update", "1", "-q:v", "3", still], 30_000);
  if (!fs.existsSync(still) || fs.statSync(still).size === 0) {
    // A clip shorter than a second: its first frame.
    await runFfmpeg(["-y", "-i", local, "-frames:v", "1", "-update", "1", "-q:v", "3", still], 30_000);
  }
  if (!fs.existsSync(still) || fs.statSync(still).size === 0) {
    fs.rmSync(still, { force: true });
    return null;
  }
  try {
    const img = await graph<{ images?: Record<string, { hash: string }> }>("POST", `${adAccountId}/adimages`, token, { bytes: fs.readFileSync(still).toString("base64") });
    const hash = img.images ? Object.values(img.images)[0]?.hash : undefined;
    if (!hash) throw new AdsError("Meta did not accept the video's thumbnail.");
    return hash;
  } finally {
    fs.rmSync(still, { force: true });
  }
}

/**
 * Videos from the library already sent to an ad account in this process,
 * by tenant, account and asset: a second ad with the same video (or a retry
 * after Meta was slow) reuses the upload instead of sending it again.
 */
const libraryVideoUploads = new Map<string, string>();

/** The library video's file and kind checked, before anything is sent to Meta. */
function libraryVideoFile(assetId: number): { name: string; file: string; filename: string; webm: boolean } {
  const asset = Number.isInteger(assetId) && assetId > 0 ? getLibraryAsset(assetId) : null;
  if (!asset) throw new AdsError(`Video #${assetId} is not in your library. Attach it in the chat or upload it in Content Studio.`);
  if (asset.kind !== "video") throw new AdsError(`#${assetId} in your library is not a video.`);
  const file = libraryFilePath(asset.filename);
  if (!fs.existsSync(file)) throw new AdsError(`The video "${asset.originalName ?? assetId}" is missing its file. Upload it again.`);
  const webm = asset.mimeType === "video/webm" || /\.webm$/i.test(asset.filename);
  return { name: asset.label || asset.originalName || `Video ${assetId}`, file, filename: asset.filename, webm };
}

/** Meta's host for video uploads in pieces. */
const VIDEO_GRAPH_BASE = GRAPH_BASE.replace("://graph.facebook.com", "://graph-video.facebook.com");

/**
 * Meta's resumable upload: start with the file size, send each piece Meta asks
 * for (read from disk one window at a time, never the whole file), then
 * finish. A piece that fails is sent once more. Returns the video id.
 */
async function uploadResumable(adAccountId: string, token: string, file: string, name: string): Promise<string> {
  const size = fs.statSync(file).size;
  const path_ = `${adAccountId}/advideos`;
  const start = await graphMultipart<{ upload_session_id?: string; video_id?: string; start_offset?: string; end_offset?: string }>(VIDEO_GRAPH_BASE, path_, token, { upload_phase: "start", file_size: String(size) });
  if (!start.upload_session_id || !start.video_id) throw new AdsError("Meta did not start the video upload.");
  const session = start.upload_session_id;
  let win = transferWindow(start, size);
  const fd = await fs.promises.open(file, "r");
  try {
    for (let pieces = 0; ; pieces++) {
      if ("error" in win) throw new AdsError(win.error);
      if (win.done) break;
      if (pieces > 20_000) throw new AdsError("The video upload did not finish.");
      const bytes = Buffer.alloc(win.end - win.start);
      await fd.read(bytes, 0, bytes.length, win.start);
      const fields = { upload_phase: "transfer", upload_session_id: session, start_offset: String(win.start) };
      const piece = { field: "video_file_chunk", name: `${name}.part`, bytes };
      let r: { start_offset?: string; end_offset?: string };
      try {
        r = await graphMultipart(VIDEO_GRAPH_BASE, path_, token, fields, piece);
      } catch (e) {
        if (!(e instanceof AdsError)) throw e;
        r = await graphMultipart(VIDEO_GRAPH_BASE, path_, token, fields, piece);
      }
      win = transferWindow(r, size);
    }
  } finally {
    await fd.close();
  }
  await graphMultipart(VIDEO_GRAPH_BASE, path_, token, { upload_phase: "finish", upload_session_id: session, title: name });
  return start.video_id;
}

/**
 * Send a video from the business's library to the ad account, wait for Meta
 * to process it, then give it a thumbnail: a still taken here, else Meta's
 * own preferred thumbnail. A small MP4 or MOV goes by a signed link Meta
 * fetches itself; a large one (RESUMABLE_MIN_BYTES) goes up in Meta's
 * resumable pieces, read from disk. WebM is turned into MP4 first.
 */
async function uploadLibraryVideo(adAccountId: string, token: string, assetId: number): Promise<VideoAsset> {
  const { name, file, filename, webm } = libraryVideoFile(assetId);
  const tenantId = getCurrentTenant().id;
  const key = `${tenantId}:${adAccountId}:${assetId}`;
  let videoId = libraryVideoUploads.get(key) ?? null;
  try {
    if (!videoId) {
      if (webm) {
        const mp4 = await transcodeToMp4(file);
        if (!mp4) throw new AdsError(`The WebM video "${name}" could not be turned into MP4 for Meta. Export it as MP4 and attach it again.`);
        try {
          videoId = await uploadResumable(adAccountId, token, mp4, name);
        } finally {
          fs.rmSync(mp4, { force: true });
        }
      } else if (fs.statSync(file).size >= RESUMABLE_MIN_BYTES) {
        videoId = await uploadResumable(adAccountId, token, file, name);
      } else {
        if (!renderTokensConfigured()) throw new AdsError("Video upload is not configured on the server (SOCIAL_TOKEN_SECRET or EMAIL_TOKEN_SECRET missing).");
        const signed = signRenderToken({ tenantId, filename: `lib-${filename}` }, 6 * 60 * 60 * 1000);
        const url = `${getAppBaseUrl()}/api/social/video/${encodeURIComponent(signed!)}`;
        videoId = (await graph<{ id: string }>("POST", `${adAccountId}/advideos`, token, { file_url: url, name })).id;
      }
      libraryVideoUploads.set(key, videoId);
    }
    await waitForVideo(videoId, token, name);
  } catch (e) {
    // Refused, failed or slow: the next try uploads afresh.
    libraryVideoUploads.delete(key);
    throw e;
  }
  const thumbnailHash = await uploadStill(adAccountId, token, file).catch(() => null);
  if (thumbnailHash) return { videoId, thumbnailHash };
  const thumbs = await graph<{ data?: Array<{ uri?: string; is_preferred?: boolean }> }>("GET", `${videoId}/thumbnails`, token, { fields: "uri,is_preferred" }).catch(() => ({ data: [] as Array<{ uri?: string; is_preferred?: boolean }> }));
  const pick = thumbs.data?.find((t) => t.is_preferred && t.uri) ?? thumbs.data?.find((t) => t.uri);
  if (!pick?.uri) throw new AdsError(`Meta has no thumbnail for the video "${name}" yet. Try again in a few minutes.`);
  return { videoId, thumbnailUrl: pick.uri };
}

/** Upload library photos (in order) to the ad account; their image hashes. */
async function uploadLibraryImages(adAccountId: string, token: string, assetIds: number[], cache: Map<string, string>): Promise<string[]> {
  const hashes: string[] = [];
  for (const id of assetIds.slice(0, 10)) {
    const key = `lib:${id}`;
    const hit = cache.get(key);
    if (hit) {
      hashes.push(hit);
      continue;
    }
    const asset = getLibraryAsset(id);
    if (!asset || asset.kind === "video" || asset.kind === "file") throw new AdsError(`Photo #${id} is no longer in your library. Pick another.`);
    const file = libraryFilePath(asset.filename);
    if (!fs.existsSync(file)) throw new AdsError(`Photo "${asset.originalName ?? id}" is missing its file. Upload it again.`);
    const r = await graph<{ images?: Record<string, { hash: string }> }>("POST", `${adAccountId}/adimages`, token, { bytes: fs.readFileSync(file).toString("base64") });
    const first = r.images ? Object.values(r.images)[0] : undefined;
    if (!first?.hash) throw new AdsError("Meta did not accept one of the photos.");
    cache.set(key, first.hash);
    hashes.push(first.hash);
  }
  return hashes;
}

// ── Drafts ────────────────────────────────────────────────────────────────

/** A marketing campaign id to save on an ad campaign: it must name a campaign. Null = not part of one. */
function checkMarketingCampaign(id: number | null | undefined): void {
  if (id == null) return;
  if (!Number.isInteger(id) || !getCampaign(id)) throw new AdsError("That marketing campaign was not found.");
}

/**
 * `marketingCampaignId`: the marketing campaign the ads are part of
 * (ad_campaigns.campaign_id). On an update, undefined keeps the saved one
 * and null clears it.
 */
/**
 * A Sales or Website leads plan with no conversion event chosen gets this
 * business's default: View content while Meta is not counting its checkout,
 * purchase or lead events (lib/facebook/capi.ts metaUncountedEvents). Meta
 * does not let a published ad set's event change, so it is set before launch.
 */
function withBusinessConversionDefault(spec: CampaignSpec): CampaignSpec {
  return withConversionDefault(spec, metaUncountedEvents(getCurrentTenant().id));
}

export function createAdDraft(input: { adAccountId: string; spec: CampaignSpec; createdBy: string; marketingCampaignId?: number | null }): AdCampaignRow {
  requireAdAccount(input.adAccountId);
  checkMarketingCampaign(input.marketingCampaignId);
  input = { ...input, spec: withBusinessConversionDefault(input.spec) };
  const row = db
    .insert(adCampaigns)
    .values({
      adAccountId: input.adAccountId,
      name: input.spec.name || "Untitled campaign",
      objective: input.spec.objective,
      status: "draft",
      spec: JSON.stringify(input.spec),
      createdBy: input.createdBy,
      campaignId: input.marketingCampaignId ?? null,
    })
    .returning()
    .get();
  return toRow(row);
}

export function updateAdDraft(id: number, input: { adAccountId?: string; spec: CampaignSpec; marketingCampaignId?: number | null }): AdCampaignRow {
  const current = getAdCampaign(id);
  if (!current) throw new AdsError("Campaign not found.");
  if (current.status !== "draft" && current.status !== "error") {
    throw new AdsError("This campaign is already on Meta. Change its budget or pause it instead of editing the plan.");
  }
  if (input.adAccountId) requireAdAccount(input.adAccountId);
  checkMarketingCampaign(input.marketingCampaignId);
  input = { ...input, spec: withBusinessConversionDefault(input.spec) };
  update(id, {
    ...(input.marketingCampaignId !== undefined ? { campaignId: input.marketingCampaignId } : {}),
    adAccountId: input.adAccountId ?? current.adAccountId,
    name: input.spec.name || current.name,
    objective: input.spec.objective,
    spec: JSON.stringify(input.spec),
    status: "draft",
    error: null,
  });
  return getAdCampaign(id)!;
}

export function deleteAdDraft(id: number): void {
  const current = getAdCampaign(id);
  if (!current) return;
  if (current.status !== "draft" && current.status !== "error") throw new AdsError("Only a draft can be deleted. Archive a launched campaign instead.");
  db.delete(adCampaigns).where(eq(adCampaigns.id, id)).run();
}

// ── Launch ────────────────────────────────────────────────────────────────

/**
 * Build the whole campaign on Meta, then switch it on. The campaign is created
 * PAUSED and only set ACTIVE after every ad set and ad exists, so a failure
 * half-way never spends: the half-built campaign is deleted and the row goes
 * to `error` with Meta's reason, ready to fix and launch again.
 */
type LaunchCaches = {
  images: Map<number, string[]>;
  libraryImages: Map<string, string>;
  adVideos: Map<number, { feed: VideoAsset; tall: VideoAsset }>;
};
const newCaches = (): LaunchCaches => ({ images: new Map(), libraryImages: new Map(), adVideos: new Map() });

/**
 * Create these ads on Meta inside one ad set: upload their pictures or
 * videos, build each creative (placement sizes, text options, or the plain
 * fallback), and record the new ad ids on `entry`. Shared by a full launch
 * and by adding a Content Studio ad to a campaign that is already running.
 */
async function createAdsInAdSet(
  c: {
    acct: string;
    token: string;
    page: { pageId: string; igUserId: string | null };
    spec: CampaignSpec;
    adSetId: string;
    leadFormId: string | null;
    entry: { adSetId: string; adIds: string[] };
    caches: LaunchCaches;
  },
  ads: AdSpec[],
): Promise<void> {
  const { acct, token, page, spec, adSetId, leadFormId, entry, caches } = c;
  for (const ad of ads) {
    // A Content Studio video ad: the square video in feeds, the 9:16 one
    // in Stories and Reels, text options carried along. If Meta will not
    // take the placement creative, the square video runs everywhere.
    if (ad.creative.source === "video") {
      const vids = await uploadAdVideos(acct, token, ad.creative.adCreativeId!, caches.adVideos);
      const vctx = { pageId: page.pageId, instagramUserId: page.igUserId, imageHashes: [], leadFormId };
      const createVideoAd = async (params: Record<string, unknown>) => {
        const creativeId = (await graph<{ id: string }>("POST", `${acct}/adcreatives`, token, { ...params, url_tags: AD_URL_TAGS })).id;
        entry.adIds.push((await graph<{ id: string }>("POST", `${acct}/ads`, token, { name: ad.name, adset_id: adSetId, creative: { creative_id: creativeId }, status: "ACTIVE" })).id);
      };
      try {
        await createVideoAd(buildPlacementVideoParams(spec, ad, vctx, vids));
      } catch (err) {
        if (!(err instanceof AdsError)) throw err;
        console.warn(`[ads] placement video refused for "${ad.name}", running the square video everywhere: ${err.message}`);
        await createVideoAd(buildSingleVideoParams(spec, ad, vctx, vids.feed));
      }
      continue;
    }
    // A video from the business's own library, run as uploaded everywhere,
    // with the same link, button, texts and url tags as an image ad.
    if (ad.creative.source === "library_video") {
      const vid = await uploadLibraryVideo(acct, token, Number(ad.creative.videoAssetId));
      const vctx = { pageId: page.pageId, instagramUserId: page.igUserId, imageHashes: [], leadFormId };
      const creativeId = (await graph<{ id: string }>("POST", `${acct}/adcreatives`, token, { ...buildSingleVideoParams(spec, ad, vctx, vid), url_tags: AD_URL_TAGS })).id;
      entry.adIds.push((await graph<{ id: string }>("POST", `${acct}/ads`, token, { name: ad.name, adset_id: adSetId, creative: { creative_id: creativeId }, status: "ACTIVE" })).id);
      continue;
    }
    const hashes =
      ad.creative.source === "library"
        ? await uploadLibraryImages(acct, token, ad.creative.imageAssetIds ?? [], caches.libraryImages)
        : await uploadDesignImages(acct, token, ad.creative.designId, caches.images);
    const ctxFor = (imageHashes: string[]) => ({ pageId: page.pageId, instagramUserId: page.igUserId, imageHashes, leadFormId });
    // Which images this ad uses: a single-image ad its first, a carousel or
    // image options all of them.
    // (Several library photos are always used: a carousel unless "Let Meta
    // choose" is on. A design's own format decides for its slides.)
    const multi = ad.creative.source === "library" ? hashes.length > 1 : ad.creative.format !== "single";
    const adHashes = multi ? hashes : hashes.slice(0, 1);
    const createAd = async (name: string, params: Record<string, unknown>) => {
      // Every ad link carries the campaign and ad ids (AD_URL_TAGS), so a lead
      // or a sale it brings is matched back to it.
      const creativeId = (await graph<{ id: string }>("POST", `${acct}/adcreatives`, token, { ...params, url_tags: AD_URL_TAGS })).id;
      entry.adIds.push((await graph<{ id: string }>("POST", `${acct}/ads`, token, { name, adset_id: adSetId, creative: { creative_id: creativeId }, status: "ACTIVE" })).id);
    };

    // A version of a Content Studio ad: its feed image in feeds and its
    // 9:16 image in Stories and Reels. Falls through to the plain ad below
    // if Meta refuses it.
    const sizes = ad.creative.source !== "library" && ad.creative.format === "single" ? adVersionSizes(ad.creative.designId) : null;
    const feedAt = sizes ? sizes.findIndex((z) => z === "4:5") : -1;
    const tallAt = sizes ? sizes.indexOf("9:16") : -1;
    if (sizes && feedAt >= 0 && tallAt >= 0 && hashes[feedAt] && hashes[tallAt]) {
      try {
        await createAd(ad.name, buildPlacementImageParams(spec, ad, ctxFor([hashes[feedAt]]), { feed: hashes[feedAt], tall: hashes[tallAt] }));
        continue;
      } catch (err) {
        if (!(err instanceof AdsError)) throw err;
        console.warn(`[ads] placement images refused for "${ad.name}", using the feed image everywhere: ${err.message}`);
      }
    }

    if (!hasVariants(ad.creative, adHashes.length)) {
      await createAd(ad.name, buildCreativeParams(spec, ad, ctxFor(adHashes)));
      continue;
    }
    // Text options / image options: one creative that lists them, as Ads
    // Manager does. Meta does not take this for every kind of ad (its docs
    // say nothing of lead forms), so if it refuses, the same choices go out
    // as separate ads that Meta tests against each other.
    try {
      await createAd(ad.name, buildAssetFeedCreativeParams(spec, ad, ctxFor(adHashes)));
    } catch (err) {
      if (!(err instanceof AdsError)) throw err;
      console.warn(`[ads] text/image options refused for "${ad.name}", sending as separate ads: ${err.message}`);
      for (const v of splitVariants(ad, adHashes)) await createAd(v.ad.name, buildCreativeParams(spec, v.ad, ctxFor(v.imageHashes)));
    }
    }
}

// ── Retargeting and exclusion audiences ───────────────────────────────────

/** A saved Meta audience for this business and ad account, or a new one made by `create`. */
async function savedOrCreateAudience(tenantId: number, acct: string, kind: string, create: () => Promise<string>): Promise<string> {
  const row = controlSqlite
    .prepare("SELECT audience_id FROM meta_audiences WHERE tenant_id = ? AND ad_account_id = ? AND kind = ?")
    .get(tenantId, acct, kind) as { audience_id: string } | undefined;
  if (row) return row.audience_id;
  const id = await create();
  controlSqlite
    .prepare("INSERT OR REPLACE INTO meta_audiences (tenant_id, ad_account_id, kind, audience_id, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(tenantId, acct, kind, id, Date.now());
  return id;
}

/**
 * Upload the business's clients to its "existing clients" audience: email
 * and phone, normalised and SHA-256 hashed (Meta matches hashes; nothing
 * readable leaves us). Re-sent at each launch so new clients are covered.
 */
async function uploadClientsToAudience(audienceId: string, token: string): Promise<number> {
  const rows = db.select({ email: clients.email, phone: clients.phone }).from(clients).all();
  const emails = [...new Set(rows.map((r) => normEmail(r.email)).filter((e): e is string => Boolean(e)))].map((e) => [sha256(e)]);
  const phones = [...new Set(rows.map((r) => normPhone(r.phone)).filter((p): p is string => Boolean(p)))].map((p) => [sha256(p)]);
  for (const [schema, data] of [["EMAIL_SHA256", emails], ["PHONE_SHA256", phones]] as const) {
    for (let i = 0; i < data.length; i += 5000) {
      await graph("POST", `${audienceId}/users`, token, { payload: { schema, data: data.slice(i, i + 5000) } });
    }
  }
  return emails.length + phones.length;
}

/**
 * Resolve each ad set's retargeting and "leave out existing clients" into
 * Meta audience ids, carried on the plan so every later targeting update
 * keeps them (buildTargeting reads them). Pixel audiences: who viewed an
 * offer or started a checkout in the last 30 days, minus buyers.
 */
async function resolveAudiences(spec: CampaignSpec, acct: string, token: string, pixelId: string | null): Promise<CampaignSpec> {
  const tenantId = getCurrentTenant().id;
  const retargets = [...new Set(spec.adSets.map((s) => s.audience.retarget).filter((r): r is Retarget => Boolean(r)))];
  const needClients = spec.adSets.some((s) => s.audience.excludeClients);
  if (!retargets.length && !needClients) return spec;
  const ids: Record<string, string> = {};
  for (const r of retargets) {
    if (!pixelId) throw new AdsError("Retargeting uses your Meta Pixel. Add it to your website first: Website, Domains, Tracking.");
    ids[r] = await savedOrCreateAudience(tenantId, acct, `retarget:${r}:${pixelId}`, async () =>
      (await graph<{ id: string }>("POST", `${acct}/customaudiences`, token, {
        name: `AdonisAgent: ${RETARGET_LABEL[r]} (30 days)`,
        description: "Made by AdonisAgent for retargeting. Do not delete while campaigns use it.",
        rule: websiteAudienceRule(pixelId, r),
        prefill: true,
      })).id,
    );
  }
  if (needClients) {
    ids.clients = await savedOrCreateAudience(tenantId, acct, "clients", async () =>
      (await graph<{ id: string }>("POST", `${acct}/customaudiences`, token, {
        name: "AdonisAgent: existing clients",
        description: "The business's clients, hashed. Used to leave them out of ads.",
        subtype: "CUSTOM",
        customer_file_source: "USER_PROVIDED_ONLY",
      })).id,
    );
    await uploadClientsToAudience(ids.clients, token);
  }
  return {
    ...spec,
    adSets: spec.adSets.map((s) => ({
      ...s,
      audience: {
        ...s.audience,
        customAudienceIds: s.audience.retarget ? [ids[s.audience.retarget]] : undefined,
        excludedAudienceIds: s.audience.excludeClients ? [ids.clients] : undefined,
      },
    })),
  };
}

export async function launchAdCampaign(id: number): Promise<AdCampaignRow> {
  const current = getAdCampaign(id);
  if (!current) throw new AdsError("Campaign not found.");
  if (current.status !== "draft" && current.status !== "error") throw new AdsError("This campaign has already been launched.");
  const errors = validateSpec(current.spec);
  if (errors.length) throw new AdsError(errors.join(" "));

  const token = requireToken();
  requireAdAccount(current.adAccountId);
  const page = adsPage();
  let spec = withBusinessConversionDefault(current.spec);
  const acct = current.adAccountId;
  requirePlacementPossible(spec, page);
  // Sales and website-lead ads are measured by the business's Pixel.
  const pixelId = PIXEL_OBJECTIVES.has(spec.objective) ? pixelFor(getCurrentTenant().id)?.pixelId ?? null : null;
  if (PIXEL_OBJECTIVES.has(spec.objective) && !pixelId) {
    throw new AdsError("Sales and website-lead ads are measured by your Meta Pixel. Add it to your website first: Website, Domains, Tracking.");
  }
  // Retargeting / exclusion audiences, resolved to ids and kept on the plan.
  spec = await resolveAudiences(spec, acct, token, pixelId ?? pixelFor(getCurrentTenant().id)?.pixelId ?? null);
  update(id, { spec: JSON.stringify(spec) });

  update(id, { status: "launching", error: null, pageId: page.pageId });
  const ids: MetaIds = { adSets: [] };
  try {
    ids.campaignId = (await graph<{ id: string }>("POST", `${acct}/campaigns`, token, buildCampaignParams(spec))).id;
    update(id, { metaIds: JSON.stringify(ids) });

    if (spec.objective === "leads" && spec.leadForm) {
      ids.leadFormId = spec.leadForm.existingFormId
        ? spec.leadForm.existingFormId
        : (await graph<{ id: string }>("POST", `${page.pageId}/leadgen_forms`, page.pageToken, buildLeadFormParams(spec.leadForm))).id;
    }

    // EU DSA names: Meta checks them against what the ad account has
    // registered (its default beneficiary/payer, or its recommendations); a
    // free-typed Page name was refused (blame dsa_beneficiary).
    const dsa = await dsaNames(acct, token, page.pageName ?? getBusinessProfile().businessName);
    const caches = newCaches();
    for (const set of spec.adSets) {
      const adSetId = (await graph<{ id: string }>("POST", `${acct}/adsets`, token, buildAdSetParams(spec, set, { campaignId: ids.campaignId, pageId: page.pageId, advertiser: dsa.beneficiary, payor: dsa.payor, pixelId }))).id;
      const entry = { adSetId, adIds: [] as string[] };
      ids.adSets!.push(entry);
      await createAdsInAdSet({ acct, token, page, spec, adSetId, leadFormId: ids.leadFormId ?? null, entry, caches }, set.ads);
      update(id, { metaIds: JSON.stringify(ids) });
    }

    await graph("POST", ids.campaignId, token, { status: "ACTIVE" });
    // Every new ad starts in Meta's review: say so now, before any refresh. insightsAt stays
    // empty, so the campaign page pulls the real numbers as soon as it opens.
    const firstLook: AdInsights = { spend: 0, impressions: 0, reach: 0, clicks: 0, results: 0, resultLabel: RESULT_ACTION[current.objective].label, costPerResult: null, adSets: [], reviewState: "in_review" };
    update(id, { status: "active", metaIds: JSON.stringify(ids), launchedAt: new Date(), error: null, insights: JSON.stringify(firstLook) });
    await logActivity("ads.launched", `Ad campaign "${current.name}" launched`, { adCampaignId: id });
    return getAdCampaign(id)!;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Launch failed.";
    if (ids.campaignId) {
      // Deleting the campaign removes its ad sets and ads with it. Best-effort:
      // it was never switched on, so nothing has spent either way.
      await graph("DELETE", ids.campaignId, token).catch(() => undefined);
    }
    update(id, { status: "error", error: message, metaIds: null });
    throw new AdsError(message);
  }
}

/**
 * Add ads to one ad set of an existing campaign. A draft just gains them in
 * its plan. A campaign already on Meta gets them created inside that ad set
 * straight away (spending from its existing budget), through the same path a
 * launch uses, and its plan and Meta ids are updated to match.
 */
export async function addAdsToCampaign(id: number, adSetIndex: number, ads: AdSpec[]): Promise<AdCampaignRow> {
  const current = getAdCampaign(id);
  if (!current) throw new AdsError("Campaign not found.");
  const set = current.spec.adSets[adSetIndex];
  if (!set) throw new AdsError("That ad set is not in this campaign.");
  if (ads.length === 0) throw new AdsError("There is nothing to add.");
  const names = new Set(set.ads.map((a) => a.name));
  const fresh = ads.map((a) => {
    let name = a.name;
    for (let n = 2; names.has(name); n++) name = `${a.name} (${n})`;
    names.add(name);
    return { ...a, name };
  });
  const spec: CampaignSpec = {
    ...current.spec,
    adSets: current.spec.adSets.map((s, i) => (i === adSetIndex ? { ...s, ads: [...s.ads, ...fresh] } : s)),
  };
  const errors = validateSpec(spec);
  if (errors.length) throw new AdsError(errors.join(" "));

  if (current.status === "draft" || current.status === "error") {
    return updateAdDraft(id, { spec });
  }
  if (current.status !== "active" && current.status !== "paused") {
    throw new AdsError("This campaign cannot take new ads right now.");
  }
  const ids = current.metaIds;
  const entry = ids.adSets?.[adSetIndex];
  if (!ids.campaignId || !entry) throw new AdsError("This campaign's ad set could not be found on Meta.");
  const token = requireToken();
  requireAdAccount(current.adAccountId);
  const page = adsPage();
  requirePlacementPossible(spec, page);
  await createAdsInAdSet(
    { acct: current.adAccountId, token, page, spec, adSetId: entry.adSetId, leadFormId: ids.leadFormId ?? null, entry, caches: newCaches() },
    fresh,
  );
  update(id, { spec: JSON.stringify(spec), metaIds: JSON.stringify(ids) });
  await logActivity("ads.added", `Added ${fresh.length} ad${fresh.length === 1 ? "" : "s"} to "${current.name}"`, { adCampaignId: id });
  return getAdCampaign(id)!;
}

// ── Running campaigns ─────────────────────────────────────────────────────

function launched(id: number): AdCampaignRow & { metaIds: Required<Pick<MetaIds, "campaignId">> & MetaIds } {
  const c = getAdCampaign(id);
  if (!c) throw new AdsError("Campaign not found.");
  if (!c.metaIds.campaignId) throw new AdsError("This campaign has not been launched.");
  return c as AdCampaignRow & { metaIds: Required<Pick<MetaIds, "campaignId">> & MetaIds };
}

export async function setAdCampaignStatus(id: number, status: "active" | "paused" | "archived"): Promise<AdCampaignRow> {
  const c = launched(id);
  const meta = status === "active" ? "ACTIVE" : status === "paused" ? "PAUSED" : "ARCHIVED";
  await graph("POST", c.metaIds.campaignId, requireToken(), { status: meta });
  update(id, { status });
  await logActivity(`ads.${status}`, `Ad campaign "${c.name}" ${status === "active" ? "resumed" : status}`, { adCampaignId: id });
  return getAdCampaign(id)!;
}

/**
 * Where a campaign's ads show: Facebook and Instagram, Facebook only, or
 * Instagram only. A draft just changes its plan. On a campaign already on Meta
 * every ad set's targeting is sent again with the new platform (Meta replaces
 * targeting whole, so it is rebuilt from the stored audience).
 */
export async function setAdCampaignPlatforms(id: number, platforms: Platforms): Promise<AdCampaignRow> {
  if (!(PLATFORMS as readonly string[]).includes(platforms)) throw new AdsError("Pick Facebook and Instagram, Facebook only, or Instagram only.");
  const current = getAdCampaign(id);
  if (!current) throw new AdsError("Campaign not found.");
  const spec: CampaignSpec = { ...current.spec, platforms };
  const problems = placementProblems(spec);
  if (problems.length) throw new AdsError(problems.join(" "));
  if (current.status === "draft" || current.status === "error") return updateAdDraft(id, { spec });
  if (current.status !== "active" && current.status !== "paused") throw new AdsError("This campaign has been archived.");
  const c = launched(id);
  const page = adsPage();
  requirePlacementPossible(spec, page);
  const token = requireToken();
  for (const [i, entry] of (c.metaIds.adSets ?? []).entries()) {
    const set = spec.adSets[i];
    if (!set) continue;
    await graph("POST", entry.adSetId, token, { targeting: buildTargeting(set.audience, platforms) });
  }
  update(id, { spec: JSON.stringify(spec) });
  await logActivity("ads.placements", `Ad campaign "${current.name}" now shows on ${PLATFORM_LABEL[platforms]}`, { adCampaignId: id });
  return getAdCampaign(id)!;
}

/** Change one ad set's daily budget (major units) on Meta and in the plan. */
export async function setAdSetBudget(id: number, adSetIndex: number, dailyBudget: number): Promise<AdCampaignRow> {
  const c = launched(id);
  const entry = c.metaIds.adSets?.[adSetIndex];
  const set = c.spec.adSets[adSetIndex];
  if (usesCampaignBudget(c.spec)) throw new AdsError("This campaign shares one budget across its ad sets. Change the campaign budget instead.");
  if (!entry || !set) throw new AdsError("No such ad set.");
  if (!(dailyBudget >= 1 && dailyBudget <= 1000)) throw new AdsError("The daily budget must be between 1 and 1000.");
  await graph("POST", entry.adSetId, requireToken(), { daily_budget: toMinorUnits(dailyBudget) });
  set.dailyBudget = dailyBudget;
  update(id, { spec: JSON.stringify(c.spec) });
  await logActivity("ads.budget", `Ad set "${set.name}" budget set to ${dailyBudget} a day`, { adCampaignId: id });
  return getAdCampaign(id)!;
}

/** Change a launched campaign's shared daily budget (major units) on Meta and in the plan. */
export async function setCampaignBudget(id: number, dailyBudget: number): Promise<AdCampaignRow> {
  const c = launched(id);
  if (!usesCampaignBudget(c.spec)) throw new AdsError("This campaign has a budget on each ad set. Change an ad set's budget instead.");
  const cap = 1000 * Math.max(1, c.spec.adSets.length);
  if (!(dailyBudget >= 1 && dailyBudget <= cap)) throw new AdsError(`The campaign budget must be between 1 and ${cap}.`);
  await graph("POST", c.metaIds.campaignId, requireToken(), { daily_budget: toMinorUnits(dailyBudget) });
  c.spec.campaignBudget = dailyBudget;
  update(id, { spec: JSON.stringify(c.spec) });
  await logActivity("ads.budget", `Campaign "${c.name}" budget set to ${dailyBudget} a day`, { adCampaignId: id });
  return getAdCampaign(id)!;
}

// ── Single ads, ad sets and campaigns, by Meta id ─────────────────────────
//
// Adonis can pause, resume or delete any one ad, ad set or campaign on the
// business's ad account, and move ad set end dates. Objects are named by
// Meta id, so this covers campaigns made in Meta Ads Manager too; every id is
// checked against the connected ad accounts first (all or nothing). Where the
// object is in an AdonisAgent campaign, the saved plan is kept in step.

type MetaAdSetRow = { id: string; name?: string; status?: string; effective_status?: string; daily_budget?: string; start_time?: string; end_time?: string };
type MetaAdRow = { id: string; name?: string; status?: string; effective_status?: string; adset_id?: string };
type MetaAdInsightRow = { ad_id?: string; spend?: string; impressions?: string; inline_link_clicks?: string; actions?: Array<{ action_type: string; value: string }> };

export interface LiveCampaignAds {
  adonisCampaignId: number | null;
  metaCampaignId: string;
  name: string;
  status: string;
  objective: string | null;
  resultLabel: string;
  adSets: Array<{
    metaAdSetId: string;
    adSetIndex: number | null;
    name: string;
    status: string;
    dailyBudget: number | null;
    startsAt: string | null;
    endsAt: string | null;
    ads: Array<{ metaAdId: string; name: string; status: string; spend: number; impressions: number; linkClicks: number; results: number }>;
  }>;
}

function connectedAdAccountIds(): string[] {
  return listAdAccounts(getCurrentTenant().id).map((a) => a.adAccountId);
}

/** The AdonisAgent campaign (if any) that holds this Meta campaign. */
function rowForMetaCampaign(metaCampaignId: string): AdCampaignRow | null {
  return listAdCampaigns().find((c) => c.metaIds.campaignId === metaCampaignId) ?? null;
}

/** Every ad set and ad in one campaign, live from Meta, with lifetime numbers per ad. Read-only. */
export async function listCampaignAdsLive(ref: { campaignId?: number; metaCampaignId?: string }): Promise<LiveCampaignAds> {
  const token = requireToken();
  let metaCampaignId = ref.metaCampaignId ? String(ref.metaCampaignId).trim() : "";
  let row: AdCampaignRow | null = null;
  if (ref.campaignId) {
    row = launched(Number(ref.campaignId));
    metaCampaignId = row.metaIds.campaignId!;
  }
  if (!/^\d{3,30}$/.test(metaCampaignId)) throw new AdsError("Give campaignId (an AdonisAgent campaign) or metaCampaignId (from get_ad_account_performance).");
  const camp = await graph<{ id: string; name?: string; objective?: string; account_id?: string; effective_status?: string }>("GET", metaCampaignId, token, { fields: "id,name,objective,account_id,effective_status" });
  if (!connectedAdAccountIds().some((a) => sameAdAccount(a, camp.account_id))) throw new AdsError("That campaign is not on this business's ad account.");
  row ??= rowForMetaCampaign(metaCampaignId);
  const [sets, ads, insights] = await Promise.all([
    graph<{ data?: MetaAdSetRow[] }>("GET", `${metaCampaignId}/adsets`, token, { fields: "id,name,status,effective_status,daily_budget,start_time,end_time", limit: "100" }),
    graph<{ data?: MetaAdRow[] }>("GET", `${metaCampaignId}/ads`, token, { fields: "id,name,status,effective_status,adset_id", limit: "300" }),
    graph<{ data?: MetaAdInsightRow[] }>("GET", `${metaCampaignId}/insights`, token, { fields: "ad_id,spend,impressions,inline_link_clicks,actions", level: "ad", date_preset: "maximum", limit: "300" }).catch(() => ({ data: [] as MetaAdInsightRow[] })),
  ]);
  const byAd = new Map((insights.data ?? []).map((r) => [String(r.ad_id ?? ""), r]));
  const kind = resultKindFor(camp.objective);
  const resultsOfAd = (r: MetaAdInsightRow | undefined): number => {
    if (!r) return 0;
    const k = resultKindFor(camp.objective, r.actions);
    return k === "reach" ? Number(r.impressions ?? 0) || 0 : actionCount(r.actions, k);
  };
  return {
    adonisCampaignId: row?.id ?? null,
    metaCampaignId,
    name: camp.name ?? row?.name ?? metaCampaignId,
    status: statusWord(camp.effective_status),
    objective: camp.objective ?? null,
    resultLabel: kind === "reach" ? "Impressions" : RESULT_LABEL[kind],
    adSets: (sets.data ?? []).map((s) => {
      const idx = row ? adSetIndexOf(row.metaIds, s.id) : -1;
      return {
        metaAdSetId: s.id,
        adSetIndex: idx >= 0 ? idx : null,
        name: s.name ?? s.id,
        status: statusWord(s.effective_status ?? s.status),
        dailyBudget: s.daily_budget ? Number(s.daily_budget) / 100 : null,
        startsAt: s.start_time ?? null,
        endsAt: s.end_time ?? null,
        ads: (ads.data ?? [])
          .filter((a) => a.adset_id === s.id)
          .map((a) => {
            const r = byAd.get(a.id);
            return {
              metaAdId: a.id,
              name: a.name ?? a.id,
              status: statusWord(a.effective_status ?? a.status),
              spend: Number(r?.spend ?? 0) || 0,
              impressions: Number(r?.impressions ?? 0) || 0,
              linkClicks: Number(r?.inline_link_clicks ?? 0) || 0,
              results: resultsOfAd(r),
            };
          }),
      };
    }),
  };
}

/** Ask Meta what each id is and whose it is, then check them all before anything changes. */
async function checkedObjects(level: MetaLevel, ids: string[], token: string): Promise<MetaObjectInfo[]> {
  const infos = await Promise.all(
    ids.map(async (id) => {
      try {
        // Each list names a field only that kind of object has (objective,
        // optimization_goal, adset_id), so Meta refuses an id of another kind.
        const fields = level === "campaign" ? "id,name,account_id,objective" : level === "ad_set" ? "id,name,account_id,campaign_id,optimization_goal" : "id,name,account_id,campaign_id,adset_id";
        const r = await graph<{ id: string; name?: string; account_id?: string; campaign_id?: string; adset_id?: string }>("GET", id, token, { fields });
        return { id: r.id, name: r.name ?? id, accountId: r.account_id ?? null, campaignId: r.campaign_id ?? null, adSetId: r.adset_id ?? null } satisfies MetaObjectInfo;
      } catch {
        return null;
      }
    }),
  );
  const ok = checkOwnership(level, infos, ids, connectedAdAccountIds());
  if (!ok.ok) throw new AdsError(ok.error);
  return infos as MetaObjectInfo[];
}

/**
 * Link a Meta campaign on the business's ad account to a marketing campaign
 * (null unlinks), so its lead-form leads and spend count there. Works for
 * campaigns made in Meta Ads Manager too. Changes nothing on Meta.
 */
export async function linkMetaCampaign(
  metaCampaignId: string,
  marketingCampaignId: number | null,
): Promise<{ metaCampaignId: string; name: string; campaign: { id: number; name: string } | null }> {
  const ids = cleanMetaIds([metaCampaignId]);
  if (!ids.ok) throw new AdsError(ids.error);
  checkMarketingCampaign(marketingCampaignId);
  const campaign = marketingCampaignId == null ? null : getCampaign(marketingCampaignId)!;
  const [info] = await checkedObjects("campaign", ids.ids, requireToken());
  writeMetaCampaignLink(info.id, campaign?.id ?? null);
  await logActivity(
    "ads.campaign.link",
    (campaign ? `Meta campaign "${info.name}" linked to "${campaign.name}"` : `Meta campaign "${info.name}" unlinked from its campaign`).slice(0, 500),
    { metaCampaignId: info.id, campaignId: campaign?.id ?? null },
  );
  return { metaCampaignId: info.id, name: info.name, campaign: campaign ? { id: campaign.id, name: campaign.name } : null };
}

/** The marketing campaign an AdonisAgent ad campaign is part of, at any status (null = none). */
export function setAdCampaignMarketingCampaign(id: number, marketingCampaignId: number | null): AdCampaignRow {
  const current = getAdCampaign(id);
  if (!current) throw new AdsError("Campaign not found.");
  checkMarketingCampaign(marketingCampaignId);
  if (current.metaIds.campaignId) writeMetaCampaignLink(current.metaIds.campaignId, marketingCampaignId);
  else update(id, { campaignId: marketingCampaignId });
  return getAdCampaign(id)!;
}

export interface StatusChangeResult {
  done: Array<{ id: string; name: string }>;
  failed: Array<{ id: string; name: string; error: string }>;
}

/**
 * Pause, resume or delete ads, ad sets or campaigns by Meta id. Resuming
 * starts spending again; deleting cannot be undone on Meta. An AdonisAgent
 * campaign's saved plan follows: a deleted ad or ad set leaves the plan (the
 * ad set has room again), and a campaign's own status is updated.
 */
export async function setMetaStatus(level: MetaLevel, ids: string[], change: MetaStatusChange): Promise<StatusChangeResult> {
  const token = requireToken();
  const infos = await checkedObjects(level, ids, token);
  const result: StatusChangeResult = { done: [], failed: [] };
  for (const info of infos) {
    try {
      await graph("POST", info.id, token, { status: META_STATUS[change] });
      result.done.push({ id: info.id, name: info.name });
    } catch (e) {
      result.failed.push({ id: info.id, name: info.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Keep AdonisAgent's saved campaigns in step with what changed.
  const doneIds = new Set(result.done.map((d) => d.id));
  for (const info of infos.filter((i) => doneIds.has(i.id))) {
    if (level === "campaign") {
      const row = rowForMetaCampaign(info.id);
      if (row) update(row.id, { status: change === "active" ? "active" : change === "paused" ? "paused" : "archived" });
      continue;
    }
    if (change !== "deleted" || !info.campaignId) continue;
    const row = rowForMetaCampaign(info.campaignId);
    if (!row) continue;
    const next = level === "ad" ? dropAd(row.spec, row.metaIds, info.id) : dropAdSet(row.spec, row.metaIds, info.id);
    if (next) update(row.id, { spec: JSON.stringify(next.spec), metaIds: JSON.stringify(next.metaIds) });
  }
  const what = level === "ad_set" ? "ad set" : level;
  const verb = change === "active" ? "resumed" : change;
  if (result.done.length) {
    await logActivity(`ads.${level}.${change}`, `${result.done.length} ${what}${result.done.length === 1 ? "" : "s"} ${verb}: ${result.done.map((d) => `"${d.name}"`).join(", ")}`.slice(0, 500), { metaIds: result.done.map((d) => d.id) });
  }
  return result;
}

/** Move the end date of ad sets on Meta (and in the saved plan, for AdonisAgent campaigns). */
export async function setAdSetsEndDate(adSetIds: string[], endAt: string): Promise<StatusChangeResult & { endsAt: string }> {
  const token = requireToken();
  const infos = await checkedObjects("ad_set", adSetIds, token);
  const first = checkEndDate(endAt, Date.now());
  if (!first.ok) throw new AdsError(first.error);
  const result: StatusChangeResult = { done: [], failed: [] };
  for (const info of infos) {
    try {
      const cur = await graph<{ start_time?: string }>("GET", info.id, token, { fields: "start_time" });
      const ok = checkEndDate(endAt, Date.now(), cur.start_time ?? null);
      if (!ok.ok) throw new AdsError(ok.error);
      await graph("POST", info.id, token, { end_time: ok.iso });
      result.done.push({ id: info.id, name: info.name });
    } catch (e) {
      result.failed.push({ id: info.id, name: info.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const doneIds = new Set(result.done.map((d) => d.id));
  for (const info of infos.filter((i) => doneIds.has(i.id) && i.campaignId)) {
    const row = rowForMetaCampaign(info.campaignId!);
    const idx = row ? adSetIndexOf(row.metaIds, info.id) : -1;
    if (!row || idx < 0 || !row.spec.adSets[idx]) continue;
    row.spec.adSets[idx].endAt = first.iso;
    update(row.id, { spec: JSON.stringify(row.spec) });
  }
  if (result.done.length) {
    await logActivity("ads.ad_set.end_date", `End date moved to ${first.iso.slice(0, 10)} on ${result.done.map((d) => `"${d.name}"`).join(", ")}`.slice(0, 500), { metaIds: result.done.map((d) => d.id) });
  }
  return { ...result, endsAt: first.iso };
}

export interface OptimisationChangeResult {
  done: Array<{ id: string; name: string; from: string; to: string }>;
  failed: Array<{ id: string; name: string; error: string }>;
}

/**
 * Change what ad sets optimise for on Meta, by their Meta ids (any campaign
 * on the business's ad account, Ads Manager ones too). Ownership is checked
 * first, all or nothing. A pixel event keeps the ad set's promoted_object
 * (pixel_id, smart_pse_enabled, ...) and swaps only custom_event_type; landing
 * page views and link clicks are optimisation goals Meta allows for some
 * objectives only, and its refusal is passed on as it is. Budgets and ads are
 * not touched; Meta re-learns. When every ad set of an AdonisAgent Sales
 * campaign moves to one of its conversion events, the saved plan follows.
 */
export async function setAdSetsOptimisation(adSetIds: string[], target: AdSetOptimisation): Promise<OptimisationChangeResult> {
  const token = requireToken();
  const infos = await checkedObjects("ad_set", adSetIds, token);
  const fallbackPixel = pixelFor(getCurrentTenant().id)?.pixelId ?? null;
  const to = AD_SET_OPTIMISATION_LABEL[target];
  const result: OptimisationChangeResult = { done: [], failed: [] };
  for (const info of infos) {
    try {
      const cur = await graph<{ optimization_goal?: string; promoted_object?: Record<string, unknown>; status?: string; effective_status?: string }>("GET", info.id, token, {
        fields: "optimization_goal,promoted_object,status,effective_status",
      });
      // Meta refuses to change a published ad set's event ("You can't edit
      // your pixel, conversion event ... after the ad set is published"), so
      // it is refused here, before any write, with the way forward.
      if (isPublishedAdSet(cur)) throw new AdsError(PUBLISHED_OPTIMISATION_REFUSAL);
      const stats = await graph<{ data?: Array<{ impressions?: string }> }>("GET", `${info.id}/insights`, token, { fields: "impressions", date_preset: "maximum" });
      if (isPublishedAdSet({ ...cur, impressions: Number(stats.data?.[0]?.impressions ?? 0) })) throw new AdsError(PUBLISHED_OPTIMISATION_REFUSAL);
      const p = optimisationParams(target, cur.promoted_object ?? null, fallbackPixel);
      if (!p.ok) throw new AdsError(p.error);
      await graph("POST", info.id, token, p.params);
      result.done.push({ id: info.id, name: info.name, from: describeOptimisation(cur.optimization_goal, cur.promoted_object), to });
    } catch (e) {
      result.failed.push({ id: info.id, name: info.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (result.done.length === 0 && result.failed.length) {
    const msgs = [...new Set(result.failed.map((f) => f.error))];
    throw new AdsError(msgs.join(" "));
  }
  // An AdonisAgent Sales campaign stores one conversion event for the whole
  // campaign: it follows only when every ad set in its plan moved.
  const event = PIXEL_EVENT_OF[target];
  const doneIds = new Set(result.done.map((d) => d.id));
  const campaignIds = [...new Set(infos.filter((i) => doneIds.has(i.id) && i.campaignId).map((i) => i.campaignId!))];
  for (const metaCampaignId of campaignIds) {
    const row = rowForMetaCampaign(metaCampaignId);
    if (!row || row.spec.objective !== "sales" || !event || !(CONVERSION_EVENTS as readonly string[]).includes(event)) continue;
    const planSets = (row.metaIds.adSets ?? []).map((s) => s.adSetId).filter(Boolean);
    if (planSets.length === 0 || !planSets.every((id) => doneIds.has(id))) continue;
    update(row.id, { spec: JSON.stringify({ ...row.spec, conversionEvent: event as ConversionEvent }) });
  }
  if (result.done.length) {
    await logActivity(
      "ads.ad_set.optimisation",
      `Optimising for ${to} on ${result.done.map((d) => `"${d.name}" (was ${d.from})`).join(", ")}`.slice(0, 500),
      { metaIds: result.done.map((d) => d.id), event: target },
    );
  }
  return result;
}

export interface AddVideoToAdSetInput {
  /** The Meta ad set the new ad goes in (any campaign on the business's ad account, Ads Manager ones too). */
  adSetId: string;
  /** The video in the Content Studio library. */
  videoAssetId: number;
  /** The new ad's name. */
  name: string;
  /** An ad (Meta id) in the same campaign whose link, button, texts and url tags the new ad copies. */
  copyFromAdId?: string | null;
  /** Anything given here replaces what is copied. */
  primaryText?: string | null;
  headline?: string | null;
  description?: string | null;
  linkUrl?: string | null;
  cta?: string | null;
}

export interface AddVideoToAdSetResult {
  adId: string;
  adSetId: string;
  adSetName: string;
  copiedFrom: { id: string; name: string } | null;
  /** The AdonisAgent campaign whose plan gained the ad, when the ad set is in one. */
  adonisCampaignId: number | null;
  /** An ad of this name was already in the ad set, so nothing new was made. */
  alreadyThere?: boolean;
}

/**
 * Add a video ad from the library to an ad set by its Meta id. Works for
 * campaigns made in Meta Ads Manager as well as AdonisAgent ones: the ad set
 * (and the ad copied from) are checked against the connected ad accounts
 * before anything is sent. "Like the existing ones": the link, button (its
 * lead form or Messenger destination too), main text, headline, description,
 * url tags and Pixel tracking are copied from `copyFromAdId`, with the video
 * swapped in. The ad is created ACTIVE inside the ad set and spends from its
 * existing budget once Meta approves it.
 */
/**
 * Runs in flight, by business, ad set and ad name: a second approval of the
 * same card while the first is still uploading waits for the first and gets
 * its answer, so it cannot make a second ad. Once done, the name check on
 * Meta (an ad of that name already in the ad set) covers later repeats.
 */
const videoAdsInFlight = new Map<string, Promise<AddVideoToAdSetResult>>();

export function addLibraryVideoAdToAdSet(input: AddVideoToAdSetInput): Promise<AddVideoToAdSetResult> {
  const key = `${getCurrentTenant().id}:${String(input.adSetId ?? "").trim()}:${String(input.name ?? "").trim().toLowerCase()}`;
  const running = videoAdsInFlight.get(key);
  if (running) return running;
  const p = addVideoAdOnce(input).finally(() => videoAdsInFlight.delete(key));
  videoAdsInFlight.set(key, p);
  return p;
}

const LEAD_GOALS = new Set(["LEAD_GENERATION", "QUALITY_LEAD"]);

async function addVideoAdOnce(input: AddVideoToAdSetInput): Promise<AddVideoToAdSetResult> {
  const name = String(input.name ?? "").trim().slice(0, 200);
  if (!name) throw new AdsError("Give the new ad a name.");
  const setIds = cleanMetaIds([input.adSetId]);
  if (!setIds.ok) throw new AdsError(setIds.error);
  // The video is checked before anything is asked of Meta.
  libraryVideoFile(Number(input.videoAssetId));
  const token = requireToken();
  const [set] = await checkedObjects("ad_set", setIds.ids, token);
  const acct = connectedAdAccountIds().find((a) => sameAdAccount(a, set.accountId));
  if (!acct) throw new AdsError("That ad set is not on this business's ad account.");
  const setRead = await graph<{ is_dynamic_creative?: boolean; optimization_goal?: string }>("GET", set.id, token, { fields: "is_dynamic_creative,optimization_goal" });
  if (setRead.is_dynamic_creative) {
    throw new AdsError(`The ad set "${set.name}" uses dynamic creative, and Meta allows only one ad in it, so a video ad cannot be added there. Pick another ad set.`);
  }

  // An ad of this name already in the ad set: a repeat of this approval (or a
  // name in use). Nothing new is made.
  const existing = await graph<{ data?: Array<{ id: string; name?: string; effective_status?: string }> }>("GET", `${set.id}/ads`, token, { fields: "id,name,effective_status", limit: "500" });
  const same = (existing.data ?? []).find((a) => (a.name ?? "").trim().toLowerCase() === name.toLowerCase() && a.effective_status !== "DELETED" && a.effective_status !== "ARCHIVED");
  if (same) {
    const row = set.campaignId ? rowForMetaCampaign(set.campaignId) : null;
    return { adId: same.id, adSetId: set.id, adSetName: set.name, copiedFrom: null, adonisCampaignId: row?.id ?? null, alreadyThere: true };
  }

  let copied = copyableCreative(null);
  let trackingSpecs: ReturnType<typeof pixelTrackingSpecs> = null;
  let copiedFrom: AddVideoToAdSetResult["copiedFrom"] = null;
  if (input.copyFromAdId) {
    const adIds = cleanMetaIds([input.copyFromAdId]);
    if (!adIds.ok) throw new AdsError(adIds.error);
    const [src] = await checkedObjects("ad", adIds.ids, token);
    if (src.campaignId !== set.campaignId) throw new AdsError(`The ad "${src.name}" is in another campaign. Copy from an ad in the same campaign as "${set.name}".`);
    const adRead = await graph<{ creative?: { id?: string }; tracking_specs?: unknown }>("GET", src.id, token, { fields: "creative,tracking_specs" });
    if (!adRead.creative?.id) throw new AdsError(`Meta did not say what the ad "${src.name}" shows.`);
    const creative = await graph<MetaCreativeRead>("GET", adRead.creative.id, token, {
      fields: "object_story_spec,asset_feed_spec,url_tags,instagram_user_id,effective_object_story_id",
    });
    copied = copyableCreative(creative);
    // Only the Pixel / dataset entries: the post and Page ones name the old ad's own post.
    trackingSpecs = pixelTrackingSpecs(adRead.tracking_specs);
    copiedFrom = { id: src.id, name: src.name };
  }

  const message = input.primaryText?.trim() || copied.message;
  const title = input.headline?.trim() || copied.title;
  const description = input.description?.trim() || copied.description;
  const linkUrl = input.linkUrl?.trim() || null;
  if (linkUrl && !/^https:\/\//i.test(linkUrl)) throw new AdsError("The link must start with https://");
  const callToAction = mergeCallToAction(copied.callToAction, { cta: input.cta ?? null, linkUrl });
  const missing = [!message && "main text", !title && "headline", !(callToAction && hasDestination(callToAction.value)) && "button with its link"].filter(Boolean);
  if (missing.length) {
    throw new AdsError(
      copiedFrom && copied.fromExistingPost
        ? `The ad "${copiedFrom.name}" runs an existing Page post, so its text and link cannot be copied. Give the main text, headline, link and button for the new ad.`
        : copiedFrom
          ? `The ad "${copiedFrom.name}" has no ${missing.join(", ")} Meta would show. Give ${missing.join(" and ")} for the new ad.`
          : `Give the ${missing.join(", ")} for the new ad, or name an ad in that ad set to copy them from (copyFromAdId).`,
    );
  }
  // A lead form ad set needs the form: copied from an ad that names it.
  if (LEAD_GOALS.has(setRead.optimization_goal ?? "") && !callToAction!.value.lead_gen_form_id) {
    throw new AdsError(
      copiedFrom
        ? `The ad set "${set.name}" collects leads with an instant form, but Meta did not say which form "${copiedFrom.name}" uses. Name another ad in that ad set to copy.`
        : `The ad set "${set.name}" collects leads with an instant form. Name an ad in it to copy (copyFromAdId), so the video ad uses the same form.`,
    );
  }

  let pageId = copied.pageId;
  let igUserId = copied.instagramUserId;
  if (!pageId) {
    const page = adsPage();
    pageId = page.pageId;
    igUserId = igUserId ?? page.igUserId;
  }

  const video = await uploadLibraryVideo(acct, token, Number(input.videoAssetId));
  const params = buildVideoCreativeParams({ name, pageId, instagramUserId: igUserId, video, message: message!, title: title!, description, callToAction: callToAction! });
  const creativeId = (await graph<{ id: string }>("POST", `${acct}/adcreatives`, token, { ...params, url_tags: copied.urlTags ?? AD_URL_TAGS })).id;
  const adParams: Record<string, unknown> = { name, adset_id: set.id, creative: { creative_id: creativeId }, status: "ACTIVE" };
  if (trackingSpecs) adParams.tracking_specs = trackingSpecs;
  const adId = (await graph<{ id: string }>("POST", `${acct}/ads`, token, adParams)).id;

  // An AdonisAgent campaign's saved plan gains the ad, lined up with its Meta id.
  let adonisCampaignId: number | null = null;
  const row = set.campaignId ? rowForMetaCampaign(set.campaignId) : null;
  const idx = row ? adSetIndexOf(row.metaIds, set.id) : -1;
  if (row && idx >= 0 && row.spec.adSets[idx] && row.metaIds.adSets?.[idx]) {
    const value = callToAction!.value;
    row.spec.adSets[idx].ads.push({
      name,
      creative: {
        source: "library_video",
        videoAssetId: Number(input.videoAssetId),
        designId: 0,
        format: "single",
        primaryText: message!,
        headline: title!,
        ...(description ? { description } : {}),
        cta: ctaForPlan(callToAction!.type),
        ...(typeof value.link === "string" ? { linkUrl: value.link } : {}),
      },
    });
    row.metaIds.adSets[idx].adIds.push(adId);
    update(row.id, { spec: JSON.stringify(row.spec), metaIds: JSON.stringify(row.metaIds) });
    adonisCampaignId = row.id;
  }
  await logActivity(
    "ads.video_added",
    `Video ad "${name}" added to ad set "${set.name}"${copiedFrom ? `, copied from "${copiedFrom.name}"` : ""}`.slice(0, 500),
    { metaAdId: adId, metaAdSetId: set.id, videoAssetId: Number(input.videoAssetId) },
  );
  return { adId, adSetId: set.id, adSetName: set.name, copiedFrom, adonisCampaignId };
}

// ── Results ───────────────────────────────────────────────────────────────

const RESULT_ACTION: Record<Objective, { type: string | string[] | null; label: string }> = {
  awareness: { type: null, label: "People reached" },
  traffic: { type: "link_click", label: "Link clicks" },
  engagement: { type: "post_engagement", label: "Engagements" },
  leads: { type: "lead", label: "Leads" },
  website_leads: { type: ["offsite_conversion.fb_pixel_lead", "lead"], label: "Website leads" },
  sales: { type: ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"], label: "Purchases" },
  messages: { type: "onsite_conversion.messaging_conversation_started_7d", label: "Conversations started" },
};

type InsightRow = {
  spend?: string;
  impressions?: string;
  reach?: string;
  clicks?: string;
  adset_id?: string;
  adset_name?: string;
  actions?: Array<{ action_type: string; value: string }>;
};

function resultsOf(row: InsightRow, objective: Objective): number {
  const want = RESULT_ACTION[objective];
  if (!want.type) return Number(row.reach ?? 0);
  // Meta reports one purchase under several names; the first present counts, once.
  for (const type of Array.isArray(want.type) ? want.type : [want.type]) {
    const hit = row.actions?.find((a) => a.action_type === type);
    if (hit) return Number(hit.value ?? 0);
  }
  return 0;
}

/** Pull lifetime spend and results from Meta and keep them on the row. Read-only on Meta. */
export async function refreshAdInsights(id: number): Promise<AdCampaignRow> {
  const c = launched(id);
  const token = requireToken();
  const fields = "spend,impressions,reach,clicks,actions";
  const total = (await graph<{ data?: InsightRow[] }>("GET", `${c.metaIds.campaignId}/insights`, token, { fields, date_preset: "maximum" })).data?.[0] ?? {};
  const bySet = (await graph<{ data?: InsightRow[] }>("GET", `${c.metaIds.campaignId}/insights`, token, { fields: `${fields},adset_id,adset_name`, level: "adset", date_preset: "maximum" })).data ?? [];
  // Review state from the ads. Read-only; if Meta will not say, keep what we had.
  let reviewState: AdInsights["reviewState"] = c.insights?.reviewState ?? null;
  try {
    const ads = (await graph<{ data?: Array<{ effective_status?: string }> }>("GET", `${c.metaIds.campaignId}/ads`, token, { fields: "effective_status", limit: "200" })).data ?? [];
    const state = c.status === "active" ? reviewStateOf("ACTIVE", ads.map((a) => a.effective_status)) : "other";
    reviewState = state === "in_review" || state === "rejected" ? state : null;
  } catch {
    // keep the previous value
  }
  const results = resultsOf(total, c.objective);
  const spend = Number(total.spend ?? 0);
  const insights: AdInsights = {
    reviewState,
    spend,
    impressions: Number(total.impressions ?? 0),
    reach: Number(total.reach ?? 0),
    clicks: Number(total.clicks ?? 0),
    results,
    resultLabel: RESULT_ACTION[c.objective].label,
    costPerResult: results > 0 ? Math.round((spend / results) * 100) / 100 : null,
    adSets: bySet.map((r) => ({ adSetId: r.adset_id ?? "", name: r.adset_name ?? "", spend: Number(r.spend ?? 0), results: resultsOf(r, c.objective) })),
  };
  update(id, { insights: JSON.stringify(insights), insightsAt: new Date() });
  return getAdCampaign(id)!;
}

// ── Audience search ───────────────────────────────────────────────────────

export async function searchAdInterests(q: string): Promise<Array<InterestRef & { audienceSize: number | null }>> {
  if (!q.trim()) return [];
  const r = await graph<{ data?: Array<{ id: string; name: string; audience_size_upper_bound?: number }> }>("GET", "search", requireToken(), {
    type: "adinterest",
    q: q.trim(),
    limit: "15",
  });
  return (r.data ?? []).map((i) => ({ id: i.id, name: i.name, audienceSize: i.audience_size_upper_bound ?? null }));
}

export async function searchAdCities(q: string): Promise<Array<{ key: string; name: string; region: string | null; country: string | null }>> {
  if (!q.trim()) return [];
  const r = await graph<{ data?: Array<{ key: string; name: string; region?: string; country_name?: string }> }>("GET", "search", requireToken(), {
    type: "adgeolocation",
    location_types: ["city"],
    q: q.trim(),
    limit: "10",
  });
  return (r.data ?? []).map((c) => ({ key: c.key, name: c.name, region: c.region ?? null, country: c.country_name ?? null }));
}

/** The Page's active instant forms (made in Meta), for a leads campaign to reuse. */
export async function listLeadForms(): Promise<Array<{ id: string; name: string }>> {
  const page = adsPage();
  const r = await graph<{ data?: Array<{ id: string; name?: string; status?: string }> }>("GET", `${page.pageId}/leadgen_forms`, page.pageToken, {
    fields: "id,name,status",
    limit: "100",
  });
  return (r.data ?? []).filter((f) => !f.status || f.status === "ACTIVE").map((f) => ({ id: f.id, name: f.name || `Form ${f.id}` }));
}

// Run: npm test -- src/lib/ads/libraryVideoAds.test.ts
//
// A finished video the operator attaches in the Adonis chat becomes a video
// ad (2026-11-30: "I want to add a video to the black friday campaign, I have
// the video done and edited"; Adonis said ads take only still images and sent
// them to Ads Manager). Against a faked Meta and a scratch business:
//   - the chat attachment: a video sent in pieces lands in the library as
//     kind "video" (wrong offsets told where to carry on, another business
//     cannot finish it, too big or not a video refused), and the chat line
//     names its id;
//   - list_ad_campaigns shows libraryVideos (with duration) apart from photos;
//   - add_ad_to_campaign with creative.source "library_video" on a live
//     AdonisAgent campaign: advideos upload by signed link, processing polled
//     until ready, a still as thumbnail, video_data with the link, button,
//     texts and url tags, the ad in the right ad set, the plan kept in step;
//   - the signed link serves only that business's library video;
//   - add_video_ad_to_ad_set on a campaign made in Ads Manager, by Meta ad set
//     id, copying an existing ad's link, button, texts and Pixel tracking
//     (Meta's own thumbnail when no still can be taken), with overrides;
//   - another account's ad set, or an ad from another campaign, refused with
//     nothing sent;
//   - the new write is gated, carded and Adonis's.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

process.env.SOCIAL_TOKEN_SECRET = process.env.SOCIAL_TOKEN_SECRET || "test-social-token-secret-0123456789";
process.env.APP_URL = "https://app.example.test";

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const pages = requireLocal("../facebook/pages") as typeof import("../facebook/pages");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const service = requireLocal("./service") as typeof import("./service");
  const spec = requireLocal("./spec") as typeof import("./spec");
  const library = requireLocal("../image/library") as typeof import("../image/library");
  const upload = requireLocal("../image/videoUpload") as typeof import("../image/videoUpload");
  const { libraryVideoForToken } = requireLocal("../image/libraryVideoServe") as typeof import("../image/libraryVideoServe");
  const { verifyRenderToken } = requireLocal("../social/renderToken") as typeof import("../social/renderToken");
  const { attachmentLine } = requireLocal("../agents/attachmentLine") as typeof import("../agents/attachmentLine");
  const { splitAttachments } = requireLocal("../../components/messaging/chatText") as typeof import("../../components/messaging/chatText");
  const { SPECIALISTS } = requireLocal("../agents/specialists") as typeof import("../agents/specialists");
  const copy = requireLocal("./copyCreative") as typeof import("./copyCreative");

  service.VIDEO_PROCESSING.intervalMs = 1;

  const slug = "ads-library-video-test";
  const otherSlug = "ads-library-video-other";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug IN (?, ?)").run(slug, otherSlug);
  const mkTenant = (s: string) =>
    (controlSqlite.prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id").get(s, s, `tenants/${s}/${s}.db`) as { id: number }).id;
  const tid = mkTenant(slug);
  const otherTid = mkTenant(otherSlug);
  const PAGE = "880000000000001";
  const madeFiles: string[] = [];
  const cleanup = () => {
    for (const f of madeFiles) fs.rmSync(f, { force: true });
    controlSqlite.prepare("DELETE FROM facebook_pages WHERE page_id = ?").run(PAGE);
    for (const t of [tid, otherTid]) {
      controlSqlite.prepare("DELETE FROM meta_grants WHERE tenant_id = ?").run(t);
      controlSqlite.prepare("DELETE FROM facebook_ad_accounts WHERE tenant_id = ?").run(t);
      controlSqlite.prepare("DELETE FROM tenant_alerts WHERE tenant_id = ?").run(t);
      controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t);
    }
    for (const s of [slug, otherSlug]) {
      try {
        fs.rmSync(path.join(process.cwd(), "data", "tenants", s), { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  };

  // A real two-second clip (so ffmpeg can take a still) and one it cannot read.
  const ffmpeg = (requireLocal("ffmpeg-static") as unknown as string) || "ffmpeg";
  const tmpClip = path.join(library.libraryDir(), `test-src-${Date.now()}.mp4`);
  madeFiles.push(tmpClip);
  spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", tmpClip]);
  const clip = fs.readFileSync(tmpClip);
  ok("test clip made", clip.length > 0);
  // Some dev machines carry an ffprobe build for another CPU; production's
  // runs. Where it cannot run, the size and duration must come back empty.
  const ffprobePath = (requireLocal("ffprobe-static") as { path?: string }).path || "ffprobe";
  const canProbe = spawnSync(ffprobePath, ["-version"]).status === 0;

  // ── Meta, faked ──
  // act_77 is the business's. Campaign 500 is an AdonisAgent campaign (ad set
  // 600, ad 1001); 510 was made in Ads Manager (ad set 610, ad 1101 with its
  // texts in asset_feed_spec and Pixel tracking). 900/901/1999 are on
  // someone else's account 99.
  const objects: Record<string, Record<string, unknown>> = {
    "500": { id: "500", name: "BF 2026", account_id: "77", objective: "OUTCOME_SALES" },
    "510": { id: "510", name: "BF Ads Manager", account_id: "77", objective: "OUTCOME_SALES" },
    "600": { id: "600", name: "Massage - women", account_id: "77", campaign_id: "500", optimization_goal: "OFFSITE_CONVERSIONS" },
    "610": { id: "610", name: "HBOT - everyone", account_id: "77", campaign_id: "510", optimization_goal: "OFFSITE_CONVERSIONS" },
    "901": { id: "901", name: "not ours", account_id: "99", campaign_id: "900", optimization_goal: "LINK_CLICKS" },
    "1001": { id: "1001", name: "BF square", account_id: "77", campaign_id: "500", adset_id: "600", creative: { id: "C1001" } },
    "1101": { id: "1101", name: "HBOT image", account_id: "77", campaign_id: "510", adset_id: "610", creative: { id: "C1101" }, tracking_specs: [{ "action.type": ["offsite_conversion"], fb_pixel: ["555"] }] },
    "1999": { id: "1999", name: "stranger", account_id: "99", campaign_id: "900", adset_id: "901", creative: { id: "C1999" } },
    C1001: {
      id: "C1001",
      url_tags: spec.AD_URL_TAGS,
      object_story_spec: {
        page_id: PAGE,
        instagram_user_id: "17841400000000001",
        link_data: { link: "https://example.com/black-friday?k=1", message: "Black Friday text", name: "Black Friday headline", call_to_action: { type: "GET_OFFER_VIEW", value: { link: "https://example.com/black-friday?k=1" } } },
      },
    },
    C1101: {
      id: "C1101",
      object_story_spec: { page_id: PAGE },
      asset_feed_spec: { bodies: [{ text: "HBOT main text" }, { text: "second" }], titles: [{ text: "HBOT headline" }], link_urls: [{ website_url: "https://example.com/hbot" }], call_to_action_types: ["BOOK_NOW"] },
    },
  };
  const OPTIONAL = new Set(["tracking_specs", "url_tags", "instagram_user_id", "asset_feed_spec", "object_story_spec"]);
  const posts: Array<{ path: string; body: Record<string, string> }> = [];
  const statusReads: Record<string, number> = {};
  let videos = 0;
  let n = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const parts = url.pathname.split("/").filter(Boolean).slice(1);
    const [id, edge] = parts;
    if (init?.method === "POST") {
      const body = Object.fromEntries(new URLSearchParams(String(init.body)));
      delete body.access_token;
      posts.push({ path: parts.join("/"), body });
      if (edge === "advideos") return json({ id: `V${++videos}` });
      if (edge === "adimages") return json({ images: { still: { hash: `H${++n}` } } });
      if (edge === "adcreatives") return json({ id: `CR${++n}` });
      if (edge === "ads") return json({ id: `AD${++n}` });
      return json({ success: true });
    }
    if (/^V\d+$/.test(id)) {
      if (edge === "thumbnails") return json({ data: [{ uri: "https://meta.example/t-other.jpg", is_preferred: false }, { uri: "https://meta.example/t-pref.jpg", is_preferred: true }] });
      statusReads[id] = (statusReads[id] ?? 0) + 1;
      return json({ id, status: { video_status: statusReads[id] < 2 ? "processing" : "ready" } });
    }
    const o = objects[id];
    if (!o) return json({ error: { message: "Unsupported get request", code: 100 } }, 400);
    const wanted = (url.searchParams.get("fields") ?? "").split(",").filter(Boolean);
    if (wanted.some((f) => !(f in o) && !OPTIONAL.has(f))) return json({ error: { message: "nonexisting field", code: 100 } }, 400);
    return json(Object.fromEntries(Object.entries(o).filter(([k]) => k === "id" || wanted.includes(k))));
  }) as typeof fetch;

  const ctx = { tenantId: tid, userId: 7 };
  const unfence = (t: string) => t.slice(t.indexOf("\n") + 1, t.indexOf("\n</untrusted_external_content>"));
  try {
    grants.saveGrant(tid, "EAAtokvideo00000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_77", name: "Test Clinic", currency: "EUR" }]);
    controlSqlite
      .prepare("INSERT INTO facebook_pages (tenant_id, page_id, page_name, page_access_token, ig_user_id) VALUES (?, ?, ?, ?, ?)")
      .run(tid, PAGE, "Test Clinic", pages.sealPageToken("EAAtokvideopage000000000000000000"), "17841400000000001");

    // ── the chat attachment, in pieces ──
    let videoId = 0;
    let unreadableId = 0;
    await runWithTenant(tid, async () => {
      ok("start: a photo is refused", (() => { try { upload.startVideoUpload(tid, { name: "a.png", type: "image/png", size: 10 }); return false; } catch (e) { return /MP4, MOV or WebM/.test((e as Error).message); } })());
      ok("start: too big is refused", (() => { try { upload.startVideoUpload(tid, { name: "a.mp4", type: "video/mp4", size: 600 * 1024 * 1024 }); return false; } catch (e) { return /limit is 500 MB/.test((e as Error).message); } })());
      const { uploadId, chunkBytes } = upload.startVideoUpload(tid, { name: "black-friday.mp4", type: "video/mp4", size: clip.length });
      ok("start: pieces of 8 MB", chunkBytes === 8 * 1024 * 1024);
      const half = Math.floor(clip.length / 2);
      const wrong = await upload.appendVideoChunk(tid, uploadId, 5, Readable.from([clip.subarray(0, half)])).then(() => null, (e) => e as InstanceType<typeof upload.VideoUploadError>);
      ok("piece: wrong offset told where to carry on", wrong?.status === 409 && wrong.received === 0);
      const first = await upload.appendVideoChunk(tid, uploadId, 0, Readable.from([clip.subarray(0, half)]));
      ok("piece: first half in", first.received === half);
      const notAll = await upload.finishVideoUpload(tid, uploadId).then(() => null, (e) => e as Error);
      ok("finish: refused while pieces are missing", /not all here/.test(notAll?.message ?? ""));
      const tooMuch = await upload.appendVideoChunk(tid, uploadId, half, Readable.from([clip.subarray(half), Buffer.alloc(10)])).then(() => null, (e) => e as Error);
      ok("piece: more than the declared size refused and cut back", /more than the video's size/.test(tooMuch?.message ?? ""));
      await upload.appendVideoChunk(tid, uploadId, half, Readable.from([clip.subarray(half)]));
      const stranger = await upload.finishVideoUpload(otherTid, uploadId).then(() => null, (e) => e as InstanceType<typeof upload.VideoUploadError>);
      ok("finish: another business cannot finish it", stranger?.status === 404);
      const row = await upload.finishVideoUpload(tid, uploadId);
      madeFiles.push(library.libraryFilePath(row.filename));
      ok("finish: a library video", row.kind === "video" && row.mimeType === "video/mp4" && row.originalName === "black-friday.mp4" && row.sizeBytes === clip.length);
      ok("finish: stored under a made name", /^vid-\d+-[0-9a-f]{8}\.mp4$/.test(row.filename) && fs.readFileSync(library.libraryFilePath(row.filename)).equals(clip));
      ok("finish: size read from the video", canProbe ? row.width === 64 && row.height === 64 : row.width === null && row.height === null);
      videoId = row.id;
      const line = attachmentLine({ name: row.originalName, kind: row.kind, id: row.id });
      ok("chat line names the video and its id", line === `[Attached to the library: "black-friday.mp4" — video #${row.id}]`);
      ok("chat line is read back as an attachment", splitAttachments(`add this to black friday\n\n${line}`).attached[0]?.id === String(row.id));

      // A video ffmpeg cannot read (Meta's own thumbnail is used), and a photo.
      const junk = `vid-${Date.now()}-0badf00d.mp4`;
      fs.writeFileSync(library.libraryFilePath(junk), Buffer.from("not a real video"));
      madeFiles.push(library.libraryFilePath(junk));
      unreadableId = library.addLibraryAsset({ filename: junk, originalName: "hbot-video.mp4", mimeType: "video/mp4", kind: "video", sizeBytes: 16, width: null, height: null, label: null }).id;
      const photo = `img-${Date.now()}-0badf00d.jpg`;
      fs.writeFileSync(library.libraryFilePath(photo), Buffer.from("jpg"));
      madeFiles.push(library.libraryFilePath(photo));
      const photoId = library.addLibraryAsset({ filename: photo, originalName: "poster.jpg", mimeType: "image/jpeg", kind: "image", sizeBytes: 3, width: null, height: null, label: null }).id;

      // ── list_ad_campaigns ──
      const listed = JSON.parse(unfence((await tools.executeTool("list_ad_campaigns", {}, ctx)).text)) as {
        libraryPhotos: { id: number }[];
        libraryVideos: { id: number; name: string; durationSeconds: number | null }[];
      };
      const v = listed.libraryVideos.find((x) => x.id === videoId);
      ok("list: the video is in libraryVideos with its duration", v?.name === "black-friday.mp4" && (canProbe ? Math.abs((v.durationSeconds ?? 0) - 2) < 0.2 : v.durationSeconds === null));
      ok("list: the unreadable video listed without a duration", listed.libraryVideos.find((x) => x.id === unreadableId)?.durationSeconds === null);
      ok("list: videos are not photos", listed.libraryPhotos.some((p) => p.id === photoId) && !listed.libraryPhotos.some((p) => p.id === videoId));

      // ── validation ──
      const base = { name: "BF", objective: "sales" as const, adSets: [{ name: "Massage - women", dailyBudget: 10, audience: { locations: [{ kind: "country" as const, code: "IE", name: "Ireland" }], ageMin: 25, ageMax: 60, genders: [], interests: [], advantageAudience: false }, ads: [] as import("./spec").AdSpec[] }] };
      const creative = { designId: 1, format: "single" as const, primaryText: "Black Friday text", headline: "Black Friday headline", cta: "GET_OFFER" as const, linkUrl: "https://example.com/black-friday?k=1" };
      const missing = spec.validateSpec({ ...base, adSets: [{ ...base.adSets[0], ads: [{ name: "v", creative: { ...creative, source: "library_video" } }] }] });
      ok("validate: a library video ad needs its video", missing.some((e) => /needs a video from your library/.test(e)));

      // ── add_ad_to_campaign: a live AdonisAgent campaign ──
      const planned = { ...base, adSets: [{ ...base.adSets[0], ads: [{ name: "BF square", creative }] }] };
      const cid = getTenantDbById(tid)
        .insert(schema.adCampaigns)
        .values({ adAccountId: "act_77", name: "BF 2026", objective: "sales", status: "active", spec: JSON.stringify(planned), metaIds: JSON.stringify({ campaignId: "500", adSets: [{ adSetId: "600", adIds: ["1001"] }] }) } as typeof schema.adCampaigns.$inferInsert)
        .returning({ id: schema.adCampaigns.id })
        .get().id;
      posts.length = 0;
      const added = JSON.parse((await tools.executeTool("add_ad_to_campaign", { campaignId: cid, adSetIndex: 0, ad: { name: "BF video", creative: { ...creative, source: "library_video", videoAssetId: videoId } } }, ctx)).text) as { result?: string; error?: string };
      ok("in-app: added", /Added to "Massage - women"/.test(added.result ?? "") && !added.error);
      const up = posts.find((p) => p.path === "act_77/advideos");
      ok("in-app: video sent to the ad account by a signed link", Boolean(up) && up!.body.file_url.startsWith("https://app.example.test/api/social/video/"));
      ok("in-app: processing waited for", statusReads.V1 >= 2);
      ok("in-app: a still uploaded as the thumbnail", posts.some((p) => p.path === "act_77/adimages"));
      const cr = posts.find((p) => p.path === "act_77/adcreatives")!;
      const oss = JSON.parse(cr.body.object_story_spec) as { page_id: string; instagram_user_id?: string; video_data: Record<string, unknown> & { call_to_action: { type: string; value: { link: string } } } };
      ok("in-app: video_data carries the video and its still", oss.video_data.video_id === "V1" && typeof oss.video_data.image_hash === "string" && !("link_data" in oss));
      ok("in-app: same texts and button as an image ad", oss.video_data.message === "Black Friday text" && oss.video_data.title === "Black Friday headline" && oss.video_data.call_to_action.type === "GET_OFFER_VIEW" && oss.video_data.call_to_action.value.link === "https://example.com/black-friday?k=1");
      ok("in-app: url tags", cr.body.url_tags === spec.AD_URL_TAGS && oss.page_id === PAGE);
      const adPost = posts.find((p) => p.path === "act_77/ads")!;
      ok("in-app: ad made in ad set 600, on", adPost.body.adset_id === "600" && adPost.body.status === "ACTIVE" && /^CR/.test(JSON.parse(adPost.body.creative).creative_id));
      const after = service.getAdCampaign(cid)!;
      ok("in-app: plan and Meta ids in step", after.spec.adSets[0].ads.map((a) => a.name).join(",") === "BF square,BF video" && after.metaIds.adSets![0].adIds.length === 2 && after.spec.adSets[0].ads[1].creative.videoAssetId === videoId);

      // The signed link serves only this business's library video.
      const token = decodeURIComponent(up!.body.file_url.split("/api/social/video/")[1]);
      const claim = verifyRenderToken(token);
      ok("link: verifies, naming the library file", claim?.tenantId === tid && claim.filename.startsWith("lib-vid-"));
      ok("link: serves this business's video", libraryVideoForToken(tid, claim!.filename)?.contentType === "video/mp4");
      ok("link: not for another business", libraryVideoForToken(otherTid, claim!.filename) === null);
      ok("link: never a path or a photo", libraryVideoForToken(tid, "lib-../control.db") === null && libraryVideoForToken(tid, `lib-${photo}`) === null);
      // A Content Studio video ad's link verifies too (it carried "/" and never did).
      const { signRenderToken } = requireLocal("../social/renderToken") as typeof import("../social/renderToken");
      ok("link: Content Studio video ad claim verifies", verifyRenderToken(signRenderToken({ tenantId: tid, filename: "v-12-ad-1x1-1700000000000.mp4" })!)?.filename === "v-12-ad-1x1-1700000000000.mp4");

      // ── add_video_ad_to_ad_set: a campaign made in Ads Manager ──
      posts.length = 0;
      const am = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: unreadableId, name: "HBOT video", copyFromAdId: "1101" }, ctx)).text) as { result?: string; error?: string; metaAdId?: string };
      ok("Ads Manager: added", /added to "HBOT - everyone" with the link, button and text of "HBOT image"/.test(am.result ?? ""));
      const amCr = posts.find((p) => p.path === "act_77/adcreatives")!;
      const amOss = JSON.parse(amCr.body.object_story_spec) as { page_id: string; video_data: Record<string, unknown> & { call_to_action: { type: string; value: { link: string } } } };
      ok("Ads Manager: copied texts from asset_feed_spec", amOss.video_data.message === "HBOT main text" && amOss.video_data.title === "HBOT headline");
      ok("Ads Manager: copied button and link", amOss.video_data.call_to_action.type === "BOOK_NOW" && amOss.video_data.call_to_action.value.link === "https://example.com/hbot");
      ok("Ads Manager: Meta's preferred thumbnail when no still", amOss.video_data.image_url === "https://meta.example/t-pref.jpg" && !("image_hash" in amOss.video_data));
      ok("Ads Manager: url tags added", amCr.body.url_tags === spec.AD_URL_TAGS && amOss.page_id === PAGE);
      const amAd = posts.find((p) => p.path === "act_77/ads")!;
      ok("Ads Manager: in ad set 610 with the Pixel tracking", amAd.body.adset_id === "610" && JSON.parse(amAd.body.tracking_specs)[0].fb_pixel[0] === "555" && am.metaAdId === `AD${n}`);
      ok("Ads Manager: the AdonisAgent plan untouched", service.getAdCampaign(cid)!.spec.adSets[0].ads.length === 2);

      // overrides win; the same video is not uploaded twice
      posts.length = 0;
      await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: unreadableId, name: "HBOT video 2", copyFromAdId: "1101", headline: "New headline", cta: "GET_OFFER" }, ctx);
      const ovOss = JSON.parse(posts.find((p) => p.path === "act_77/adcreatives")!.body.object_story_spec) as { video_data: Record<string, unknown> & { call_to_action: { type: string; value: { link: string } } } };
      ok("override: headline and button replaced, link kept", ovOss.video_data.title === "New headline" && ovOss.video_data.message === "HBOT main text" && ovOss.video_data.call_to_action.type === "GET_OFFER_VIEW" && ovOss.video_data.call_to_action.value.link === "https://example.com/hbot");
      ok("override: upload reused", !posts.some((p) => p.path === "act_77/advideos"));

      // by Meta id into the AdonisAgent campaign: its plan follows
      posts.length = 0;
      await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "600", videoAssetId: videoId, name: "BF video 2", copyFromAdId: "1001" }, ctx);
      const inPlan = service.getAdCampaign(cid)!;
      ok("by id, AdonisAgent campaign: plan gains the ad", inPlan.spec.adSets[0].ads.length === 3 && inPlan.spec.adSets[0].ads[2].creative.source === "library_video" && inPlan.spec.adSets[0].ads[2].creative.cta === "GET_OFFER" && inPlan.metaIds.adSets![0].adIds.length === 3);
      const bfOss = JSON.parse(posts.find((p) => p.path === "act_77/adcreatives")!.body.object_story_spec) as { instagram_user_id?: string };
      ok("by id: Instagram account copied", bfOss.instagram_user_id === "17841400000000001");

      // ── refusals: nothing sent ──
      posts.length = 0;
      const strangerSet = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "901", videoAssetId: videoId, name: "x", copyFromAdId: "1999" }, ctx)).text) as { error?: string };
      ok("another account's ad set refused", typeof strangerSet.error === "string" && posts.length === 0);
      const otherCampaign = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: videoId, name: "x", copyFromAdId: "1001" }, ctx)).text) as { error?: string };
      ok("an ad from another campaign refused", /another campaign/.test(otherCampaign.error ?? "") && posts.length === 0);
      const strangerAd = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: videoId, name: "x", copyFromAdId: "1999" }, ctx)).text) as { error?: string };
      ok("another account's ad refused", typeof strangerAd.error === "string" && posts.length === 0);
      const notVideo = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: photoId, name: "x", copyFromAdId: "1101" }, ctx)).text) as { error?: string };
      ok("a photo is not a video", /not a video/.test(notVideo.error ?? "") && posts.length === 0);
      const nothingToCopy = JSON.parse((await tools.executeTool("add_video_ad_to_ad_set", { adSetId: "610", videoAssetId: videoId, name: "x" }, ctx)).text) as { error?: string };
      ok("no ad to copy and no texts: asks for them", /copyFromAdId/.test(nothingToCopy.error ?? "") && !posts.some((p) => p.path.endsWith("/ads")));
    });

    // ── copyCreative, pure ──
    const lead = copy.copyableCreative({ object_story_spec: { page_id: "1", video_data: { message: "m", title: "t", call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: "42" } } } } });
    ok("copy: a lead form ad keeps its form, no link added", lead.callToAction?.value.lead_gen_form_id === "42" && !("link" in (lead.callToAction?.value ?? {})));
    ok("copy: linkUrl does not replace a lead form", copy.mergeCallToAction(lead.callToAction, { linkUrl: "https://x.example" })?.value.link === undefined);
    ok("copy: GET_OFFER on a lead form stays GET_OFFER", copy.mergeCallToAction(lead.callToAction, { cta: "GET_OFFER" })?.type === "GET_OFFER");
    ok("copy: plan cta", copy.ctaForPlan("GET_OFFER_VIEW") === "GET_OFFER" && copy.ctaForPlan("WHATSAPP_MESSAGE") === "LEARN_MORE");

    // ── registry ──
    ok("registered", tools.TOOLS.some((t) => t.name === "add_video_ad_to_ad_set"));
    ok("gated", tools.isWriteTool("add_video_ad_to_ad_set") && !tools.isWriteTool("list_ad_campaigns"));
    ok("Adonis has it", new Set(SPECIALISTS.orchestrator.toolNames).has("add_video_ad_to_ad_set"));
    ok(
      "card",
      tools.summarizeToolAction("add_video_ad_to_ad_set", { name: "BF video", adSetName: "Massage - women", copyFromAdName: "BF square", adSetId: "600" }) ===
        'Add video ad "BF video" to ad set "Massage - women" (copies link, button and text from "BF square")',
    );
  } finally {
    cleanup();
  }
  console.log(`libraryVideoAds.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

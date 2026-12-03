// Run: npm test -- src/lib/social/publisher.test.ts
//
// Posting to a Facebook Page and its Instagram account, against the fake
// Meta adapter: one image is a photo post, several are a multi-photo post
// and a carousel; a post waits up to two minutes for Meta; a refused Page
// token is reported per channel and marks the Page for reconnect.
import Module from "node:module";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);
process.env.SOCIAL_TOKEN_SECRET = process.env.SOCIAL_TOKEN_SECRET || "test-social-token-secret-0123456789";

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const pages = requireLocal("../facebook/pages") as typeof import("../facebook/pages");
  const health = requireLocal("../facebook/health") as typeof import("../facebook/health");
  const { MetaGraphPublisher } = requireLocal("./publisher") as typeof import("./publisher");
  const { installFakeGraph, metaError } = requireLocal("../facebook/fakeGraph") as typeof import("../facebook/fakeGraph");

  const slug = "publisher-graph-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite.prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id").get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const PAGE = "880000000000091";
  const meta = installFakeGraph();
  let n = 0;
  meta.on("POST", `${PAGE}/photos`, (c) => (c.params.published === "false" ? { id: `ph${++n}` } : { id: `ph${++n}`, post_id: `${PAGE}_post1` }));
  meta.on("POST", `${PAGE}/feed`, { id: `${PAGE}_feed1` });
  meta.on("POST", "ig1/media", (c) => ({ id: c.params.media_type === "CAROUSEL" ? "carousel1" : `child${++n}` }));
  meta.on("GET", /^(child\d+|carousel1)$/, { status_code: "FINISHED" });
  meta.on("POST", "ig1/media_publish", { id: "igpost1" });
  try {
    controlSqlite.prepare("INSERT INTO facebook_pages (tenant_id, page_id, page_name, page_access_token) VALUES (?, ?, ?, ?)").run(tid, PAGE, "Test Page", pages.sealPageToken("EAAtokpub00000000000000000000000"));
    const publisher = new MetaGraphPublisher({ pageId: PAGE, pageAccessToken: "page-token", igUserId: "ig1" }, { igPollDelayMs: 0 });

    const one = await publisher.publish({ channels: ["facebook"], caption: "Hello", imageUrls: ["https://x.test/1.png"] });
    assert.deepEqual(one, { ok: true, refs: { facebook: `${PAGE}_post1` } });
    assert.deepEqual(meta.calls[0].params, { url: "https://x.test/1.png", message: "Hello" }, "one image: a photo post with the caption");
    assert.equal(meta.calls[0].token, "page-token");
    assert.equal(meta.calls[0].timeoutMs, 120_000, "a post waits up to two minutes");

    meta.calls.length = 0;
    const many = await publisher.publish({ channels: ["facebook", "instagram"], caption: "Two", imageUrls: ["https://x.test/1.png", "https://x.test/2.png"] });
    assert.deepEqual(many, { ok: true, refs: { facebook: `${PAGE}_feed1`, instagram: "igpost1" } });
    const feed = meta.calls.find((c) => c.path === `${PAGE}/feed`)!;
    assert.equal(feed.params.attached_media, JSON.stringify([{ media_fbid: "ph2" }, { media_fbid: "ph3" }]), "several images: unpublished photos on one feed post");
    const carousel = meta.calls.find((c) => c.params.media_type === "CAROUSEL")!;
    assert.equal(carousel.params.children.split(",").length, 2, "Instagram: a carousel of the two");
    assert.equal(meta.calls.at(-1)!.params.creation_id, "carousel1", "then published");

    // Instagram readiness: polls IN_PROGRESS -> FINISHED and retries transient 9007 / 2207027.
    let childPolls = 0;
    let publishAttempts = 0;
    meta.on("GET", /^child\d+$/, () => ({ status_code: ++childPolls < 3 ? "IN_PROGRESS" : "FINISHED" }));
    meta.on("GET", "carousel1", { status_code: "FINISHED" });
    meta.on("POST", "ig1/media_publish", () => {
      publishAttempts += 1;
      if (publishAttempts < 2) {
        return metaError(9007, "Media ID is not available", {
          subcode: 2207027,
          userMessage: "The media is not ready for publishing, please wait for a moment",
        });
      }
      return { id: "igpost2" };
    });
    const polled = await publisher.publish({ channels: ["instagram"], caption: "Ready after poll", imageUrls: ["https://x.test/1.png", "https://x.test/2.png"] });
    assert.deepEqual(polled, { ok: true, refs: { instagram: "igpost2" } });
    assert.ok(childPolls >= 3, "waits for IN_PROGRESS child containers before creating carousel");
    assert.equal(publishAttempts, 2, "retries transient not-ready-for-publishing on media_publish");

    // Instagram container processing ERROR fails fast without calling media_publish.
    meta.on("GET", /^child\d+$/, { status_code: "ERROR", status: "Failed to fetch image URL" });
    const badMedia = await publisher.publish({ channels: ["instagram"], caption: "Bad", imageUrls: ["https://x.test/bad.png"] });
    assert.equal(badMedia.ok, false);
    if (!badMedia.ok) assert.match(badMedia.error, /Failed to fetch image URL/);
    meta.on("GET", /^(child\d+|carousel1)$/, { status_code: "FINISHED" });
    meta.on("POST", "ig1/media_publish", { id: "igpost1" });

    meta.on("POST", `${PAGE}/photos`, metaError(190, "Error validating access token", { subcode: 460 }));
    meta.on("POST", "ig1/media", metaError(9004, "Only photo or video can be accepted as media type."));
    const refused = await publisher.publish({ channels: ["facebook", "instagram"], caption: "x", imageUrls: ["https://x.test/1.png"] });
    assert.deepEqual(refused, { ok: false, error: "Facebook: Error validating access token Instagram: Only photo or video can be accepted as media type." });
    assert.ok(health.connectionProblems(tid).some((p) => p.kind === "page"), "a refused token marks the Page for reconnect");

    meta.on("POST", `${PAGE}/photos`, metaError(null, "", { status: 502 }));
    const bare = await publisher.publish({ channels: ["facebook"], caption: "x", imageUrls: ["https://x.test/1.png"] });
    assert.deepEqual(bare, { ok: false, error: `Facebook: Graph API ${PAGE}/photos failed (502).` }, "no reason from Meta: the endpoint and status");
    console.log("publisher: photo, multi-photo, carousel, time limit, refusals; all checks passed.");
  } finally {
    meta.restore();
    controlSqlite.prepare("DELETE FROM facebook_pages WHERE page_id = ?").run(PAGE);
    controlSqlite.prepare("DELETE FROM tenant_alerts WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

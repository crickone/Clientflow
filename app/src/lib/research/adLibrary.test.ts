// Run: npm test -- src/lib/research/adLibrary.test.ts
//
// Task 1 (Market Research P2) unit tests for the Meta Ad Library (`ads_archive`)
// client. Zero live network calls: every scenario answers from the fake Meta
// adapter (lib/facebook/fakeGraph.ts, restored in `finally`), with the
// `withApiKey` helper from places.test.ts replicated here for
// META_AD_LIBRARY_TOKEN.
import assert from "node:assert/strict";

import { adLibraryConfigured, searchCompetitorAds, searchCompetitorAdsByPageId } from "./adLibrary";
import { fakeReply, installFakeGraph, type FakeGraphCall } from "@/lib/facebook/fakeGraph";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

/**
 * Installs the fake Meta adapter for the duration of `fn`, answering every
 * Graph call with `impl` and recording it, then puts the real transport back
 * even if `fn` throws.
 */
async function withFakeMeta<T>(impl: (call: FakeGraphCall) => unknown, fn: (calls: FakeGraphCall[]) => Promise<T>): Promise<T> {
  const meta = installFakeGraph(impl);
  try {
    return await fn(meta.calls);
  } finally {
    meta.restore();
  }
}

/** Sets META_AD_LIBRARY_TOKEN for the duration of `fn`, restoring it after — `undefined` deletes it entirely. */
async function withApiKey<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const original = process.env.META_AD_LIBRARY_TOKEN;
  if (value === undefined) delete process.env.META_AD_LIBRARY_TOKEN;
  else process.env.META_AD_LIBRARY_TOKEN = value;
  try {
    return await fn();
  } finally {
    if (original === undefined) delete process.env.META_AD_LIBRARY_TOKEN;
    else process.env.META_AD_LIBRARY_TOKEN = original;
  }
}

(async () => {
  // ════════════════════════════════════════════════════════════════════
  // adLibraryConfigured()
  // ════════════════════════════════════════════════════════════════════
  await withApiKey(undefined, async () => {
    check("adLibraryConfigured(): false when META_AD_LIBRARY_TOKEN is unset", adLibraryConfigured() === false);
  });
  await withApiKey("test-ad-library-token", async () => {
    check("adLibraryConfigured(): true when META_AD_LIBRARY_TOKEN is set", adLibraryConfigured() === true);
  });

  // ════════════════════════════════════════════════════════════════════
  // Missing token -> {ok:false,error:"not_configured"}, and NEVER calls
  // fetch at all (fail-soft gate happens before any network).
  // ════════════════════════════════════════════════════════════════════
  await withApiKey(undefined, async () => {
    await withFakeMeta(
      () => {
        throw new Error("Meta must not be called when unconfigured");
      },
      async (calls) => {
        const result = await searchCompetitorAds("Iron Gym Clonmel");
        check(
          "searchCompetitorAds: not_configured",
          result.ok === false && result.error === "not_configured",
        );
        check("missing token: zero Graph calls made", calls.length === 0);
      },
    );
  });

  // ════════════════════════════════════════════════════════════════════
  // searchCompetitorAds — happy path: maps a data[] fixture, tolerates a
  // second ad missing bodies/platforms/stop-time, drops a malformed entry.
  // ════════════════════════════════════════════════════════════════════
  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => ({
            data: [
              {
                id: "ad-1",
                ad_creative_bodies: ["Join now and get your first month free!"],
                ad_creative_link_titles: ["Iron Gym Clonmel"],
                ad_creative_link_captions: ["ironGymClonmel.ie"],
                ad_delivery_start_time: "2026-01-01T00:00:00Z",
                ad_delivery_stop_time: "2026-02-01T00:00:00Z",
                publisher_platforms: ["facebook", "instagram"],
                ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=ad-1",
                page_name: "Iron Gym Clonmel",
                page_id: "1234567890",
              },
              {
                id: "ad-2",
                ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=ad-2",
                // no bodies / titles / captions / platforms / start / stop / page_name / page_id -- Meta omits all of these sometimes
              },
              {
                // no `id` -- malformed, must be dropped rather than fabricated
                ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=missing-id",
              },
            ],
          }),
      async (calls) => {
        const result = await searchCompetitorAds("Iron Gym Clonmel");
        check("searchCompetitorAds: ok:true", result.ok === true);
        if (result.ok) {
          check("searchCompetitorAds: malformed entry (no id) dropped -> 2 ads mapped, not 3", result.ads.length === 2);
          const [full, partial] = result.ads;
          check("searchCompetitorAds: adId <- id", full.adId === "ad-1");
          check(
            "searchCompetitorAds: bodies <- ad_creative_bodies",
            full.bodies.length === 1 && full.bodies[0] === "Join now and get your first month free!",
          );
          check("searchCompetitorAds: linkTitle <- ad_creative_link_titles[0]", full.linkTitle === "Iron Gym Clonmel");
          check("searchCompetitorAds: linkCaption <- ad_creative_link_captions[0]", full.linkCaption === "ironGymClonmel.ie");
          check(
            "searchCompetitorAds: platforms <- publisher_platforms",
            JSON.stringify(full.platforms) === JSON.stringify(["facebook", "instagram"]),
          );
          check(
            "searchCompetitorAds: snapshotUrl <- ad_snapshot_url",
            full.snapshotUrl === "https://www.facebook.com/ads/archive/render_ad/?id=ad-1",
          );
          check("searchCompetitorAds: startedAt <- ad_delivery_start_time", full.startedAt === "2026-01-01T00:00:00Z");
          check("searchCompetitorAds: stoppedAt <- ad_delivery_stop_time", full.stoppedAt === "2026-02-01T00:00:00Z");
          check("searchCompetitorAds: imageUrl never populated (no source field requested)", full.imageUrl === undefined);
          check("searchCompetitorAds: pageName <- page_name", full.pageName === "Iron Gym Clonmel");
          check("searchCompetitorAds: pageId <- page_id", full.pageId === "1234567890");

          check("searchCompetitorAds: partial ad still maps (id + snapshotUrl only)", partial.adId === "ad-2");
          check("searchCompetitorAds: missing bodies -> [] (not undefined)", Array.isArray(partial.bodies) && partial.bodies.length === 0);
          check("searchCompetitorAds: missing platforms -> [] (not undefined)", Array.isArray(partial.platforms) && partial.platforms.length === 0);
          check("searchCompetitorAds: missing linkTitle -> undefined", partial.linkTitle === undefined);
          check("searchCompetitorAds: missing linkCaption -> undefined", partial.linkCaption === undefined);
          check("searchCompetitorAds: missing startedAt -> undefined", partial.startedAt === undefined);
          check("searchCompetitorAds: missing stoppedAt (still active) -> undefined", partial.stoppedAt === undefined);
          check("searchCompetitorAds: missing page_name -> '' (required field, tolerant default, not undefined)", partial.pageName === "");
          check("searchCompetitorAds: missing page_id -> '' (required field, tolerant default, not undefined)", partial.pageId === "");
        }

        // ── request shape ──
        const call = calls[0];
        const q = call.params;
        check("searchCompetitorAds: hits the ads_archive endpoint", call.host === "graph" && call.path === "ads_archive");
        check("searchCompetitorAds: GET", call.method === "GET");
        check("searchCompetitorAds: ad_type=ALL", q.ad_type === "ALL");
        check("searchCompetitorAds: ad_reached_countries defaults to IE (JSON array)", q.ad_reached_countries === JSON.stringify(["IE"]));
        check("searchCompetitorAds: search_terms is the name", q.search_terms === "Iron Gym Clonmel");
        check(
          "searchCompetitorAds: fields mask (incl. page_name/page_id for the advertiser-page-match filter)",
          q.fields ===
            "id,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_captions,ad_delivery_start_time,ad_delivery_stop_time,publisher_platforms,ad_snapshot_url,page_name,page_id",
        );
        check("searchCompetitorAds: limit=25", q.limit === "25");
        check("searchCompetitorAds: access_token", call.token === "test-token");
      },
    );
  });

  // Explicit country overrides the "IE" default.
  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => ({ data: [] }),
      async (calls) => {
        const result = await searchCompetitorAds("Some Competitor", "FR");
        check("searchCompetitorAds: empty data[] -> ok:true, ads:[]", result.ok === true && (result as { ok: true; ads: unknown[] }).ads.length === 0);
        check("searchCompetitorAds: explicit country reflected in ad_reached_countries", calls[0].params.ad_reached_countries === JSON.stringify(["FR"]));
        check("searchCompetitorAds: a 60 s limit", calls[0].timeoutMs === 60_000);
      },
    );
  });

  // ════════════════════════════════════════════════════════════════════
  // Failure modes — Meta {error:{message}} body (even on a 200), HTTP 429,
  // and a throwing fetch all resolve to {ok:false,...} — NEVER throw.
  // ════════════════════════════════════════════════════════════════════
  await withApiKey("test-token", async () => {
    await withFakeMeta(
      // Meta can ride an `error` object on a 200 -- checked BEFORE the status
      () => fakeReply(200, { error: { message: "Invalid OAuth access token.", code: 190 } }),
      async () => {
        const result = await searchCompetitorAds("Iron Gym Clonmel");
        check("searchCompetitorAds: Meta {error:{message}} body -> ok:false", result.ok === false);
        check(
          "searchCompetitorAds: error message passed through verbatim",
          !result.ok && result.error === "Invalid OAuth access token.",
        );
      },
    );
  });

  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => fakeReply(429, "Please reduce the amount of calls."),
      async () => {
        const result = await searchCompetitorAds("Iron Gym Clonmel");
        check("searchCompetitorAds: HTTP 429 -> ok:false", result.ok === false);
        check(
          "searchCompetitorAds: no Graph error -> the status and raw body",
          !result.ok && result.error === "searchCompetitorAds failed (429): Please reduce the amount of calls.",
        );
      },
    );
  });

  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => {
        throw new TypeError("network down");
      },
      async () => {
        await assert.doesNotReject(async () => {
          const result = await searchCompetitorAds("Iron Gym Clonmel");
          check("searchCompetitorAds: network failure -> ok:false (never throws)", result.ok === false && result.error === "searchCompetitorAds failed: network down");
        });
      },
    );
  });

  // ════════════════════════════════════════════════════════════════════
  // searchCompetitorAdsByPageId (exact Page-ID ad matching, Task 1) --
  // same contract as searchCompetitorAds above, except it scopes the search
  // by `search_page_ids` (a JSON-array string containing the ONE page id,
  // encoded exactly like ad_reached_countries) instead of `search_terms`.
  // ════════════════════════════════════════════════════════════════════
  await withApiKey(undefined, async () => {
    await withFakeMeta(
      () => {
        throw new Error("Meta must not be called when unconfigured");
      },
      async (calls) => {
        const result = await searchCompetitorAdsByPageId("1234567890", "IE");
        check(
          "searchCompetitorAdsByPageId: not_configured",
          result.ok === false && result.error === "not_configured",
        );
        check("searchCompetitorAdsByPageId: missing token -> zero Graph calls made", calls.length === 0);
      },
    );
  });

  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => ({
            data: [
              {
                id: "ad-9",
                ad_creative_bodies: ["50% off this month only"],
                publisher_platforms: ["facebook"],
                ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=ad-9",
                ad_delivery_start_time: "2026-03-01T00:00:00Z",
                page_name: "Iron Gym Clonmel",
                page_id: "1234567890",
              },
            ],
          }),
      async (calls) => {
        const result = await searchCompetitorAdsByPageId("1234567890", "IE");
        check("searchCompetitorAdsByPageId: ok:true", result.ok === true);
        if (result.ok) {
          check("searchCompetitorAdsByPageId: maps data[] -> AdLite[]", result.ads.length === 1);
          const [ad] = result.ads;
          check("searchCompetitorAdsByPageId: adId <- id", ad.adId === "ad-9");
          check("searchCompetitorAdsByPageId: pageId <- page_id", ad.pageId === "1234567890");
          check("searchCompetitorAdsByPageId: pageName <- page_name", ad.pageName === "Iron Gym Clonmel");
          check(
            "searchCompetitorAdsByPageId: bodies <- ad_creative_bodies",
            ad.bodies.length === 1 && ad.bodies[0] === "50% off this month only",
          );
        }

        // ── request shape ──
        const call = calls[0];
        const q = call.params;
        check("searchCompetitorAdsByPageId: hits the ads_archive endpoint", call.method === "GET" && call.path === "ads_archive");
        check("searchCompetitorAdsByPageId: ad_type=ALL", q.ad_type === "ALL");
        check("searchCompetitorAdsByPageId: ad_reached_countries reflects the given country (JSON array)", q.ad_reached_countries === JSON.stringify(["IE"]));
        check(
          "searchCompetitorAdsByPageId: search_page_ids is a JSON-array string containing the one page id, like ad_reached_countries",
          q.search_page_ids === JSON.stringify(["1234567890"]),
        );
        check("searchCompetitorAdsByPageId: does NOT send search_terms", !("search_terms" in q));
        check(
          "searchCompetitorAdsByPageId: same fields mask as searchCompetitorAds",
          q.fields ===
            "id,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_captions,ad_delivery_start_time,ad_delivery_stop_time,publisher_platforms,ad_snapshot_url,page_name,page_id",
        );
        check("searchCompetitorAdsByPageId: limit=25", q.limit === "25");
        check("searchCompetitorAdsByPageId: access_token", call.token === "test-token");
      },
    );
  });

  await withApiKey("test-token", async () => {
    await withFakeMeta(
      () => fakeReply(429, "Please reduce the amount of calls."),
      async () => {
        const result = await searchCompetitorAdsByPageId("1234567890", "IE");
        check("searchCompetitorAdsByPageId: non-ok Meta response -> ok:false", result.ok === false);
      },
    );
  });

  console.log(`\nadLibrary: ${passed} checks passed.`);
})();

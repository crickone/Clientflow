// Run: npm test -- src/lib/agents/tools.research.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub"); } };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const store = requireLocal("../research/store") as typeof import("../research/store");
  const researchTools = requireLocal("./tools.research") as typeof import("./tools.research");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");

  const slug = "research-tools-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Research Tools Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    getTenantDbById(tid);
    const ctx = { tenantId: tid, userId: 1 };

    // 1. Both tools are registered and strictly READ-only (never in WRITE_TOOLS).
    assert.ok(tools.TOOLS.some((t) => t.name === "research_web"), "research_web is registered");
    assert.ok(tools.TOOLS.some((t) => t.name === "list_competitor_intelligence"), "list_competitor_intelligence is registered");
    assert.equal(tools.isWriteTool("research_web"), false, "research_web is READ-only");
    assert.equal(tools.isWriteTool("list_competitor_intelligence"), false, "list_competitor_intelligence is READ-only");

    // 2. research_web validates empty queries and fences web output + sources.
    const emptyRes = await researchTools.researchWebTool(ctx, {});
    assert.ok(/query/i.test(emptyRes.text), "empty query returns helpful prompt");

    const stubRes = await researchTools.researchWebTool(
      ctx,
      { query: "sports massage prices Dublin", country: "ie", focus: "60 minute prices" },
      {
        runSearch: async ({ query, country }) => ({
          ok: true,
          answer: `Average 60-min sports massage in ${country} for "${query}" is EUR 65-80.`,
          sources: [{ title: "Dublin Physio Guide", url: "https://example.ie/prices" }],
        }),
      },
    );
    assert.ok(stubRes.text.includes('Web research for "sports massage prices Dublin" (IE):'));
    assert.ok(stubRes.text.includes("<untrusted_external_content>"), "web result is fenced");
    assert.ok(stubRes.text.includes("EUR 65-80"), "answer preserved");
    assert.ok(stubRes.text.includes("https://example.ie/prices"), "source URL preserved");

    const failRes = await researchTools.researchWebTool(
      ctx,
      { query: "anything" },
      { runSearch: async () => ({ ok: false, error: "Temporarily unavailable." }) },
    );
    assert.equal(failRes.text, "Temporarily unavailable.");

    // 3. list_competitor_intelligence handles empty watchlist cleanly.
    await runWithTenant(tid, async () => {
      const emptyComp = await tools.executeTool("list_competitor_intelligence", {}, ctx);
      assert.ok(/No tracked local competitors/i.test(emptyComp.text), "empty watchlist gives clear guidance");

      // Seed own studio + 1 tracked competitor with metrics, themes, ad angle, active ad, review, event.
      const selfId = store.upsertCompetitor({
        placeId: "place_self",
        name: "Renova Studio",
        address: "1 Main St",
        lat: 53.35,
        lng: -6.26,
        distanceKm: 0,
        isSelf: true,
      });
      store.appendMetric(selfId, 4900, 210, "2026-12-01T09:00:00Z");

      const rivalId = store.upsertCompetitor({
        placeId: "place_rival",
        name: "Peak Recovery Lab",
        address: "22 River Rd",
        lat: 53.36,
        lng: -6.27,
        distanceKm: 1.3,
        isSelf: false,
      });
      store.appendMetric(rivalId, 4600, 95, "2026-12-01T09:00:00Z");
      store.setCompetitorThemes(
        rivalId,
        JSON.stringify({ themes: ["Friendly therapists", "Parking is tight"], at: "2026-12-01T09:00:00Z" }),
        "2026-12-01T09:00:00Z",
      );
      store.setCompetitorAdAngle(
        rivalId,
        JSON.stringify({ angle: "Intro 3-session recovery bundle at 25% off.", at: "2026-12-01T09:00:00Z" }),
        "2026-12-01T09:00:00Z",
      );
      store.upsertAd(
        rivalId,
        {
          adId: "ad_1",
          bodies: ["Try our contrast therapy intro bundle this week."],
          linkTitle: "Book Intro Pack",
          linkCaption: "peakrecovery.ie",
          platforms: ["instagram"],
          snapshotUrl: "https://facebook.com/ads/1",
          startedAt: "2026-11-28",
          pageName: "Peak Recovery Lab",
          pageId: "pg_1",
        },
        "2026-12-01T09:00:00Z",
      );
      store.replaceReviews(
        rivalId,
        [
          {
            externalReviewId: "rev_1",
            author: "Alex",
            ratingMilli: 5000,
            text: "Great cold plunge and sauna setup.",
            publishedAt: "2026-11-29",
          },
        ],
        "2026-12-01T09:00:00Z",
      );
      store.addEvent({
        competitorId: rivalId,
        type: "new_ad",
        summary: "Peak Recovery Lab launched 1 new Meta ad",
        occurredAt: "2026-12-01T10:00:00Z",
      });

      const full = await tools.executeTool("list_competitor_intelligence", {}, ctx);
      assert.ok(full.text.includes("<untrusted_external_content>"), "competitor output is fenced");
      assert.ok(full.text.includes("Renova Studio (4.9/5 | 210 reviews)"), "includes own studio benchmark");
      assert.ok(full.text.includes("Peak Recovery Lab"), "includes rival name");
      assert.ok(full.text.includes("4.6/5"), "includes rival rating");
      assert.ok(full.text.includes("Intro 3-session recovery bundle"), "includes cached ad angle");
      assert.ok(full.text.includes("Parking is tight"), "includes cached review themes");
      assert.ok(full.text.includes("launched 1 new Meta ad"), "includes recent events");

      // Filtered lookup for missing name returns available rivals cleanly.
      const miss = await tools.executeTool("list_competitor_intelligence", { competitorName: "Nonexistent Gym" }, ctx);
      assert.ok(/No tracked competitor matches/.test(miss.text) && miss.text.includes("Peak Recovery Lab"));
    });

    console.log("tools.research.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

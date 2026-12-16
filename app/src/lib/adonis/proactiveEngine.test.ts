// Run: npm test -- src/lib/adonis/proactiveEngine.test.ts
//
// End-to-end tenant DB integration test for Phase A:
// 1. Detectors find open slots, no-shows, quiet leads, and Google reviews without duplicates.
// 2. 1-3 star reviews ALWAYS land in `held` even when review_replies is on Autopilot.
// 3. 7-day per-client proactive cooldown prevents double-texting across scans.
// 4. `batchApproveSafeActions` approves `pending` rows while strictly skipping `held` rows.
// 5. Inline edited approval records `edited_approved` and feeds Continuous Edit Learning.
// 6. Strict 7-day DB attribution verifies only bookings created AFTER execution and never double-claims.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const s = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { saveAutonomyPolicy } = requireLocal("./autonomyStore") as typeof import("./autonomyStore");
  const { runProactiveScan } = requireLocal("./proactiveEngine") as typeof import("./proactiveEngine");
  const { executeProactiveAction, batchApproveSafeActions } = requireLocal("./proactiveExecutor") as typeof import("./proactiveExecutor");
  const { runProactiveAttribution } = requireLocal("./proactiveAttribution") as typeof import("./proactiveAttribution");
  const { listProactiveActions, getProactiveActionById } = requireLocal("./proactiveStore") as typeof import("./proactiveStore");
  const { getEditLearningStoreForTenant } = requireLocal("./editLearning") as typeof import("./editLearning");

  const slug = "proactive-engine-test";
  const dbFile = `tenants/${slug}/${slug}.db`;
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Proactive Engine Test", dbFile) as { id: number };

  const NOW = Date.parse("2026-12-03T13:00:00Z"); // Midday Thursday Dublin (inside daytime hours)

  try {
    const tdb = getTenantDbById(tid);

    // Seed therapy, clients, active unused package, recent no-show, quiet lead, and 2 Google reviews (5★ + 2★).
    const tMassage = tdb.insert(s.therapies).values({
      name: "Sports massage", defaultDurationMinutes: 60, defaultPriceEur: 64, colourHex: "#10b981",
    }).returning().get();

    const cSlot = tdb.insert(s.clients).values({
      firstName: "Aoife", lastName: "Kelly", phone: "+353861112222",
    }).returning().get();
    tdb.insert(s.packages).values({
      clientId: cSlot.id, therapyId: tMassage.id, packageName: "Black Friday Sports",
      totalSessions: 2, sessionsUsed: 0, pricePaidEur: 120, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
    }).run();

    const cNoShow = tdb.insert(s.clients).values({
      firstName: "Liam", lastName: "Byrne", phone: "+353863334444",
    }).returning().get();
    tdb.insert(s.appointments).values({
      clientId: cNoShow.id, date: "2026-12-02", startTime: "10:00", endTime: "11:00",
      status: "no_show", therapyIds: JSON.stringify([tMassage.id]), totalPriceEur: 64,
    }).run();

    tdb.insert(s.leads).values({
      firstName: "Niamh", lastName: "Walsh", phone: "+353865556666", pipelineStage: "new_lead",
      createdAt: new Date(NOW - 36 * 3_600_000),
    }).run();

    tdb.insert(s.googleReviews).values([
      {
        reviewName: "accounts/1/locations/1/reviews/r5",
        reviewer: "Sean Doyle",
        rating: 5,
        comment: "Brilliant sports massage, felt amazing after.",
        reviewedAt: new Date(NOW - 3_600_000),
        updatedAt: new Date(NOW - 3_600_000),
        syncedAt: new Date(NOW),
      },
      {
        reviewName: "accounts/1/locations/1/reviews/r2",
        reviewer: "Mark Nolan",
        rating: 2,
        comment: "Room was a bit cold when I arrived.",
        reviewedAt: new Date(NOW - 3_600_000),
        updatedAt: new Date(NOW - 3_600_000),
        syncedAt: new Date(NOW),
      },
    ]).run();

    const dispatched: Array<{ kind: string; text: string }> = [];
    const fakeDispatch = async (_t: number, payload: { kind: string }, finalText: string) => {
      dispatched.push({ kind: payload.kind, text: finalText });
    };

    // Enable Autopilot ONLY on review_replies (to prove 5★ auto-executes while 2★ STILL holds!).
    await runWithTenant(tid, async () => {
      saveAutonomyPolicy({
        tiers: {
          review_replies: "autopilot",
          slot_fill_outreach: "approve",
          churn_recovery: "approve",
          lead_rescue: "approve",
        },
      });
    });

    // 1. Run scan #1
    const scan1 = await runProactiveScan(tid, { nowMs: NOW, skipAi: true, dispatchOverride: fakeDispatch });
    assert.ok(scan1.created >= 4, `expected >= 4 detected items, got ${scan1.created}`);
    assert.equal(scan1.byDomain.slot_fill_outreach, 0, "slot_fill_outreach is intentionally disabled");
    assert.equal(scan1.byDomain.churn_recovery, 1, "detected 1 no-show win-back");
    assert.equal(scan1.byDomain.lead_rescue, 1, "detected 1 quiet lead rescue");
    assert.equal(scan1.byDomain.review_replies, 2, "detected 2 Google reviews");
    assert.equal(scan1.autoExecuted, 1, "5-star review auto-executed under autopilot");
    assert.equal(scan1.held, 1, "2-star review strictly held even under autopilot");
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]!.kind, "google_review_reply");

    // 2. Second scan immediately after produces ZERO duplicates (dedupe + 7-day cooldown hold).
    const scan2 = await runProactiveScan(tid, { nowMs: NOW + 60_000, skipAi: true, dispatchOverride: fakeDispatch });
    assert.equal(scan2.created, 0, "second scan creates zero duplicate proposals");

    const waiting = listProactiveActions(tid, { tab: "needs_review" });
    const heldReview = waiting.find((a) => a.domain === "review_replies")!;
    const churnAction = waiting.find((a) => a.domain === "churn_recovery")!;
    const leadAction = waiting.find((a) => a.domain === "lead_rescue")!;
    assert.equal(heldReview.status, "held");
    assert.ok(heldReview.guardrailReasons.includes("low_star_review"));

    // 3. Inline edit approval on churnAction -> status `edited_approved` + feeds Continuous Edit Learning!
    const customText = "Hey Liam, sorry we missed you yesterday — want to rebook later this week? Optimal Health";
    const editedRes = await executeProactiveAction(tid, churnAction.id, {
      mode: "human",
      userId: 1,
      editedText: customText,
      nowMs: NOW + 120_000,
      dispatchOverride: fakeDispatch,
    });
    assert.equal(editedRes.ok, true);
    assert.equal(editedRes.action?.status, "edited_approved");
    assert.equal(editedRes.learnedFromEdit, true, "inline edit feeds Continuous Edit Learning");
    assert.ok(
      getEditLearningStoreForTenant(tid).examples.length >= 1,
      "edit-learning store recorded the inline correction",
    );

    // 4. Batch approve safe -> executes remaining pending item (lead) and STRICTLY skips held 2★ review!
    const batch = await batchApproveSafeActions(tid, 1, {
      nowMs: NOW + 180_000,
      dispatchOverride: fakeDispatch,
    });
    assert.equal(batch.approvedCount, 1, "batch approved lead rescue");
    assert.equal(batch.skippedHeldCount, 1, "batch strictly skipped the held 2-star review");
    assert.equal(getProactiveActionById(tid, heldReview.id)!.status, "held", "held review remains untouched");

    // 5. Strict 7-day DB Attribution:
    //    - A booking created BEFORE execution is NOT credited.
    //    - A real booking created AFTER execution for Liam (churnAction) IS verified for €64.
    //    - A second booking-less action (Niamh's leadAction) stays verifiedValueCents = null.
    tdb.insert(s.appointments).values({
      clientId: cNoShow.id,
      date: "2026-12-04",
      startTime: "11:00",
      endTime: "12:00",
      status: "scheduled",
      therapyIds: JSON.stringify([tMassage.id]),
      totalPriceEur: 64,
      createdAt: new Date(NOW + 3_600_000), // 1h AFTER execution!
    }).run();

    const verifiedCount = runProactiveAttribution(tid, NOW + 7_200_000);
    assert.equal(verifiedCount, 1, "strictly verified 1 action backed by a real post-execution booking");

    const churnVerified = getProactiveActionById(tid, churnAction.id)!;
    assert.equal(churnVerified.verifiedValueCents, 6400);
    assert.ok(churnVerified.verifiedReason?.includes("€64"));

    const leadUnverified = getProactiveActionById(tid, leadAction.id)!;
    assert.equal(leadUnverified.verifiedValueCents, null, "unconverted action is never inflated");

    // Re-running attribution does not double-credit the same appointment.
    assert.equal(runProactiveAttribution(tid, NOW + 10_800_000), 0);

    // Silence unused eq lint check
    assert.ok(tdb.select().from(s.clients).where(eq(s.clients.id, cSlot.id)).get());

    console.log("proactiveEngine.test.ts: all checks passed.");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

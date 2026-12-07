// Run: npm test -- src/lib/outreach/outreach.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

import type { SendEmailFn } from "./runner";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error(
          "next/navigation.redirect() stub called unexpectedly in outreach.test.ts",
        );
      },
    };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return {
      headers: () => {
        throw new Error("no request");
      },
      cookies: () => {
        throw new Error("no request");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { closeTenantConn, getTenantDbById, runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { setBusinessProfile } = requireLocal(
    "../businessProfile",
  ) as typeof import("../businessProfile");
  const { getPipeline } = requireLocal(
    "../pipeline/pipelineRepo",
  ) as typeof import("../pipeline/pipelineRepo");
  const {
    OUTREACH_HARD_DAILY_CAP,
    OUTREACH_SPACING_MS,
    addBusinessDaysMs,
  } = requireLocal("./model") as typeof import("./model");
  const store = requireLocal("./store") as typeof import("./store");
  const token = requireLocal("./token") as typeof import("./token");
  const promote = requireLocal("./promote") as typeof import("./promote");
  const runner = requireLocal("./runner") as typeof import("./runner");

  const slug = `outreach-test-${process.pid}`;
  const dbFile = `tenants/${slug}/${slug}.db`;
  const prevSecret = process.env.EMAIL_TOKEN_SECRET;

  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare(
      "INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id",
    )
    .get(slug, "Navan Recovery Studio", dbFile) as { id: number };
  const tid = t.id;

  const cleanup = () => {
    if (prevSecret === undefined) {
      delete process.env.EMAIL_TOKEN_SECRET;
    } else {
      process.env.EMAIL_TOKEN_SECRET = prevSecret;
    }
    closeTenantConn(dbFile);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), {
        recursive: true,
        force: true,
      });
    } catch {
      // best effort
    }
  };

  try {
    getTenantDbById(tid);
    process.env.EMAIL_TOKEN_SECRET = "outreach-integration-test-secret-0123456789";

    await runWithTenant(tid, async () => {
      setBusinessProfile({
        businessName: "Navan Recovery Studio",
        tagline: "Recovery and performance studio",
        location: "Navan, Co. Meath",
        phone: "046 900 1234",
        website: "https://navanrecovery.ie",
        email: "hello@navanrecovery.ie",
        signupUrl: "",
        brief: "Local contrast therapy and recovery studio in Navan.",
        voiceNotes: "",
        marketingBrain: "",
        policies: "",
        faqs: [],
      });

      // ── 1. Campaign CRUD + prospect upsert dedupe + cross-campaign prior-contact ──
      const campA = store.createOutreachCampaign({
        name: "Navan Corporate Q1",
        locationQuery: "Navan, Co. Meath",
        radiusKm: 99, // clamped to 50
        keywords: ["solicitors", "accountants", "Solicitors"],
        offerPitch: "Corporate team recovery passes for local offices.",
        followUpCount: 2,
        followUpGapDays: 4,
        dailySendCap: 2,
      });
      assert.equal(campA.radiusKm, 50);
      assert.equal(campA.dailySendCap, 2);
      assert.equal(campA.status, "draft");
      assert.deepEqual(JSON.parse(campA.keywordsJson), ["solicitors", "accountants"]);

      const fetchedCampA = store.getOutreachCampaign(campA.id);
      assert.ok(fetchedCampA);
      assert.equal(fetchedCampA.name, "Navan Corporate Q1");

      const updatedCampA = store.updateOutreachCampaign(campA.id, {
        name: "Navan Corporate Wellness Q1",
        radiusKm: 15,
      });
      assert.equal(updatedCampA?.name, "Navan Corporate Wellness Q1");
      assert.equal(updatedCampA?.radiusKm, 15);
      assert.equal(store.listOutreachCampaigns().length, 1);

      const p1First = store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "place_acme_1",
        businessName: "Acme Solicitors",
        category: "Law firm",
        address: "10 Trimgate St, Navan",
        distanceKm: 1.2,
        rating: 4.5,
        websiteUrl: "https://www.acmelaw.ie",
        email: "info@acmelaw.ie",
      });
      assert.equal(p1First.created, true);
      assert.equal(p1First.prospect.websiteDomain, "acmelaw.ie");

      assert.equal(store.selectOutreachProspects([p1First.prospect.id]), 1);

      // Re-upserting same (campaignId, placeId) updates Places metadata without
      // clobbering operator selection status or creating a duplicate row.
      const p1Second = store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "place_acme_1",
        businessName: "Acme Solicitors LLP",
        rating: 4.8,
        phone: "046 901 9999",
        websiteUrl: "https://www.acmelaw.ie",
      });
      assert.equal(p1Second.created, false);
      assert.equal(p1Second.prospect.id, p1First.prospect.id);
      assert.equal(p1Second.prospect.businessName, "Acme Solicitors LLP");
      assert.equal(p1Second.prospect.rating, 4.8);
      assert.equal(p1Second.prospect.phone, "046 901 9999");
      assert.equal(p1Second.prospect.status, "selected");
      assert.equal(store.listOutreachProspects(campA.id).length, 1);

      // Cross-campaign prior-contact detection
      const campB = store.createOutreachCampaign({
        name: "Meath Legal Q2",
        locationQuery: "Meath",
      });
      const p1InB = store.upsertOutreachProspect({
        campaignId: campB.id,
        placeId: "place_acme_1",
        businessName: "Acme Solicitors LLP",
        websiteUrl: "https://acmelaw.ie",
        email: "hr@acmelaw.ie",
      });
      assert.equal(p1InB.created, true);

      let priorForB = store.listPriorContactedKeys(campB.id);
      assert.equal(priorForB.placeIds.has("place_acme_1"), false);
      assert.equal(priorForB.domains.has("acmelaw.ie"), false);

      store.updateOutreachProspect(p1First.prospect.id, {
        status: "sent",
        lastContactedAt: Date.parse("2026-12-01T10:00:00Z"),
      });

      priorForB = store.listPriorContactedKeys(campB.id);
      assert.equal(priorForB.placeIds.has("place_acme_1"), true);
      assert.equal(priorForB.domains.has("acmelaw.ie"), true);

      const priorForA = store.listPriorContactedKeys(campA.id);
      assert.equal(priorForA.placeIds.has("place_acme_1"), false);
      assert.equal(priorForA.domains.has("acmelaw.ie"), false);

      assert.equal(store.deleteOutreachCampaign(campB.id), true);
      assert.equal(store.getOutreachCampaign(campB.id), null);

      // ── 2. Corporate-domain vs free-webmail suppression ──
      const supCorp = store.addSuppression({
        email: "Info@AcmeLaw.ie",
        reason: "manual",
      });
      assert.equal(supCorp.email, "info@acmelaw.ie");
      assert.equal(supCorp.domain, "acmelaw.ie");

      assert.equal(store.isSuppressed("info@acmelaw.ie", "acmelaw.ie"), true);
      assert.equal(store.isSuppressed("hr@acmelaw.ie", "acmelaw.ie"), true);
      assert.equal(store.isSuppressed("hr@acmelaw.ie", null), true);

      // Approving a colleague on the suppressed corporate domain must fail.
      const campSupCheck = store.createOutreachCampaign({
        name: "Suppression Check",
        locationQuery: "Navan",
      });
      const colleague = store.upsertOutreachProspect({
        campaignId: campSupCheck.id,
        placeId: "place_acme_colleague",
        businessName: "Acme Branch",
        websiteUrl: "https://acmelaw.ie",
        email: "hr@acmelaw.ie",
      }).prospect;
      store.saveDraftMessages(campSupCheck.id, colleague.id, [
        { step: 1, subject: "Hello", bodyText: "Quick note." },
      ]);
      assert.throws(() => store.approveProspectMessages(colleague.id), /suppression/i);

      // Free-webmail suppression blocks only the exact email, never the domain.
      const supGmail = store.addSuppression({
        email: "Owner@Gmail.com",
        reason: "manual",
      });
      assert.equal(supGmail.email, "owner@gmail.com");
      assert.equal(supGmail.domain, null);
      assert.equal(store.isSuppressed("owner@gmail.com", "gmail.com"), true);
      assert.equal(store.isSuppressed("other@gmail.com", "gmail.com"), false);
      assert.equal(store.isSuppressed("other@gmail.com", null), false);
      assert.throws(
        () => store.addSuppression({ domain: "gmail.com", reason: "manual" }),
        /free webmail/i,
      );

      store.deleteOutreachCampaign(campSupCheck.id);
      store.deleteOutreachCampaign(campA.id);

      // ── 3. Signed unsubscribe token + suppression + future step cancellation ──
      const campUnsub = store.createOutreachCampaign({
        name: "Unsubscribe Test",
        locationQuery: "Navan",
        status: "draft",
      });
      const unsubP1 = store.upsertOutreachProspect({
        campaignId: campUnsub.id,
        placeId: "place_river_1",
        businessName: "River Physio",
        websiteUrl: "https://riverphysio.ie",
        email: "team@riverphysio.ie",
      }).prospect;
      const unsubColleague = store.upsertOutreachProspect({
        campaignId: campUnsub.id,
        placeId: "place_river_2",
        businessName: "River Physio Annex",
        websiteUrl: "https://riverphysio.ie",
        email: "reception@riverphysio.ie",
      }).prospect;

      store.saveDraftMessages(campUnsub.id, unsubP1.id, [
        { step: 1, subject: "Local physio partnership", bodyText: "Step 1 body" },
        { step: 2, subject: "Re: Local physio partnership", bodyText: "Step 2 body" },
      ]);
      store.approveProspectMessages(unsubP1.id, Date.parse("2026-12-08T09:00:00Z"));

      store.saveDraftMessages(campUnsub.id, unsubColleague.id, [
        { step: 1, subject: "Local physio partnership", bodyText: "Colleague Step 1" },
      ]);
      store.approveProspectMessages(
        unsubColleague.id,
        Date.parse("2026-12-08T09:00:00Z"),
      );

      const signedTok = token.signOutreachUnsubscribeToken({
        tenantId: tid,
        prospectId: unsubP1.id,
        email: "TEAM@riverphysio.ie",
      });
      assert.ok(signedTok, "signed token minted when EMAIL_TOKEN_SECRET is set");

      const verified = token.readOutreachUnsubscribeToken(signedTok);
      assert.deepEqual(verified, {
        tenantId: tid,
        prospectId: unsubP1.id,
        email: "team@riverphysio.ie",
      });

      // Tampered signature and tampered payload must both be rejected.
      const [payloadPart, sigPart] = signedTok.split(".");
      const badSigChar = sigPart[0] === "a" ? "b" : "a";
      assert.equal(
        token.readOutreachUnsubscribeToken(`${payloadPart}.${badSigChar}${sigPart.slice(1)}`),
        null,
      );
      const fakePayload = Buffer.from(
        JSON.stringify({ k: "outreach_unsub", t: tid, p: unsubP1.id, e: "other@evil.ie" }),
        "utf8",
      ).toString("base64url");
      assert.equal(token.readOutreachUnsubscribeToken(`${fakePayload}.${sigPart}`), null);
      assert.equal(token.readOutreachUnsubscribeToken("not-a-token"), null);

      // Unset secret fails closed gracefully.
      const savedSecret = process.env.EMAIL_TOKEN_SECRET;
      delete process.env.EMAIL_TOKEN_SECRET;
      assert.equal(
        token.signOutreachUnsubscribeToken({
          tenantId: tid,
          prospectId: unsubP1.id,
          email: "team@riverphysio.ie",
        }),
        null,
      );
      assert.equal(token.readOutreachUnsubscribeToken(signedTok), null);
      process.env.EMAIL_TOKEN_SECRET = savedSecret;

      // Apply verified unsubscribe claim (exact action performed by /api/outreach/unsubscribe).
      store.addSuppression({
        email: verified.email,
        reason: "unsubscribed",
        sourceProspectId: verified.prospectId,
      });

      assert.equal(store.getOutreachProspect(unsubP1.id)?.status, "unsubscribed");
      assert.equal(store.getOutreachProspect(unsubColleague.id)?.status, "unsubscribed");
      for (const m of store.listProspectMessages(unsubP1.id)) {
        assert.equal(m.status, "cancelled");
        assert.equal(m.scheduledFor, null);
      }
      for (const m of store.listProspectMessages(unsubColleague.id)) {
        assert.equal(m.status, "cancelled");
      }
      assert.equal(store.isSuppressed("anyone@riverphysio.ie"), true);

      store.deleteOutreachCampaign(campUnsub.id);

      // ── 4 & 5. Runner business hours, pacing, follow-up promotion, daily caps, threading ──
      const campSend = store.createOutreachCampaign({
        name: "Navan Offices Dec",
        locationQuery: "Navan",
        followUpCount: 2,
        followUpGapDays: 4,
        dailySendCap: 2,
        status: "active",
      });

      const mkApprovedProspect = (
        campaignId: number,
        idx: number,
        emailAddr: string,
        domain: string,
        approvedAtMs: number,
        stepCount = 3,
      ) => {
        const p = store.upsertOutreachProspect({
          campaignId,
          placeId: `place_${campaignId}_${idx}`,
          businessName: `Business ${idx}`,
          websiteUrl: `https://${domain}`,
          email: emailAddr,
        }).prospect;
        const steps = Array.from({ length: stepCount }, (_, s) => ({
          step: s + 1,
          subject: s === 0 ? `Wellness for Business ${idx}` : `Re: Wellness for Business ${idx}`,
          bodyText: `Hi team at Business ${idx}, step ${s + 1} note.`,
        }));
        store.saveDraftMessages(campaignId, p.id, steps, approvedAtMs);
        store.approveProspectMessages(p.id, approvedAtMs);
        return p;
      };

      const tue0800 = Date.parse("2026-12-08T08:00:00Z"); // Tuesday winter (Dublin = UTC)
      const pSuppressedMidFlight = mkApprovedProspect(
        campSend.id,
        0,
        "office@blockedfirm.ie",
        "blockedfirm.ie",
        tue0800,
      );
      const pSend1 = mkApprovedProspect(
        campSend.id,
        1,
        "hr@firm1.ie",
        "firm1.ie",
        tue0800 + 1000,
      );
      const pSend2 = mkApprovedProspect(
        campSend.id,
        2,
        "hr@firm2.ie",
        "firm2.ie",
        tue0800 + 2000,
      );
      const pSend3 = mkApprovedProspect(
        campSend.id,
        3,
        "hr@firm3.ie",
        "firm3.ie",
        tue0800 + 3000,
      );

      // Simulate out-of-band suppression row added after approval (leaving queued row
      // in place) to verify runner skips/cancels it without starving the campaign.
      db.insert(schema.outreachSuppressions)
        .values({
          email: "office@blockedfirm.ie",
          domain: "blockedfirm.ie",
          reason: "manual",
          createdAt: tue0800 + 5000,
        })
        .run();

      const sentPayloads: Array<{
        to: string | string[];
        subject: string;
        html: string;
        text?: string;
        gmailThread?: { threadId?: string; inReplyTo?: string; references?: string };
      }> = [];
      let sendSeq = 0;
      const mockSend: SendEmailFn = async (_tenantId, opts) => {
        sendSeq++;
        sentPayloads.push({
          to: opts.to,
          subject: opts.subject,
          html: opts.html,
          text: opts.text,
          gmailThread: opts.gmailThread,
        });
        return {
          ok: true,
          id: `provider-msg-${sendSeq}`,
          threadId: opts.gmailThread?.threadId ?? `thread-${sendSeq}`,
        };
      };

      // 4. Outside weekday business hours sends 0.
      const sat1100 = Date.parse("2026-12-05T11:00:00Z"); // Saturday 11:00 Dublin
      const mon2100 = Date.parse("2026-12-07T21:00:00Z"); // Monday 21:00 Dublin
      const tue0829 = Date.parse("2026-12-08T08:29:00Z"); // Tuesday 08:29 Dublin
      const tue1730 = Date.parse("2026-12-08T17:30:00Z"); // Tuesday 17:30 Dublin

      for (const outsideMs of [sat1100, mon2100, tue0829, tue1730]) {
        const res = await runner.runOutreachTickForTenant(tid, {
          nowMs: outsideMs,
          baseUrl: "https://app.navanrecovery.ie",
          send: mockSend,
        });
        assert.equal(res.sent, 0, `expected 0 sends outside window at ${new Date(outsideMs).toISOString()}`);
      }
      assert.equal(sentPayloads.length, 0);

      // Unconfigured tenant email without injected send returns 0 inside window.
      const tue1000 = Date.parse("2026-12-08T10:00:00Z"); // Tuesday 10:00 Dublin
      const unconfiguredRes = await runner.runOutreachTickForTenant(tid, {
        nowMs: tue1000,
        baseUrl: "https://app.navanrecovery.ie",
      });
      assert.equal(unconfiguredRes.sent, 0);

      // 5a. Tuesday 10:00 Dublin: cancels suppressed P0 and sends P1 Step 1.
      const tick1 = await runner.runOutreachTickForTenant(tid, {
        nowMs: tue1000,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tick1.sent, 1);
      assert.equal(tick1.pausedCampaigns, 0);
      assert.equal(sentPayloads.length, 1);
      assert.equal(sentPayloads[0].to, "hr@firm1.ie");
      assert.equal(sentPayloads[0].subject, "Wellness for Business 1");
      assert.equal(sentPayloads[0].gmailThread, undefined);
      assert.ok(sentPayloads[0].html.includes("Navan Recovery Studio"));
      assert.ok(
        sentPayloads[0].text?.includes(
          "https://app.navanrecovery.ie/api/outreach/unsubscribe?token=",
        ),
      );

      // Extract unsubscribe token from rendered text and verify it decodes cleanly.
      const tokenMatch = /\/api\/outreach\/unsubscribe\?token=([^\s]+)/.exec(
        sentPayloads[0].text ?? "",
      );
      assert.ok(tokenMatch?.[1], "unsubscribe link contains token");
      const decodedLinkClaim = token.readOutreachUnsubscribeToken(
        decodeURIComponent(tokenMatch[1]),
      );
      assert.deepEqual(decodedLinkClaim, {
        tenantId: tid,
        prospectId: pSend1.id,
        email: "hr@firm1.ie",
      });

      // Suppressed P0 was cancelled cleanly rather than starving P1.
      assert.equal(store.getOutreachProspect(pSuppressedMidFlight.id)?.status, "unsubscribed");
      for (const m of store.listProspectMessages(pSuppressedMidFlight.id)) {
        assert.equal(m.status, "cancelled");
      }

      // P1 Step 1 sent, Step 2 promoted to queued (+4 business days = Mon 2026-12-14 10:00 Dublin), Step 3 still approved.
      const p1MsgsAfterStep1 = store.listProspectMessages(pSend1.id);
      assert.equal(p1MsgsAfterStep1[0].status, "sent");
      assert.equal(p1MsgsAfterStep1[0].sentAt, tue1000);
      assert.equal(p1MsgsAfterStep1[0].providerMessageId, "provider-msg-1");
      assert.equal(p1MsgsAfterStep1[0].threadKey, "thread-1");
      assert.equal(p1MsgsAfterStep1[1].status, "queued");
      const expectedStep2Due = addBusinessDaysMs(tue1000, 4);
      assert.equal(expectedStep2Due, Date.parse("2026-12-14T10:00:00Z"));
      assert.equal(p1MsgsAfterStep1[1].scheduledFor, expectedStep2Due);
      assert.equal(p1MsgsAfterStep1[2].status, "approved");
      assert.equal(p1MsgsAfterStep1[2].scheduledFor, null);
      assert.equal(store.getOutreachProspect(pSend1.id)?.status, "sending");
      assert.equal(store.getOutreachProspect(pSend1.id)?.lastContactedAt, tue1000);

      // 5b. Immediate second tick (5 min later < 10-min spacing) sends 0.
      const tickSpacingBlocked = await runner.runOutreachTickForTenant(tid, {
        nowMs: tue1000 + OUTREACH_SPACING_MS / 2,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickSpacingBlocked.sent, 0);
      assert.equal(sentPayloads.length, 1);

      // 5c. Tick after 10-minute spacing sends P2 Step 1 (hits dailySendCap = 2).
      const tue1010 = tue1000 + OUTREACH_SPACING_MS;
      const tick2 = await runner.runOutreachTickForTenant(tid, {
        nowMs: tue1010,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tick2.sent, 1);
      assert.equal(sentPayloads.length, 2);
      assert.equal(sentPayloads[1].to, "hr@firm2.ie");

      // 5d. Tick after another 15 minutes is blocked by campaign dailySendCap = 2.
      const tickDailyCap = await runner.runOutreachTickForTenant(tid, {
        nowMs: tue1010 + 15 * 60_000,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickDailyCap.sent, 0);
      assert.equal(store.listProspectMessages(pSend3.id)[0].status, "queued");

      // 5e. Step 2 & Step 3 threading when due (+4 business days later).
      // Cancel P2 & P3 first so P1 Step 2 is the due message on Mon 2026-12-14.
      store.skipOutreachProspects([pSend3.id]);
      store.cancelPendingProspectMessages(pSend2.id, "test cleanup");

      const tickStep2 = await runner.runOutreachTickForTenant(tid, {
        nowMs: expectedStep2Due,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickStep2.sent, 1);
      const step2Call = sentPayloads[sentPayloads.length - 1];
      assert.equal(step2Call.to, "hr@firm1.ie");
      // Gmail-style opaque provider IDs (no "@") thread via threadId only — never In-Reply-To/References.
      assert.deepEqual(step2Call.gmailThread, {
        threadId: "thread-1",
      });
      const p1MsgsAfterStep2 = store.listProspectMessages(pSend1.id);
      assert.equal(p1MsgsAfterStep2[1].status, "sent");
      assert.equal(p1MsgsAfterStep2[1].threadKey, "thread-1");
      assert.equal(p1MsgsAfterStep2[2].status, "queued");
      const expectedStep3Due = addBusinessDaysMs(expectedStep2Due, 4);
      assert.equal(p1MsgsAfterStep2[2].scheduledFor, expectedStep3Due);
      assert.equal(store.getOutreachProspect(pSend1.id)?.status, "sending");

      // Step 3 sends and transitions P1 to "sent" (no Step 4).
      const tickStep3 = await runner.runOutreachTickForTenant(tid, {
        nowMs: expectedStep3Due,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickStep3.sent, 1);
      const step3Call = sentPayloads[sentPayloads.length - 1];
      assert.deepEqual(step3Call.gmailThread, {
        threadId: "thread-1",
      });
      assert.equal(store.getOutreachProspect(pSend1.id)?.status, "sent");

      // RFC 5322 Message-IDs (containing "@", from SMTP/Mailgun) populate In-Reply-To and References cleanly.
      const campRfc = store.createOutreachCampaign({
        name: "RFC Threading Test",
        locationQuery: "Navan",
        followUpCount: 2,
        followUpGapDays: 4,
        dailySendCap: 15,
        status: "active",
      });
      store.updateOutreachCampaign(campSend.id, { status: "paused" });
      const rfcStartMs = Date.parse("2026-12-15T10:00:00Z"); // Tuesday 10:00 Dublin
      const pRfc = mkApprovedProspect(
        campRfc.id,
        1,
        "office@rfcfirm.ie",
        "rfcfirm.ie",
        rfcStartMs - 60_000,
        3,
      );
      const rfcPayloads: Array<
        { threadId?: string; inReplyTo?: string; references?: string } | undefined
      > = [];
      let rfcSeq = 0;
      const rfcSend: SendEmailFn = async (_tenantId, opts) => {
        rfcSeq++;
        rfcPayloads.push(opts.gmailThread);
        return { ok: true, id: `<smtp-msg-${rfcSeq}@navanrecovery.ie>` };
      };

      assert.equal(
        (await runner.runOutreachTickForTenant(tid, { nowMs: rfcStartMs, send: rfcSend })).sent,
        1,
      );
      assert.equal(rfcPayloads[0], undefined);

      const rfcStep2Due = addBusinessDaysMs(rfcStartMs, 4);
      assert.equal(
        (await runner.runOutreachTickForTenant(tid, { nowMs: rfcStep2Due, send: rfcSend })).sent,
        1,
      );
      assert.deepEqual(rfcPayloads[1], {
        inReplyTo: "<smtp-msg-1@navanrecovery.ie>",
        references: "<smtp-msg-1@navanrecovery.ie>",
      });

      const rfcStep3Due = addBusinessDaysMs(rfcStep2Due, 4);
      assert.equal(
        (await runner.runOutreachTickForTenant(tid, { nowMs: rfcStep3Due, send: rfcSend })).sent,
        1,
      );
      assert.deepEqual(rfcPayloads[2], {
        inReplyTo: "<smtp-msg-2@navanrecovery.ie>",
        references: "<smtp-msg-1@navanrecovery.ie> <smtp-msg-2@navanrecovery.ie>",
      });
      assert.equal(store.getOutreachProspect(pRfc.id)?.status, "sent");
      store.deleteOutreachCampaign(campRfc.id);

      // 5f. Tenant-wide OUTREACH_HARD_DAILY_CAP (30) across multiple active campaigns.
      store.updateOutreachCampaign(campSend.id, { status: "paused" });
      const wed1000 = Date.parse("2026-12-09T10:00:00Z"); // Wednesday 10:00 Dublin
      const campCap1 = store.createOutreachCampaign({
        name: "Tenant Cap Campaign 1",
        locationQuery: "Navan",
        dailySendCap: 30,
        status: "active",
      });
      const campCap2 = store.createOutreachCampaign({
        name: "Tenant Cap Campaign 2",
        locationQuery: "Trim",
        dailySendCap: 30,
        status: "active",
      });
      const campHistorical = store.createOutreachCampaign({
        name: "Historical Sent Filler",
        locationQuery: "Kells",
        dailySendCap: 30,
        status: "paused",
      });
      // Seed 29 messages already sent today across tenant (OUTREACH_HARD_DAILY_CAP - 1).
      for (let i = 0; i < OUTREACH_HARD_DAILY_CAP - 1; i++) {
        const hp = store.upsertOutreachProspect({
          campaignId: campHistorical.id,
          placeId: `hist_place_${i}`,
          businessName: `Hist Biz ${i}`,
          websiteUrl: `https://histbiz${i}.ie`,
          email: `info@histbiz${i}.ie`,
        }).prospect;
        const [m] = store.saveDraftMessages(
          campHistorical.id,
          hp.id,
          [{ step: 1, subject: "Hi", bodyText: "Body" }],
          wed1000 - 3600_000,
        );
        store.markMessageSent(m.id, {
          sentAtMs: wed1000 - 1800_000 + i * 1000,
          providerMessageId: `hist-${i}`,
        });
      }
      mkApprovedProspect(
        campCap1.id,
        1,
        "info@cap1biz.ie",
        "cap1biz.ie",
        wed1000 - 60_000,
        1,
      );
      mkApprovedProspect(
        campCap2.id,
        1,
        "info@cap2biz.ie",
        "cap2biz.ie",
        wed1000 - 60_000,
        1,
      );

      assert.equal(store.countSentTodayForTenant(wed1000), OUTREACH_HARD_DAILY_CAP - 1);
      const tickHardCap1 = await runner.runOutreachTickForTenant(tid, {
        nowMs: wed1000,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickHardCap1.sent, 1, "only 1 of 2 active campaigns sends to reach tenant hard cap 30");
      assert.equal(store.countSentTodayForTenant(wed1000), OUTREACH_HARD_DAILY_CAP);

      const tickHardCap2 = await runner.runOutreachTickForTenant(tid, {
        nowMs: wed1000 + OUTREACH_SPACING_MS,
        baseUrl: "https://app.navanrecovery.ie",
        send: mockSend,
      });
      assert.equal(tickHardCap2.sent, 0, "tenant hard daily cap blocks all further sends today");

      store.deleteOutreachCampaign(campCap1.id);
      store.deleteOutreachCampaign(campCap2.id);
      store.deleteOutreachCampaign(campHistorical.id);
      store.deleteOutreachCampaign(campSend.id);

      // ── 6. Auto-pause after 3 consecutive send failures + reset on success ──
      const thu1000 = Date.parse("2026-12-10T10:00:00Z"); // Thursday 10:00 Dublin
      const campFail = store.createOutreachCampaign({
        name: "Failure Auto-Pause Test",
        locationQuery: "Navan",
        dailySendCap: 15,
        status: "active",
      });
      const f1 = mkApprovedProspect(campFail.id, 1, "a@fail1.ie", "fail1.ie", thu1000 - 60_000, 1);
      const f2 = mkApprovedProspect(campFail.id, 2, "a@fail2.ie", "fail2.ie", thu1000 - 50_000, 1);
      const f3 = mkApprovedProspect(campFail.id, 3, "a@fail3.ie", "fail3.ie", thu1000 - 40_000, 1);
      const f4 = mkApprovedProspect(campFail.id, 4, "a@fail4.ie", "fail4.ie", thu1000 - 30_000, 1);
      const f5 = mkApprovedProspect(campFail.id, 5, "a@fail5.ie", "fail5.ie", thu1000 - 20_000, 1);

      let failCallCount = 0;
      const failOnceThenSucceed: SendEmailFn = async () => {
        failCallCount++;
        if (failCallCount === 1) {
          return { ok: false, error: "Transient 421 error" };
        }
        return { ok: true, id: `ok-after-fail-${failCallCount}` };
      };

      // Failure 1 -> consecutiveFailures = 1, still active
      const resF1 = await runner.runOutreachTickForTenant(tid, {
        nowMs: thu1000,
        send: failOnceThenSucceed,
      });
      assert.equal(resF1.sent, 0);
      assert.equal(resF1.pausedCampaigns, 0);
      assert.equal(store.getOutreachCampaign(campFail.id)?.status, "active");
      assert.equal(store.getOutreachCampaign(campFail.id)?.consecutiveFailures, 1);
      assert.equal(store.listProspectMessages(f1.id)[0].status, "failed");

      // Success resets consecutiveFailures back to 0 and leaves threadKey null
      // when neither provider threadId nor synced email_messages row exists.
      const resReset = await runner.runOutreachTickForTenant(tid, {
        nowMs: thu1000 + 60_000,
        send: failOnceThenSucceed,
      });
      assert.equal(resReset.sent, 1);
      assert.equal(store.getOutreachCampaign(campFail.id)?.consecutiveFailures, 0);
      assert.equal(store.listProspectMessages(f2.id)[0].status, "sent");
      assert.equal(store.listProspectMessages(f2.id)[0].threadKey, null);

      // Now 3 consecutive failures (including a throwing send()) trip auto-pause.
      const alwaysFail: SendEmailFn = async () => ({
        ok: false,
        error: "SMTP 535 Authentication failed",
      });
      const throwingSend: SendEmailFn = async () => {
        throw new Error("ECONNRESET socket hang up");
      };
      const afterSpacing = thu1000 + 60_000 + OUTREACH_SPACING_MS;

      const r1 = await runner.runOutreachTickForTenant(tid, {
        nowMs: afterSpacing,
        send: alwaysFail,
      });
      assert.equal(r1.pausedCampaigns, 0);
      assert.equal(store.getOutreachCampaign(campFail.id)?.consecutiveFailures, 1);
      assert.equal(store.getOutreachCampaign(campFail.id)?.status, "active");

      const r2 = await runner.runOutreachTickForTenant(tid, {
        nowMs: afterSpacing + 60_000,
        send: alwaysFail,
      });
      assert.equal(r2.pausedCampaigns, 0);
      assert.equal(store.getOutreachCampaign(campFail.id)?.consecutiveFailures, 2);
      assert.equal(store.getOutreachCampaign(campFail.id)?.status, "active");

      const r3 = await runner.runOutreachTickForTenant(tid, {
        nowMs: afterSpacing + 120_000,
        send: throwingSend,
      });
      assert.equal(r3.sent, 0);
      assert.equal(r3.pausedCampaigns, 1);
      const pausedCamp = store.getOutreachCampaign(campFail.id)!;
      assert.equal(pausedCamp.status, "paused");
      assert.equal(pausedCamp.consecutiveFailures, 3);
      assert.equal(pausedCamp.pauseReason, "ECONNRESET socket hang up");
      assert.equal(store.listProspectMessages(f3.id)[0].status, "failed");
      assert.equal(store.listProspectMessages(f4.id)[0].status, "failed");
      assert.equal(store.listProspectMessages(f5.id)[0].status, "failed");
      assert.equal(store.listProspectMessages(f5.id)[0].error, "ECONNRESET socket hang up");

      // Further tick on paused campaign does nothing.
      let calledWhilePaused = false;
      const r4 = await runner.runOutreachTickForTenant(tid, {
        nowMs: afterSpacing + 180_000,
        send: async () => {
          calledWhilePaused = true;
          return { ok: true, id: "should-not-send" };
        },
      });
      assert.equal(r4.sent, 0);
      assert.equal(calledWhilePaused, false);

      store.deleteOutreachCampaign(campFail.id);

      // ── 7. Reply detection (OOO ignored, bounce, opt-out, human reply + idempotent CRM promotion) ──
      const fri1000 = Date.parse("2026-12-11T10:00:00Z"); // Friday 10:00 Dublin
      const campReply = store.createOutreachCampaign({
        name: "Navan Sports Clubs",
        locationQuery: "Navan",
        followUpCount: 1,
        followUpGapDays: 4,
        status: "paused", // keep paused so Pass 2 doesn't interfere while testing Pass 1
      });

      const mkSentProspectWithFollowUp = (
        idx: number,
        businessName: string,
        emailAddr: string,
        domain: string,
        threadKey: string,
      ) => {
        const p = store.upsertOutreachProspect({
          campaignId: campReply.id,
          placeId: `reply_place_${idx}`,
          businessName,
          category: "Sports club",
          address: "Navan, Co. Meath",
          phone: `046 902 000${idx}`,
          websiteUrl: `https://${domain}`,
          email: emailAddr,
          siteSummary: `${businessName} local club with 200 members.`,
        }).prospect;
        const msgs = store.saveDraftMessages(
          campReply.id,
          p.id,
          [
            { step: 1, subject: `Recovery for ${businessName}`, bodyText: "Step 1 body" },
            { step: 2, subject: `Re: Recovery for ${businessName}`, bodyText: "Step 2 follow-up" },
          ],
          fri1000 - 60_000,
        );
        store.approveProspectMessages(p.id, fri1000 - 30_000);
        store.markMessageSent(msgs[0].id, {
          sentAtMs: fri1000,
          providerMessageId: `sent-msg-${idx}`,
          threadKey,
        });
        store.promoteNextFollowUp(p.id, 1, fri1000, 4);
        store.updateOutreachProspect(p.id, {
          status: "sending",
          lastContactedAt: fri1000,
        });
        return p;
      };

      const pOoo = mkSentProspectWithFollowUp(
        1,
        "Boyne Rowing Club",
        "secretary@boynerowing.ie",
        "boynerowing.ie",
        "thr-ooo",
      );
      const pBounce = mkSentProspectWithFollowUp(
        2,
        "Old Mill Accountants",
        "bad@oldmill.ie",
        "oldmill.ie",
        "thr-bounce",
      );
      const pOptOut = mkSentProspectWithFollowUp(
        3,
        "Meath Hardware",
        "sales@meathhardware.ie",
        "meathhardware.ie",
        "thr-optout",
      );
      const pHuman = mkSentProspectWithFollowUp(
        4,
        "Navan Rugby Club",
        "welfare@navanrugby.ie",
        "navanrugby.ie",
        "thr-human",
      );

      // 7a. Old inbound email BEFORE lastContactedAt + OOO auto-reply after -> both ignored, Step 2 remains queued.
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-ooo-old-precontact",
          gmailThreadId: "thr-ooo",
          direction: "in",
          fromEmail: "secretary@boynerowing.ie",
          subject: "Old unrelated note",
          snippet: "Can we book a call?",
          bodyText: "Can we book a call?",
          internalDate: new Date(fri1000 - 60_000),
        })
        .run();
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-ooo-1",
          gmailThreadId: "thr-ooo",
          direction: "in",
          fromEmail: "secretary@boynerowing.ie",
          subject: "Automatic reply: Recovery for Boyne Rowing Club",
          snippet: "I am currently out of the office on annual leave.",
          bodyText: "I am currently out of the office on annual leave until next week.",
          internalDate: new Date(fri1000 + 60_000),
        })
        .run();

      // 7b. Bounce via matching threadKey -> cancels Step 2, marks bounced, adds suppression.
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-bounce-1",
          gmailThreadId: "thr-bounce",
          direction: "in",
          fromEmail: "mailer-daemon@googlemail.com",
          subject: "Delivery Status Notification (Failure)",
          snippet: "Address not found: bad@oldmill.ie",
          bodyText: "550 5.1.1 The email account that you tried to reach does not exist.",
          internalDate: new Date(fri1000 + 120_000),
        })
        .run();

      // 7c. Opt-out reply -> cancels Step 2, marks unsubscribed, adds suppression (replied_no).
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-optout-1",
          gmailThreadId: "thr-optout",
          direction: "in",
          fromEmail: "sales@meathhardware.ie",
          subject: "Re: Recovery for Meath Hardware",
          snippet: "Not interested, please remove us from your list.",
          bodyText: "Hi, we are not interested. Please remove us from your list.",
          internalDate: new Date(fri1000 + 180_000),
        })
        .run();

      // 7d. Human reply followed by a LATER OOO auto-reply:
      // the later OOO must NOT mask the real human reply.
      const humanReplyMs = fri1000 + 240_000;
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-human-1",
          gmailThreadId: "thr-human",
          direction: "in",
          fromEmail: "welfare@navanrugby.ie",
          subject: "Re: Recovery for Navan Rugby Club",
          snippet: "Sounds great, can you send team recovery pricing for 35 players?",
          bodyText:
            "Sounds great, can you send team recovery pricing for 35 players?\n\n---\nPrefer not to hear from Navan Recovery Studio? Unsubscribe: https://app.navanrecovery.ie/api/outreach/unsubscribe?token=abc",
          internalDate: new Date(humanReplyMs),
        })
        .run();
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-human-ooo-later",
          gmailThreadId: "thr-human",
          direction: "in",
          fromEmail: "welfare@navanrugby.ie",
          subject: "Out of office: Re: Recovery for Navan Rugby Club",
          snippet: "I am away from the office until Monday.",
          bodyText: "Automatic reply: I am away from the office until Monday.",
          internalDate: new Date(humanReplyMs + 60_000),
        })
        .run();

      // Run reply detection even outside business hours (Friday 19:00 Dublin) to verify Pass 1 runs 24/7.
      const fri1900 = Date.parse("2026-12-11T19:00:00Z");
      const replyTick1 = await runner.runOutreachTickForTenant(tid, {
        nowMs: fri1900,
        send: mockSend,
      });
      assert.equal(replyTick1.repliesHandled, 3, "bounce + opt_out + human_reply handled; OOO ignored");
      assert.equal(replyTick1.sent, 0);

      // Verify OOO prospect untouched.
      const oooAfter = store.getOutreachProspect(pOoo.id)!;
      assert.equal(oooAfter.status, "sending");
      assert.equal(oooAfter.promotedLeadId, null);
      assert.equal(store.listProspectMessages(pOoo.id)[1].status, "queued");
      assert.equal(store.isSuppressed("secretary@boynerowing.ie"), false);

      // Verify bounced prospect.
      const bounceAfter = store.getOutreachProspect(pBounce.id)!;
      assert.equal(bounceAfter.status, "bounced");
      assert.equal(store.listProspectMessages(pBounce.id)[1].status, "cancelled");
      assert.equal(store.isSuppressed("bad@oldmill.ie", "oldmill.ie"), true);
      const bounceSup = store
        .listSuppressions()
        .find((s) => s.email === "bad@oldmill.ie");
      assert.equal(bounceSup?.reason, "bounced");

      // Verify opt-out prospect.
      const optOutAfter = store.getOutreachProspect(pOptOut.id)!;
      assert.equal(optOutAfter.status, "unsubscribed");
      assert.equal(store.listProspectMessages(pOptOut.id)[1].status, "cancelled");
      assert.equal(store.isSuppressed("sales@meathhardware.ie", "meathhardware.ie"), true);
      const optOutSup = store
        .listSuppressions()
        .find((s) => s.email === "sales@meathhardware.ie");
      assert.equal(optOutSup?.reason, "replied_no");

      // Verify human reply prospect + CRM promotion to "Corporate & B2B".
      const humanAfter = store.getOutreachProspect(pHuman.id)!;
      assert.equal(humanAfter.status, "replied");
      assert.equal(humanAfter.repliedAt, humanReplyMs);
      assert.ok(humanAfter.promotedLeadId != null, "human reply promoted to CRM lead");
      assert.equal(store.listProspectMessages(pHuman.id)[1].status, "cancelled");

      const leadRow = db
        .select()
        .from(schema.leads)
        .where(eq(schema.leads.id, humanAfter.promotedLeadId))
        .get();
      assert.ok(leadRow, "promoted lead exists in leads table");
      assert.equal(leadRow.source, "corporate_outreach");
      assert.equal(leadRow.email, "welfare@navanrugby.ie");
      assert.ok(leadRow.notes?.includes("Navan Sports Clubs"));
      assert.ok(leadRow.notes?.includes("team recovery pricing for 35 players"));

      const corpPipeline = getPipeline(leadRow.pipelineId);
      assert.ok(corpPipeline, "Corporate & B2B pipeline exists");
      assert.equal(corpPipeline.name, promote.CORPORATE_PIPELINE_NAME);
      assert.equal(
        store.getOutreachCampaign(campReply.id)?.pipelineId,
        corpPipeline.id,
      );

      // Repeat tick and repeat promoteProspectToCrm are strictly idempotent (zero duplicate leads).
      const replyTick2 = await runner.runOutreachTickForTenant(tid, {
        nowMs: fri1900 + 60_000,
        send: mockSend,
      });
      assert.equal(replyTick2.repliesHandled, 0);

      const repeatPromo = await promote.promoteProspectToCrm(pHuman.id, {
        reason: "email_reply",
      });
      assert.equal(repeatPromo.ok, true);
      if (repeatPromo.ok) {
        assert.equal(repeatPromo.leadId, humanAfter.promotedLeadId);
        assert.equal(repeatPromo.created, false);
      }

      const matchingLeads = db
        .select()
        .from(schema.leads)
        .where(eq(schema.leads.email, "welfare@navanrugby.ie"))
        .all();
      assert.equal(matchingLeads.length, 1, "zero duplicate leads on repeat tick/promote");

      // ── 8. Regression checks: self-email exclusion, HTML/Exchange bounces, postmaster false positive, delayed Step 1 reply, concurrent unsubscribe & in-flight guard ──
      // 8a. Tenant self-address (hello@navanrecovery.ie) on a matching threadKey must be ignored.
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-self-copy-1",
          gmailThreadId: "thr-ooo",
          direction: "in",
          fromEmail: "hello@navanrecovery.ie",
          subject: "Re: Recovery for Boyne Rowing Club",
          snippet: "Checking in on our sent folder copy.",
          bodyText: "Checking in on our sent folder copy.",
          internalDate: new Date(fri1000 + 90_000),
        })
        .run();

      // 8b. Unmatched-thread HTML-only DSN bounce is caught and suppresses the prospect.
      const pHtmlBounce = mkSentProspectWithFollowUp(
        5,
        "Alpha Dental",
        "htmlbounce@alpha.ie",
        "alpha.ie",
        "thr-alpha",
      );
      // Use a sub-second sentAt (.456 ms) to also verify second-floored same-second bounce matching.
      const subSecondSentMs = fri1000 + 456;
      const alphaMsgs = store.listProspectMessages(pHtmlBounce.id);
      store.markMessageSent(alphaMsgs[0].id, {
        sentAtMs: subSecondSentMs,
        providerMessageId: "sent-msg-5",
        threadKey: "thr-alpha",
      });
      store.updateOutreachProspect(pHtmlBounce.id, {
        lastContactedAt: subSecondSentMs,
      });
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-html-bounce-1",
          gmailThreadId: "unrelated-dsn-thread-1",
          direction: "in",
          fromEmail: "mailer-daemon@mx.example.com",
          subject: "Delivery Status Notification (Failure)",
          snippet: null,
          bodyText: null,
          bodyHtml:
            "<p>550 5.1.1 Address not found: <strong>htmlbounce@alpha.ie</strong></p>",
          internalDate: new Date(fri1000), // exact .000 second floor of subSecondSentMs
        })
        .run();

      // 8c. Unmatched-thread Exchange Online "Undeliverable:" NDR is caught and suppresses the prospect.
      const pExchangeNdr = mkSentProspectWithFollowUp(
        6,
        "Beta Engineering",
        "ndr@beta.ie",
        "beta.ie",
        "thr-beta",
      );
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-exchange-ndr-1",
          gmailThreadId: "unrelated-exchange-thread-2",
          direction: "in",
          fromEmail: "MicrosoftExchange329e71ec@tenant.onmicrosoft.com",
          subject: "Undeliverable: Recovery for Beta Engineering",
          snippet: null,
          bodyText: null,
          bodyHtml:
            "<div>Delivery has failed to these recipients or groups: ndr@beta.ie</div>",
          internalDate: new Date(fri1000 + 130_000),
        })
        .run();

      // 8d. Unrelated email from john@postmaster.ie mentioning prospect's email must NOT trigger human_reply or opt_out.
      const pSafeGamma = mkSentProspectWithFollowUp(
        7,
        "Gamma Physio",
        "safe@gamma.ie",
        "gamma.ie",
        "thr-gamma",
      );
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-postmaster-false-pos",
          gmailThreadId: "unrelated-chat-thread-3",
          direction: "in",
          fromEmail: "john@postmaster.ie",
          subject: "Quick question",
          snippet: "Did you speak with safe@gamma.ie yet?",
          bodyText: "Hey, did you speak with safe@gamma.ie yet? Please remove me.",
          internalDate: new Date(fri1000 + 135_000),
        })
        .run();

      // 8e. Delayed reply to Step 1 with internalDate BEFORE Step 2's lastContactedAt (but after Step 1 sentAt) IS caught.
      const pDelayed = store.upsertOutreachProspect({
        campaignId: campReply.id,
        placeId: "reply_place_8",
        businessName: "Delta Accounting",
        category: "Accountants",
        address: "Navan, Co. Meath",
        websiteUrl: "https://deltaaccounting.ie",
        email: "delayed@deltaaccounting.ie",
      }).prospect;
      const delayedMsgs = store.saveDraftMessages(
        campReply.id,
        pDelayed.id,
        [
          { step: 1, subject: "Recovery for Delta Accounting", bodyText: "Step 1" },
          { step: 2, subject: "Re: Recovery for Delta Accounting", bodyText: "Step 2" },
          { step: 3, subject: "Re: Recovery for Delta Accounting", bodyText: "Step 3" },
        ],
        fri1000 - 60_000,
      );
      store.approveProspectMessages(pDelayed.id, fri1000 - 30_000);
      store.markMessageSent(delayedMsgs[0].id, {
        sentAtMs: fri1000,
        providerMessageId: "delta-step-1",
        threadKey: "thr-delta",
      });
      const step2SentMs = addBusinessDaysMs(fri1000, 4);
      store.promoteNextFollowUp(pDelayed.id, 1, fri1000, 4);
      store.markMessageSent(delayedMsgs[1].id, {
        sentAtMs: step2SentMs,
        providerMessageId: "delta-step-2",
        threadKey: "thr-delta",
      });
      store.promoteNextFollowUp(pDelayed.id, 2, step2SentMs, 4);
      store.updateOutreachProspect(pDelayed.id, {
        status: "sending",
        lastContactedAt: step2SentMs,
      });

      const delayedReplyMs = fri1000 + 3_600_000; // 1 hour after Step 1, days BEFORE Step 2's lastContactedAt
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-delayed-step1-reply",
          gmailThreadId: "thr-delta",
          direction: "in",
          fromEmail: "delayed@deltaaccounting.ie",
          subject: "Re: Recovery for Delta Accounting",
          snippet: "Yes please send over a corporate wellness outline.",
          bodyText: "Yes please send over a corporate wellness outline.",
          internalDate: new Date(delayedReplyMs),
        })
        .run();

      const regReplyTick = await runner.runOutreachTickForTenant(tid, {
        nowMs: step2SentMs + 60_000,
        send: mockSend,
      });
      assert.equal(
        regReplyTick.repliesHandled,
        3,
        "HTML DSN bounce + Exchange NDR + delayed Step 1 reply handled; self-email and john@postmaster.ie ignored",
      );

      // Self-email on pOoo did not alter pOoo.
      assert.equal(store.getOutreachProspect(pOoo.id)?.status, "sending");
      assert.equal(store.listProspectMessages(pOoo.id)[1].status, "queued");

      // HTML-only DSN bounce (with sub-second sentAt floor) caught.
      assert.equal(store.getOutreachProspect(pHtmlBounce.id)?.status, "bounced");
      assert.equal(store.listProspectMessages(pHtmlBounce.id)[1].status, "cancelled");
      assert.equal(store.isSuppressed("htmlbounce@alpha.ie", "alpha.ie"), true);

      // Exchange Online NDR caught.
      assert.equal(store.getOutreachProspect(pExchangeNdr.id)?.status, "bounced");
      assert.equal(store.listProspectMessages(pExchangeNdr.id)[1].status, "cancelled");
      assert.equal(store.isSuppressed("ndr@beta.ie", "beta.ie"), true);

      // john@postmaster.ie false positive ignored.
      assert.equal(store.getOutreachProspect(pSafeGamma.id)?.status, "sending");
      assert.equal(store.getOutreachProspect(pSafeGamma.id)?.promotedLeadId, null);
      assert.equal(store.listProspectMessages(pSafeGamma.id)[1].status, "queued");
      assert.equal(store.isSuppressed("safe@gamma.ie", "gamma.ie"), false);

      // Delayed Step 1 reply caught despite newer Step 2 lastContactedAt.
      const delayedAfter = store.getOutreachProspect(pDelayed.id)!;
      assert.equal(delayedAfter.status, "replied");
      assert.equal(delayedAfter.repliedAt, delayedReplyMs);
      assert.ok(delayedAfter.promotedLeadId != null);
      assert.equal(store.listProspectMessages(pDelayed.id)[2].status, "cancelled");

      // 8f. Mid-flight concurrent unsubscribe during await sendFn + per-tenant in-flight guard.
      const mon1000 = Date.parse("2026-12-21T10:00:00Z"); // Monday 10:00 Dublin
      const campRace = store.createOutreachCampaign({
        name: "Concurrency Guard Test",
        locationQuery: "Navan",
        dailySendCap: 15,
        status: "active",
      });
      const pRace = mkApprovedProspect(
        campRace.id,
        1,
        "team@racefirm.ie",
        "racefirm.ie",
        mon1000 - 60_000,
        2,
      );

      let overlappingResult: { repliesHandled: number; sent: number; pausedCampaigns: number } | null = null;
      const raceSend: SendEmailFn = async () => {
        // Trigger an overlapping tick for the same tenant while this tick is in flight.
        overlappingResult = await runner.runOutreachTickForTenant(tid, {
          nowMs: mon1000,
          send: async () => {
            throw new Error("in-flight guard should have prevented overlapping send");
          },
        });
        // Simulate recipient unsubscribing mid-flight while SMTP/Gmail send completes.
        store.addSuppression({
          email: "team@racefirm.ie",
          reason: "unsubscribed",
          sourceProspectId: pRace.id,
        });
        return { ok: true, id: "race-msg-1", threadId: "race-thr-1" };
      };

      const raceTick = await runner.runOutreachTickForTenant(tid, {
        nowMs: mon1000,
        baseUrl: "   ", // blank baseUrl falls back to getAppBaseUrl()
        send: raceSend,
      });
      assert.equal(raceTick.sent, 1);
      assert.deepEqual(overlappingResult, {
        repliesHandled: 0,
        sent: 0,
        pausedCampaigns: 0,
      });
      const raceAfter = store.getOutreachProspect(pRace.id)!;
      assert.equal(
        raceAfter.status,
        "unsubscribed",
        "concurrent unsubscribe must not be overwritten back to sending/sent",
      );
      assert.equal(raceAfter.lastContactedAt, mon1000);
      assert.equal(
        store.listProspectMessages(pRace.id)[1].status,
        "cancelled",
        "Step 2 must not be promoted when prospect unsubscribed mid-flight",
      );

      // 8g. Completed "sent" prospect older than 30 days is excluded from reply scan,
      // while an active "sending" prospect older than 30 days is still checked.
      const campAgeWindow = store.createOutreachCampaign({
        name: "Reply Scan Age Window Test",
        locationQuery: "Navan",
        status: "paused",
      });
      const ageNowMs = Date.parse("2026-12-22T10:00:00Z");
      const thirtyOneDaysAgoMs = ageNowMs - 31 * 86_400_000;

      const pOldSent = store.upsertOutreachProspect({
        campaignId: campAgeWindow.id,
        placeId: "age_place_old_sent",
        businessName: "Old Completed Firm",
        websiteUrl: "https://oldcompleted.ie",
        email: "team@oldcompleted.ie",
      }).prospect;
      const [oldSentMsg] = store.saveDraftMessages(
        campAgeWindow.id,
        pOldSent.id,
        [{ step: 1, subject: "Old outreach", bodyText: "Step 1" }],
        thirtyOneDaysAgoMs - 60_000,
      );
      store.approveProspectMessages(pOldSent.id, thirtyOneDaysAgoMs - 30_000);
      store.markMessageSent(oldSentMsg.id, {
        sentAtMs: thirtyOneDaysAgoMs,
        providerMessageId: "old-sent-msg-1",
        threadKey: "thr-old-sent",
      });
      store.updateOutreachProspect(pOldSent.id, {
        status: "sent",
        lastContactedAt: thirtyOneDaysAgoMs,
      });

      const pOldSending = store.upsertOutreachProspect({
        campaignId: campAgeWindow.id,
        placeId: "age_place_old_sending",
        businessName: "Old Active Sequence Firm",
        websiteUrl: "https://oldactive.ie",
        email: "team@oldactive.ie",
      }).prospect;
      const oldSendingMsgs = store.saveDraftMessages(
        campAgeWindow.id,
        pOldSending.id,
        [
          { step: 1, subject: "Old active outreach", bodyText: "Step 1" },
          { step: 2, subject: "Re: Old active outreach", bodyText: "Step 2" },
        ],
        thirtyOneDaysAgoMs - 60_000,
      );
      store.approveProspectMessages(pOldSending.id, thirtyOneDaysAgoMs - 30_000);
      store.markMessageSent(oldSendingMsgs[0].id, {
        sentAtMs: thirtyOneDaysAgoMs,
        providerMessageId: "old-sending-msg-1",
        threadKey: "thr-old-sending",
      });
      store.promoteNextFollowUp(pOldSending.id, 1, thirtyOneDaysAgoMs, 4);
      store.updateOutreachProspect(pOldSending.id, {
        status: "sending",
        lastContactedAt: thirtyOneDaysAgoMs,
      });

      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-old-sent-reply",
          gmailThreadId: "thr-old-sent",
          direction: "in",
          fromEmail: "team@oldcompleted.ie",
          subject: "Re: Old outreach",
          snippet: "Sure, send details.",
          bodyText: "Sure, send details.",
          internalDate: new Date(ageNowMs - 60_000),
        })
        .run();
      db.insert(schema.emailMessages)
        .values({
          gmailMessageId: "in-old-sending-reply",
          gmailThreadId: "thr-old-sending",
          direction: "in",
          fromEmail: "team@oldactive.ie",
          subject: "Re: Old active outreach",
          snippet: "Yes, let us book a quick call.",
          bodyText: "Yes, let us book a quick call.",
          internalDate: new Date(ageNowMs - 30_000),
        })
        .run();

      const ageTick = await runner.runOutreachTickForTenant(tid, {
        nowMs: ageNowMs,
        send: mockSend,
      });
      assert.equal(
        ageTick.repliesHandled,
        1,
        "only active 'sending' prospect (>30d) handled; completed 'sent' prospect (>30d) excluded",
      );
      assert.equal(store.getOutreachProspect(pOldSent.id)?.status, "sent");
      assert.equal(store.getOutreachProspect(pOldSending.id)?.status, "replied");
      assert.equal(store.listProspectMessages(pOldSending.id)[1].status, "cancelled");

      store.deleteOutreachCampaign(campAgeWindow.id);
      store.deleteOutreachCampaign(campRace.id);
      store.deleteOutreachCampaign(campReply.id);
    });

    console.log("outreach.test.ts: all assertions passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

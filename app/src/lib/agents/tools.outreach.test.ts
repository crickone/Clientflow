// Run: npm test -- src/lib/agents/tools.outreach.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

let onBeforeAiDraftReturn: (() => void) | null = null;
let aiDraftCalls = 0;

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in tools.outreach.test.ts");
      },
    };
  }
  if (request === "next/cache") {
    return { revalidatePath: () => {}, revalidateTag: () => {} };
  }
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
  if (request === "@/lib/ai/metered") {
    return {
      meteredCreate: async () => {
        aiDraftCalls++;
        if (onBeforeAiDraftReturn) {
          const hook = onBeforeAiDraftReturn;
          onBeforeAiDraftReturn = null;
          hook();
        }
        return {
          stop_reason: "end_turn",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                steps: [
                  {
                    step: 1,
                    subject: `Local wellness partnership ${aiDraftCalls}`,
                    body: "Hi team, we run a strength and recovery studio just down the road and would love to share a simple corporate wellness outline for your staff. Who handles staff wellbeing?",
                  },
                  {
                    step: 2,
                    subject: `Re: Local wellness partnership ${aiDraftCalls}`,
                    body: "Hi again, just floating this back up in case it slipped down the inbox this week.",
                  },
                  {
                    step: 3,
                    subject: `Re: Local wellness partnership ${aiDraftCalls}`,
                    body: "Last quick note from us — no worries at all if the timing is not right.",
                  },
                ],
              }),
            },
          ],
        };
      },
    };
  }
  if (request === "@/lib/outreach/discover") {
    const store = realLoad.call(this, "@/lib/outreach/store", ...rest) as typeof import("@/lib/outreach/store");
    return {
      discoverBusinessesForCampaign: async (campaignId: number) => {
        const r1 = store.upsertOutreachProspect({
          campaignId,
          placeId: "pl_email_ready",
          businessName: "Alpha Solicitors",
          email: "hr@alphasolicitors.ie",
          websiteUrl: "https://alphasolicitors.ie",
          websiteDomain: "alphasolicitors.ie",
          channel: "email",
          status: "discovered",
          enrichStatus: "enriched",
        });
        const r2 = store.upsertOutreachProspect({
          campaignId,
          placeId: "pl_pending_enrich",
          businessName: "Pending Site Ltd",
          websiteUrl: "https://pendingsite.ie",
          websiteDomain: "pendingsite.ie",
          channel: "email",
          status: "discovered",
          enrichStatus: "pending",
        });
        const r3 = store.upsertOutreachProspect({
          campaignId,
          placeId: "pl_no_site",
          businessName: "Local Builder Co",
          phone: "046 555 0101",
          channel: "call",
          status: "call_list",
          enrichStatus: "no_email",
        });
        const newCount = [r1, r2, r3].filter((r) => r.created).length;
        return {
          ok: true as const,
          discovered: 3,
          newCount,
          skippedClosed: 0,
          cappedKeywords: 0,
        };
      },
    };
  }
  if (request === "@/lib/outreach/enrich") {
    return {
      // Simulate batch limit leaving `pl_pending_enrich` still pending enrichment.
      enrichPendingProspectsForCampaign: async () => ({
        enriched: 1,
        emailReady: 1,
        callList: 0,
        failed: 0,
      }),
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const { setBusinessProfile } = requireLocal("../businessProfile") as typeof import("@/lib/businessProfile");
  const spend = requireLocal("../research/spend") as typeof import("@/lib/research/spend");
  const store = requireLocal("../outreach/store") as typeof import("@/lib/outreach/store");
  const tools = requireLocal("../assistant/tools") as typeof import("@/lib/assistant/tools");

  const slug = "outreach-tools-test";
  const tenantDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(tenantDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Outreach Tools Test Studio", `tenants/${slug}/${slug}.db`) as { id: number };

  const origPlacesKey = process.env.GOOGLE_PLACES_API_KEY;
  const ctx = { tenantId: tid, userId: 1 };

  const cleanup = () => {
    if (origPlacesKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = origPlacesKey;
    controlSqlite.prepare("DELETE FROM research_usage WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenant_research_cap WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(tenantDir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    getTenantDbById(tid);

    await runWithTenant(tid, () => {
      setBusinessProfile({
        businessName: "Navan Strength & Recovery",
        tagline: "Strength, mobility, and recovery",
        location: "Navan, Co. Meath",
        phone: "046 900 1000",
        website: "https://navanstrength.ie",
        email: "hello@navanstrength.ie",
        signupUrl: "",
        brief: "Local strength and recovery studio in Navan.",
        voiceNotes: "",
        marketingBrain: "",
        policies: "",
        faqs: [],
      });
    });

    // ── 1. Registry classification ──────────────────────────────────────────
    assert.equal(tools.isWriteTool("list_outreach_campaigns"), false);
    assert.equal(tools.isWriteTool("discover_outreach_prospects"), true);
    assert.equal(tools.isWriteTool("draft_outreach_emails"), false);

    // ── 2. discover_outreach_prospects pre-checks ───────────────────────────
    // 2a. Missing GOOGLE_PLACES_API_KEY fails without creating any orphan row.
    delete process.env.GOOGLE_PLACES_API_KEY;
    const unconfigured = JSON.parse(
      (
        await tools.executeTool(
          "discover_outreach_prospects",
          { preset: "local-offices", locationQuery: "Navan" },
          ctx,
        )
      ).text,
    ) as { error?: string };
    assert.ok(unconfigured.error && unconfigured.error.includes("GOOGLE_PLACES_API_KEY"));
    await runWithTenant(tid, () => {
      assert.equal(
        store.listOutreachCampaigns().length,
        0,
        "unconfigured Places API must not create an orphan campaign row",
      );
    });

    // 2b. Monthly research cap reached fails BEFORE creating any orphan row.
    process.env.GOOGLE_PLACES_API_KEY = "test-places-key";
    spend.recordResearchSpend(tid, spend.DEFAULT_RESEARCH_CAP_CENTS, "textSearch");
    const capped = JSON.parse(
      (
        await tools.executeTool(
          "discover_outreach_prospects",
          { preset: "local-offices", locationQuery: "Navan" },
          ctx,
        )
      ).text,
    ) as { error?: string };
    assert.ok(capped.error && /monthly local business research cap/i.test(capped.error));
    await runWithTenant(tid, () => {
      assert.equal(
        store.listOutreachCampaigns().length,
        0,
        "research cap pre-check must prevent orphan draft campaign creation",
      );
    });
    controlSqlite.prepare("DELETE FROM research_usage WHERE tenant_id = ?").run(tid);

    // 2c. Atomic existing-campaign pre-validation: failed validation causes ZERO partial mutation.
    let noKeywordsCampId = 0;
    await runWithTenant(tid, () => {
      const c = store.createOutreachCampaign({
        name: "Original Unchanged Name",
        locationQuery: "Navan",
        keywords: [],
        radiusKm: 12,
      });
      noKeywordsCampId = c.id;
    });
    const atomicFail = JSON.parse(
      (
        await tools.executeTool(
          "discover_outreach_prospects",
          {
            campaignId: noKeywordsCampId,
            name: "Should Not Persist",
            radiusKm: 30,
          },
          ctx,
        )
      ).text,
    ) as { error?: string };
    assert.ok(atomicFail.error && /no search keywords configured/i.test(atomicFail.error));
    await runWithTenant(tid, () => {
      const after = store.getOutreachCampaign(noKeywordsCampId)!;
      assert.equal(after.name, "Original Unchanged Name", "failed validation must not partially mutate campaign name");
      assert.equal(after.radiusKm, 12, "failed validation must not partially mutate radiusKm");
      store.deleteOutreachCampaign(noKeywordsCampId);
    });

    // 2d. Whitespace-only numeric strings are treated as omitted, and pendingEnrichment is reported.
    const discoveredRes = JSON.parse(
      (
        await tools.executeTool(
          "discover_outreach_prospects",
          {
            preset: "local-offices",
            radiusKm: "   ",
            followUpCount: "\t",
            followUpGapDays: " ",
            dailySendCap: "  ",
          },
          ctx,
        )
      ).text,
    ) as {
      error?: string;
      result: string;
      campaignId: number;
      createdCampaign: boolean;
      radiusKm: number;
      counts: {
        discovered: number;
        added: number;
        updated: number;
        emailReady: number;
        callList: number;
        pendingEnrichment: number;
      };
      workspaceUrl: string;
    };
    assert.equal(discoveredRes.error, undefined);
    assert.equal(discoveredRes.createdCampaign, true);
    assert.equal(discoveredRes.radiusKm, 15, "whitespace radiusKm falls back to preset default 15");
    assert.equal(discoveredRes.counts.discovered, 3);
    assert.equal(discoveredRes.counts.added, 3);
    assert.equal(discoveredRes.counts.emailReady, 1);
    assert.equal(discoveredRes.counts.callList, 1);
    assert.equal(discoveredRes.counts.pendingEnrichment, 1);
    assert.ok(
      discoveredRes.result.includes("1 pending website enrichment"),
      "summary text mentions pending website enrichment when > 0",
    );
    assert.equal(discoveredRes.workspaceUrl, `/marketing/outreach/${discoveredRes.campaignId}`);

    // Clean up discovery test campaign before drafting & listing tests.
    await runWithTenant(tid, () => {
      store.deleteOutreachCampaign(discoveredRes.campaignId);
    });

    // ── 3. draft_outreach_emails safety, fallback, forceRedraft, TOCTOU, diagnostics ──
    let priorCampId = 0;
    let campAId = 0;
    let campBId = 0;
    let pPriorDiscoveredId = 0;
    let pFreshDiscoveredId = 0;
    let pCampBId = 0;

    await runWithTenant(tid, () => {
      const priorCamp = store.createOutreachCampaign({
        name: "Prior Quarter Campaign",
        locationQuery: "Navan",
        keywords: ["accounting firm"],
        status: "complete",
      });
      priorCampId = priorCamp.id;
      store.upsertOutreachProspect({
        campaignId: priorCamp.id,
        placeId: "pl_repeat_co",
        businessName: "Repeat Accounting",
        email: "info@repeatacc.ie",
        websiteDomain: "repeatacc.ie",
        channel: "email",
        status: "sent",
        enrichStatus: "enriched",
      });

      const campA = store.createOutreachCampaign({
        name: "Navan B2B Q2",
        locationQuery: "Navan",
        keywords: ["accounting firm", "solicitors"],
        offerPitch: "Corporate wellness passes for local teams.",
        status: "paused",
      });
      store.updateOutreachCampaign(campA.id, { pauseReason: "SMTP token expired" });
      campAId = campA.id;

      const campB = store.createOutreachCampaign({
        name: "Trim Clubs",
        locationQuery: "Trim",
        keywords: ["GAA club"],
        status: "draft",
      });
      campBId = campB.id;

      pPriorDiscoveredId = store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "pl_repeat_co",
        businessName: "Repeat Accounting",
        email: "info@repeatacc.ie",
        websiteUrl: "https://repeatacc.ie",
        websiteDomain: "repeatacc.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect.id;

      pFreshDiscoveredId = store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "pl_fresh_co",
        businessName: "Fresh Law Partners",
        email: "hr@freshlaw.ie",
        websiteUrl: "https://freshlaw.ie",
        websiteDomain: "freshlaw.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect.id;

      store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "pl_phone_only",
        businessName: "Phone Only Clinic",
        phone: "046 111 2222",
        channel: "call",
        status: "call_list",
        enrichStatus: "no_email",
      });

      store.upsertOutreachProspect({
        campaignId: campA.id,
        placeId: "pl_still_pending",
        businessName: "Pending Enrich Office",
        websiteUrl: "https://pendingoffice.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "pending",
      });

      pCampBId = store.upsertOutreachProspect({
        campaignId: campB.id,
        placeId: "pl_camp_b",
        businessName: "Trim RFC",
        email: "club@trimrfc.ie",
        websiteUrl: "https://trimrfc.ie",
        channel: "email",
        status: "selected",
        enrichStatus: "enriched",
      }).prospect.id;
    });

    // 3a. prospectIds: [] returns 0 drafted cleanly and links to Discover tab when no drafts exist yet.
    const emptyIdsRes = JSON.parse(
      (await tools.executeTool("draft_outreach_emails", { campaignId: campAId, prospectIds: [] }, ctx)).text,
    ) as {
      drafted: number;
      skipped: number;
      selectionMode: string;
      reviewUrl: string;
      diagnostics: { alreadyDrafted: number; callList: number; pendingEnrichment: number };
    };
    assert.equal(emptyIdsRes.drafted, 0);
    assert.equal(emptyIdsRes.skipped, 0);
    assert.equal(emptyIdsRes.selectionMode, "explicit");
    assert.equal(emptyIdsRes.reviewUrl, `/marketing/outreach/${campAId}`);
    assert.equal(emptyIdsRes.diagnostics.alreadyDrafted, 0);
    assert.equal(emptyIdsRes.diagnostics.callList, 1);
    assert.equal(emptyIdsRes.diagnostics.pendingEnrichment, 1);

    // 3b. Cross-campaign prospect ID is rejected and campB's prospect is never mutated.
    const crossCampRes = JSON.parse(
      (
        await tools.executeTool(
          "draft_outreach_emails",
          { campaignId: campAId, prospectIds: [pCampBId] },
          ctx,
        )
      ).text,
    ) as { drafted: number; skipped: number; reviewUrl: string };
    assert.equal(crossCampRes.drafted, 0);
    assert.equal(crossCampRes.skipped, 1);
    assert.equal(crossCampRes.reviewUrl, `/marketing/outreach/${campAId}`);
    await runWithTenant(tid, () => {
      assert.equal(store.getOutreachProspect(pCampBId)!.status, "selected");
      assert.equal(store.listProspectMessages(pCampBId).length, 0);
    });

    // 3c. Automatic "discovered" fallback skips prior-contacted prospects and drafts fresh ones.
    const fallbackRes = JSON.parse(
      (await tools.executeTool("draft_outreach_emails", { campaignId: campAId }, ctx)).text,
    ) as {
      result: string;
      selectionMode: string;
      drafted: number;
      skipped: number;
      alreadyContactedSkipped: number;
      reviewUrl: string;
    };
    assert.equal(fallbackRes.selectionMode, "discovered_fallback");
    assert.equal(fallbackRes.drafted, 1);
    assert.equal(fallbackRes.alreadyContactedSkipped, 1);
    assert.equal(fallbackRes.skipped, 1);
    assert.equal(fallbackRes.reviewUrl, `/marketing/outreach/${campAId}?tab=drafts`);
    assert.ok(/unselected discovered/i.test(fallbackRes.result), "summary notes unselected discovered fallback");
    await runWithTenant(tid, () => {
      assert.equal(store.getOutreachProspect(pFreshDiscoveredId)!.status, "drafted");
      assert.equal(
        store.getOutreachProspect(pPriorDiscoveredId)!.status,
        "discovered",
        "prior-contacted prospect must be skipped during automatic discovered fallback",
      );
      const msgs = store.listProspectMessages(pFreshDiscoveredId);
      assert.equal(msgs.length, 3);
      assert.ok(msgs.every((m) => m.status === "draft"), "draft tool never approves or queues messages");
      assert.equal(store.getOutreachCampaign(campAId)!.status, "paused", "draft tool never activates campaign");
    });

    // 3d. Re-running without forceRedraft produces 0 drafted + clear diagnostic breakdown + ?tab=drafts link + forceRedraft suggestion.
    const zeroAfterDraft = JSON.parse(
      (await tools.executeTool("draft_outreach_emails", { campaignId: campAId }, ctx)).text,
    ) as {
      result: string;
      drafted: number;
      reviewUrl: string;
      diagnostics: {
        alreadyDrafted: number;
        approved: number;
        callList: number;
        pendingEnrichment: number;
        alreadyContactedSkipped: number;
      };
    };
    assert.equal(zeroAfterDraft.drafted, 0);
    assert.equal(zeroAfterDraft.reviewUrl, `/marketing/outreach/${campAId}?tab=drafts`);
    assert.equal(zeroAfterDraft.diagnostics.alreadyDrafted, 1);
    assert.equal(zeroAfterDraft.diagnostics.approved, 0);
    assert.equal(zeroAfterDraft.diagnostics.callList, 1);
    assert.equal(zeroAfterDraft.diagnostics.pendingEnrichment, 1);
    assert.equal(zeroAfterDraft.diagnostics.alreadyContactedSkipped, 1);
    assert.ok(zeroAfterDraft.result.includes("forceRedraft: true"));

    // 3e. forceRedraft: true ordering (selected -> drafted -> discovered) within maxProspects & approved protection.
    let pExtraDiscoveredId = 0;
    let pApprovedId = 0;
    await runWithTenant(tid, () => {
      pExtraDiscoveredId = store.upsertOutreachProspect({
        campaignId: campAId,
        placeId: "pl_extra_disc",
        businessName: "Extra Discovered Co",
        email: "hello@extradisc.ie",
        websiteUrl: "https://extradisc.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect.id;

      pApprovedId = store.upsertOutreachProspect({
        campaignId: campAId,
        placeId: "pl_approved_co",
        businessName: "Already Approved Ltd",
        email: "team@approvedltd.ie",
        websiteUrl: "https://approvedltd.ie",
        channel: "email",
        status: "selected",
        enrichStatus: "enriched",
      }).prospect.id;
      store.saveDraftMessages(campAId, pApprovedId, [
        { step: 1, subject: "Pinned Approved Subject", bodyText: "Approved body text" },
      ]);
      store.approveProspectMessages(pApprovedId);
    });

    const beforeRedraftSubject = await runWithTenant(
      tid,
      () => store.listProspectMessages(pFreshDiscoveredId)[0]!.subject,
    );
    const forceOrderRes = JSON.parse(
      (
        await tools.executeTool(
          "draft_outreach_emails",
          { campaignId: campAId, forceRedraft: true, maxProspects: 1 },
          ctx,
        )
      ).text,
    ) as { selectionMode: string; drafted: number; remainingEligible: number };
    assert.equal(forceOrderRes.selectionMode, "redraft_only");
    assert.equal(forceOrderRes.drafted, 1);
    assert.equal(forceOrderRes.remainingEligible, 1, "extra discovered prospect remains queued behind redraft");
    await runWithTenant(tid, () => {
      const afterRedraftSubject = store.listProspectMessages(pFreshDiscoveredId)[0]!.subject;
      assert.notEqual(afterRedraftSubject, beforeRedraftSubject, "existing drafted prospect was prioritized and redrafted");
      assert.equal(
        store.getOutreachProspect(pExtraDiscoveredId)!.status,
        "discovered",
        "discovered prospect stays untouched when maxProspects=1 goes to existing draft",
      );
      assert.equal(store.getOutreachProspect(pApprovedId)!.status, "approved");
      assert.equal(
        store.listProspectMessages(pApprovedId)[0]!.subject,
        "Pinned Approved Subject",
        "approved prospect messages are never touched by forceRedraft",
      );
      assert.equal(store.listProspectMessages(pApprovedId)[0]!.status, "queued");
    });

    // 3f. TOCTOU race test: approving a "drafted" prospect mid-flight during forceRedraft discards the AI draft cleanly.
    onBeforeAiDraftReturn = () => {
      runWithTenant(tid, () => {
        store.approveProspectMessages(pFreshDiscoveredId);
      });
    };
    const toctouRes = JSON.parse(
      (
        await tools.executeTool(
          "draft_outreach_emails",
          {
            campaignId: campAId,
            prospectIds: [pFreshDiscoveredId],
            forceRedraft: true,
          },
          ctx,
        )
      ).text,
    ) as { drafted: number; skipped: number; errors: string[] };
    assert.equal(toctouRes.drafted, 0, "mid-flight approval must discard stale redraft");
    assert.equal(toctouRes.skipped, 1);
    await runWithTenant(tid, () => {
      assert.equal(store.getOutreachProspect(pFreshDiscoveredId)!.status, "approved");
      const msgs = store.listProspectMessages(pFreshDiscoveredId);
      assert.equal(msgs[0]!.status, "queued", "step 1 remains queued after mid-flight approval");
    });

    // 3g. Q4=A: "skipped" prospects are rejected by draft_outreach_emails even with explicit prospectIds & forceRedraft.
    let pSkippedToolId = 0;
    await runWithTenant(tid, () => {
      pSkippedToolId = store.upsertOutreachProspect({
        campaignId: campAId,
        placeId: "pl_skipped_tool",
        businessName: "Skipped Tool Firm",
        email: "hr@skippedtool.ie",
        websiteUrl: "https://skippedtool.ie",
        channel: "email",
        status: "skipped",
        enrichStatus: "enriched",
      }).prospect.id;
    });
    const skippedToolRes = JSON.parse(
      (
        await tools.executeTool(
          "draft_outreach_emails",
          {
            campaignId: campAId,
            prospectIds: [pSkippedToolId],
            forceRedraft: true,
          },
          ctx,
        )
      ).text,
    ) as { drafted: number; skipped: number };
    assert.equal(skippedToolRes.drafted, 0, "skipped prospect must never be drafted");
    assert.equal(skippedToolRes.skipped, 1);
    await runWithTenant(tid, () => {
      assert.equal(store.getOutreachProspect(pSkippedToolId)!.status, "skipped");
      assert.equal(store.listProspectMessages(pSkippedToolId).length, 0);
    });

    // ── 4. list_outreach_campaigns matches getOutreachHubStats() ────────────
    const hubStats = await runWithTenant(tid, () => store.getOutreachHubStats());
    const listed = JSON.parse(
      (await tools.executeTool("list_outreach_campaigns", {}, ctx)).text,
    ) as {
      hubUrl: string;
      summary: {
        totalCampaigns: number;
        activeCampaigns: number;
        contactedThisWeek: number;
        repliesTotal: number;
        callListRemaining: number;
        sentTodayTenant: number;
        hardDailyCap: number;
        suppressionCount: number;
      };
      count: number;
      campaigns: Array<{
        campaignId: number;
        status: string;
        pauseReason: string | null;
        url: string;
        counts: {
          prospects: number;
          emailReady: number;
          callList: number;
          callListOpen: number;
          selected: number;
          drafted: number;
          approved: number;
          sending: number;
          sentProspects: number;
          emailsSentTotal: number;
          emailsSentToday: number;
          replied: number;
          promoted: number;
          suppressed: number;
        };
      }>;
    };

    assert.equal(listed.hubUrl, "/marketing/outreach");
    assert.equal(listed.count, 3);
    assert.deepEqual(listed.summary, {
      totalCampaigns: hubStats.totalCampaigns,
      activeCampaigns: hubStats.activeCampaigns,
      contactedThisWeek: hubStats.contactedThisWeek,
      repliesTotal: hubStats.repliesTotal,
      callListRemaining: hubStats.callListRemaining,
      sentTodayTenant: hubStats.sentTodayTenant,
      hardDailyCap: hubStats.hardDailyCap,
      suppressionCount: hubStats.suppressionCount,
    });

    for (const item of listed.campaigns) {
      const expected = hubStats.byCampaign[item.campaignId]!;
      assert.equal(item.url, `/marketing/outreach/${item.campaignId}`);
      assert.deepEqual(item.counts, {
        prospects: expected.totalProspects,
        emailReady: expected.emailReadyCount,
        callList: expected.callListCount,
        callListOpen: expected.callListOpenCount,
        selected: expected.selectedCount,
        drafted: expected.draftedCount,
        approved: expected.approvedCount,
        sending: expected.sendingCount,
        sentProspects: expected.sentProspectCount,
        emailsSentTotal: expected.emailsSentTotal,
        emailsSentToday: expected.emailsSentToday,
        replied: expected.repliedCount,
        promoted: expected.promotedCount,
        suppressed: expected.suppressedCount,
      });
    }

    const pausedOnly = JSON.parse(
      (await tools.executeTool("list_outreach_campaigns", { status: "paused" }, ctx)).text,
    ) as { count: number; campaigns: Array<{ campaignId: number; pauseReason: string | null }> };
    assert.equal(pausedOnly.count, 1);
    assert.equal(pausedOnly.campaigns[0]!.campaignId, campAId);
    assert.equal(pausedOnly.campaigns[0]!.pauseReason, "SMTP token expired");
    assert.ok(priorCampId > 0);

    console.log("tools.outreach.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

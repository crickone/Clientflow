// Run: npm test -- src/lib/outreach/workflows.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error(
          "next/navigation.redirect() stub called unexpectedly in workflows.test.ts",
        );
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
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal(
    "../adonisMap/testSupport",
  ) as typeof import("@/lib/adonisMap/testSupport");
  const { runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("@/lib/db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("@/lib/db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { setBusinessProfile } = requireLocal(
    "../businessProfile",
  ) as typeof import("@/lib/businessProfile");
  const { getPipeline } = requireLocal(
    "../pipeline/pipelineRepo",
  ) as typeof import("@/lib/pipeline/pipelineRepo");
  const { ResearchCapError } = requireLocal(
    "../research/spend",
  ) as typeof import("@/lib/research/spend");
  const store = requireLocal("./store") as typeof import("./store");
  const draft = requireLocal("./draft") as typeof import("./draft");
  const promote = requireLocal("./promote") as typeof import("./promote");
  const workflows = requireLocal("./workflows") as typeof import("./workflows");

  const slug = `outreach-workflows-test-${process.pid}`;

  await withScratchTenant(slug, async (tid) => {
    await runWithTenant(tid, async () => {
      setBusinessProfile({
        businessName: "Navan Strength & Recovery",
        tagline: "Local strength and recovery studio",
        location: "Navan, Co. Meath",
        phone: "046 900 1111",
        website: "https://navanstrength.ie",
        email: "hello@navanstrength.ie",
        signupUrl: "",
        brief: "Strength, mobility, and contrast recovery in Navan.",
        voiceNotes: "",
        marketingBrain: "",
        policies: "",
        faqs: [],
      });

      let fakeDraftSeq = 0;
      const makeFakeDraftAdapter = (): {
        calls: number[];
        adapter: import("./workflows").DraftProspectAdapter;
      } => {
        const calls: number[] = [];
        const adapter: import("./workflows").DraftProspectAdapter = async (
          campaignId,
          prospectId,
          _tenantId,
          opts,
        ) => {
          calls.push(prospectId);
          const prospect = store.getOutreachProspect(prospectId);
          if (!prospect) return { ok: false, error: "Prospect not found." };
          if (
            opts?.allowedStatuses &&
            !opts.allowedStatuses.includes(prospect.status as never)
          ) {
            return {
              ok: false,
              error: `Prospect status changed to "${prospect.status}".`,
              stateChanged: true,
            };
          }
          fakeDraftSeq++;
          store.saveDraftMessages(campaignId, prospectId, [
            {
              step: 1,
              subject: `Corporate wellness for ${prospect.businessName} #${fakeDraftSeq}`,
              bodyText: `Hi team at ${prospect.businessName}, quick local note.`,
            },
            {
              step: 2,
              subject: `Re: Corporate wellness for ${prospect.businessName} #${fakeDraftSeq}`,
              bodyText: "Following up briefly on my note earlier this week.",
            },
            {
              step: 3,
              subject: `Re: Corporate wellness for ${prospect.businessName} #${fakeDraftSeq}`,
              bodyText: "Last short note — no worries if timing is not right.",
            },
          ]);
          return { ok: true, steps: 3 };
        };
        return { calls, adapter };
      };

      // ── 1. Campaign create/update + keyword cleaning + geocode auto-invalidation ──
      const badCreate = workflows.createCampaign({
        name: "   ",
        locationQuery: "Navan",
        keywords: ["solicitors"],
      });
      assert.equal(badCreate.ok, false);

      const createdRes = workflows.createCampaign({
        name: "  Navan   Local   Offices  ",
        locationQuery: "Navan, Co. Meath",
        radiusKm: 15,
        keywords: [
          "  solicitors ",
          "SOLICITORS",
          "accounting   firm",
          "",
          "architects",
        ],
        offerPitch: "Corporate wellness passes for local offices.",
      });
      assert.ok(createdRes.ok);
      const camp = createdRes.campaign;
      assert.equal(camp.name, "Navan Local Offices");
      assert.deepEqual(workflows.parseKeywordsJson(camp.keywordsJson), [
        "solicitors",
        "accounting firm",
        "architects",
      ]);

      // Seed geocoded coordinates onto the campaign.
      const geocoded = store.updateOutreachCampaign(camp.id, {
        lat: 53.6528,
        lng: -6.6814,
      })!;
      assert.equal(geocoded.lat, 53.6528);
      assert.equal(geocoded.lng, -6.6814);

      // Same locationQuery (differing only by case/whitespace) preserves lat/lng.
      const sameLocRes = workflows.updateCampaign(camp.id, {
        locationQuery: "  NAVAN, CO. MEATH  ",
      });
      assert.equal(sameLocRes.ok, true);
      if (sameLocRes.ok) {
        assert.equal(sameLocRes.campaign.lat, 53.6528);
        assert.equal(sameLocRes.campaign.lng, -6.6814);
      }

      // Unrelated field update preserves lat/lng.
      const radiusRes = workflows.updateCampaign(camp.id, { radiusKm: 20 });
      assert.equal(radiusRes.ok, true);
      if (radiusRes.ok) {
        assert.equal(radiusRes.campaign.lat, 53.6528);
        assert.equal(radiusRes.campaign.lng, -6.6814);
      }

      // Changing locationQuery automatically invalidates lat/lng to null!
      const changedLocRes = workflows.updateCampaign(camp.id, {
        locationQuery: "Trim, Co. Meath",
      });
      assert.equal(changedLocRes.ok, true);
      if (changedLocRes.ok) {
        assert.equal(changedLocRes.campaign.locationQuery, "Trim, Co. Meath");
        assert.equal(changedLocRes.campaign.lat, null);
        assert.equal(changedLocRes.campaign.lng, null);
      }

      // Changing locationQuery WITH explicit coordinates keeps the new coordinates.
      const explicitCoordsRes = store.updateOutreachCampaign(camp.id, {
        locationQuery: "Kells, Co. Meath",
        lat: 53.7267,
        lng: -6.8792,
      })!;
      assert.equal(explicitCoordsRes.locationQuery, "Kells, Co. Meath");
      assert.equal(explicitCoordsRes.lat, 53.7267);
      assert.equal(explicitCoordsRes.lng, -6.8792);

      // Direct store update changing locationQuery without coords clears them too.
      const storeClearRes = store.updateOutreachCampaign(camp.id, {
        locationQuery: "Ashbourne, Co. Meath",
      })!;
      assert.equal(storeClearRes.lat, null);
      assert.equal(storeClearRes.lng, null);

      // ── 2. Q4=A: Skipped prospects rejected for drafting/redrafting everywhere until restored ──
      const pSkippable = store.upsertOutreachProspect({
        campaignId: camp.id,
        placeId: "wf_skip_email",
        businessName: "Boyne Legal LLP",
        email: "hr@boynelegal.ie",
        websiteUrl: "https://boynelegal.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;

      const pSkippableCall = store.upsertOutreachProspect({
        campaignId: camp.id,
        placeId: "wf_skip_call",
        businessName: "Local Plumbing Co",
        phone: "046 900 2222",
        channel: "call",
        status: "call_list",
        enrichStatus: "no_email",
      }).prospect;

      const skipRes = workflows.skipProspectsForCampaign(camp.id, [
        pSkippable.id,
        pSkippableCall.id,
      ]);
      assert.equal(skipRes.ok, true);
      if (skipRes.ok) assert.equal(skipRes.changed, 2);
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "skipped");
      assert.equal(
        store.getOutreachProspect(pSkippableCall.id)?.status,
        "skipped",
      );

      // Selection must reject skipped prospects (both workflow and store).
      const selSkipped = workflows.selectProspectsForCampaign(camp.id, [
        pSkippable.id,
      ]);
      assert.equal(selSkipped.ok, false);
      if (!selSkipped.ok) assert.match(selSkipped.error, /restore/i);
      assert.equal(store.selectOutreachProspects([pSkippable.id]), 0);
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "skipped");

      // Batch drafting with explicit prospectIds rejects skipped prospects.
      const fake1 = makeFakeDraftAdapter();
      const batchSkipExplicit = await workflows.draftCampaignProspects(
        camp.id,
        tid,
        {
          prospectIds: [pSkippable.id],
          selectExplicitDiscovered: true,
        },
        { draftProspect: fake1.adapter },
      );
      assert.equal(batchSkipExplicit.ok, true);
      if (batchSkipExplicit.ok) {
        assert.equal(batchSkipExplicit.drafted, 0);
        assert.equal(batchSkipExplicit.skipped, 1);
        assert.equal(batchSkipExplicit.skippedRejectedCount, 1);
      }
      assert.equal(fake1.calls.length, 0);
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "skipped");

      // Batch forceRedraft + discovered fallback also rejects skipped prospects.
      const batchSkipForce = await workflows.draftCampaignProspects(
        camp.id,
        tid,
        {
          forceRedraft: true,
          includeDiscoveredFallback: true,
        },
        { draftProspect: fake1.adapter },
      );
      assert.equal(batchSkipForce.ok, true);
      if (batchSkipForce.ok) assert.equal(batchSkipForce.drafted, 0);
      assert.equal(fake1.calls.length, 0);

      // Single-prospect regenerate rejects skipped prospects.
      const regenSkipped = await workflows.regenerateProspectDraft(
        camp.id,
        pSkippable.id,
        tid,
        { draftProspect: fake1.adapter },
      );
      assert.equal(regenSkipped.ok, false);
      if (!regenSkipped.ok) assert.match(regenSkipped.error, /skipped.*restore/i);
      assert.equal(fake1.calls.length, 0);

      // Low-level draft.ts and store.ts also reject skipped prospects.
      const lowLevelDraftSkipped = await draft.draftEmailsForProspect(
        camp.id,
        pSkippable.id,
        tid,
      );
      assert.equal(lowLevelDraftSkipped.ok, false);
      if (!lowLevelDraftSkipped.ok) {
        assert.match(lowLevelDraftSkipped.error, /skipped.*restore/i);
      }
      assert.throws(
        () =>
          store.saveDraftMessages(camp.id, pSkippable.id, [
            { step: 1, subject: "Should fail", bodyText: "Blocked." },
          ]),
        /skipped.*restore/i,
      );

      // Explicitly restoring returns email prospect to "discovered" and call prospect to "call_list".
      const restoreRes = workflows.restoreSkippedProspectsForCampaign(camp.id, [
        pSkippable.id,
        pSkippableCall.id,
      ]);
      assert.equal(restoreRes.ok, true);
      if (restoreRes.ok) assert.equal(restoreRes.changed, 2);
      assert.equal(
        store.getOutreachProspect(pSkippable.id)?.status,
        "discovered",
      );
      assert.equal(
        store.getOutreachProspect(pSkippableCall.id)?.status,
        "call_list",
      );
      assert.equal(
        store.getOutreachProspect(pSkippableCall.id)?.callStatus,
        "to_call",
      );

      // Once restored, drafting succeeds cleanly!
      const afterRestoreDraft = await workflows.draftCampaignProspects(
        camp.id,
        tid,
        {
          prospectIds: [pSkippable.id],
          selectExplicitDiscovered: true,
        },
        { draftProspect: fake1.adapter },
      );
      assert.equal(afterRestoreDraft.ok, true);
      if (afterRestoreDraft.ok) {
        assert.equal(afterRestoreDraft.drafted, 1);
        assert.equal(afterRestoreDraft.skipped, 0);
      }
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "drafted");
      assert.equal(store.listProspectMessages(pSkippable.id).length, 3);

      // Call-list prospect cannot be regenerated for email drafts.
      const regenCallList = await workflows.regenerateProspectDraft(
        camp.id,
        pSkippableCall.id,
        tid,
        { draftProspect: fake1.adapter },
      );
      assert.equal(regenCallList.ok, false);

      // ── 3. Guarded draft editing (workflow + hardened store guard) ──
      const approveRes = workflows.approveProspect(camp.id, pSkippable.id);
      assert.equal(approveRes.ok, true);
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "approved");

      const step1Msg = store.listProspectMessages(pSkippable.id)[0]!;
      assert.equal(step1Msg.status, "queued");

      // Editing a queued message reverts it to "draft" and reverts prospect to "drafted".
      const editQueuedRes = workflows.editMessageDraft(camp.id, step1Msg.id, {
        subject: "Updated Wellness Subject\nWith Newline",
        bodyText: "Updated body copy for Boyne Legal.",
      });
      assert.equal(editQueuedRes.ok, true);
      if (editQueuedRes.ok) {
        assert.equal(
          editQueuedRes.message.subject,
          "Updated Wellness Subject With Newline",
        );
        assert.equal(editQueuedRes.message.status, "draft");
        assert.equal(editQueuedRes.message.scheduledFor, null);
      }
      assert.equal(store.getOutreachProspect(pSkippable.id)?.status, "drafted");

      // Validation errors: empty subject, empty body, cross-campaign ID.
      assert.equal(
        workflows.editMessageDraft(camp.id, step1Msg.id, {
          subject: "   ",
          bodyText: "Valid body",
        }).ok,
        false,
      );
      assert.equal(
        workflows.editMessageDraft(camp.id, step1Msg.id, {
          subject: "Valid subject",
          bodyText: "   ",
        }).ok,
        false,
      );
      assert.equal(
        workflows.editMessageDraft(camp.id + 999, step1Msg.id, {
          subject: "Valid",
          bodyText: "Valid",
        }).ok,
        false,
      );

      // Blocking sent, failed, and cancelled message edits (both workflow and direct store).
      const step2Msg = store.listProspectMessages(pSkippable.id)[1]!;
      const step3Msg = store.listProspectMessages(pSkippable.id)[2]!;
      store.markMessageSent(step1Msg.id, { sentAtMs: Date.now() });
      store.markMessageFailed(step2Msg.id, "SMTP 550");

      assert.equal(
        workflows.editMessageDraft(camp.id, step1Msg.id, {
          subject: "Edit sent",
          bodyText: "Nope",
        }).ok,
        false,
      );
      assert.throws(
        () => store.updateMessageDraft(step1Msg.id, { subject: "Edit sent" }),
        /Cannot edit a message in status "sent"/i,
      );
      assert.equal(
        workflows.editMessageDraft(camp.id, step2Msg.id, {
          subject: "Edit failed",
          bodyText: "Nope",
        }).ok,
        false,
      );
      assert.throws(
        () => store.updateMessageDraft(step2Msg.id, { subject: "Edit failed" }),
        /Cannot edit a message in status "failed"/i,
      );

      // Blocking edits for a prospect in a blocked status (e.g. skipped, replied, unsubscribed).
      store.updateOutreachProspect(pSkippable.id, { status: "replied" });
      assert.equal(
        workflows.editMessageDraft(camp.id, step3Msg.id, {
          subject: "Edit after reply",
          bodyText: "Nope",
        }).ok,
        false,
      );
      assert.throws(
        () =>
          store.updateMessageDraft(step3Msg.id, {
            subject: "Direct edit after reply",
          }),
        /Cannot edit drafts/i,
      );

      // ── 4. Batch drafting: forceRedraft, maxProspects, skipPriorContacted, TOCTOU, AI cap ──
      const priorCamp = store.createOutreachCampaign({
        name: "Prior Campaign",
        locationQuery: "Navan",
        keywords: ["accountants"],
        status: "complete",
      });
      store.upsertOutreachProspect({
        campaignId: priorCamp.id,
        placeId: "prior_place_1",
        businessName: "Prior Contacted Firm",
        email: "info@priorfirm.ie",
        websiteDomain: "priorfirm.ie",
        channel: "email",
        status: "sent",
        enrichStatus: "enriched",
      });
      store.upsertOutreachProspect({
        campaignId: priorCamp.id,
        placeId: "prior_place_domain_only",
        businessName: "Prior Domain Group HQ",
        email: "hq@priordomain.ie",
        websiteDomain: "priordomain.ie",
        channel: "email",
        status: "replied",
        enrichStatus: "enriched",
      });

      const batchCamp = store.createOutreachCampaign({
        name: "Batch Draft Test Campaign",
        locationQuery: "Navan",
        keywords: ["solicitors"],
        status: "draft",
      });

      const pPriorPlace = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "prior_place_1",
        businessName: "Prior Contacted Firm",
        email: "info@priorfirm.ie",
        websiteDomain: "priorfirm.ie",
        channel: "email",
        status: "selected",
        enrichStatus: "enriched",
      }).prospect;

      const pPriorDomain = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "new_branch_place",
        businessName: "Prior Domain Branch",
        email: "branch@priordomain.ie",
        websiteDomain: "priordomain.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;

      const pDrafted1 = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_drafted_1",
        businessName: "Drafted Alpha",
        email: "hr@draftedalpha.ie",
        websiteDomain: "draftedalpha.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;
      store.saveDraftMessages(batchCamp.id, pDrafted1.id, [
        { step: 1, subject: "Old Draft Subject", bodyText: "Old body" },
      ]);

      const pApprovedProtected = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_approved_1",
        businessName: "Approved Protected",
        email: "hr@approvedprot.ie",
        websiteDomain: "approvedprot.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;
      store.saveDraftMessages(batchCamp.id, pApprovedProtected.id, [
        { step: 1, subject: "Pinned Approved", bodyText: "Do not touch" },
      ]);
      store.approveProspectMessages(pApprovedProtected.id);

      const pDisc1 = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_disc_1",
        businessName: "Fresh Discovered 1",
        email: "hr@freshdisc1.ie",
        websiteDomain: "freshdisc1.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;

      const pDisc2 = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_disc_2",
        businessName: "Fresh Discovered 2",
        email: "hr@freshdisc2.ie",
        websiteDomain: "freshdisc2.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;

      const pDisc3 = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_disc_3",
        businessName: "Fresh Discovered 3",
        email: "hr@freshdisc3.ie",
        websiteDomain: "freshdisc3.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;

      const pSkippedInBatch = store.upsertOutreachProspect({
        campaignId: batchCamp.id,
        placeId: "batch_skipped_1",
        businessName: "Skipped Never Draft",
        email: "hr@skippednever.ie",
        websiteDomain: "skippednever.ie",
        channel: "email",
        status: "skipped",
        enrichStatus: "enriched",
      }).prospect;

      // 4a. skipPriorContacted: true skips pPriorPlace (selected) while forceRedraft drafts pDrafted1 only (selectedAll > 0).
      const fake2 = makeFakeDraftAdapter();
      const batchRes1 = await workflows.draftCampaignProspects(
        batchCamp.id,
        tid,
        {
          forceRedraft: true,
          skipPriorContacted: true,
          maxProspects: 1,
        },
        { draftProspect: fake2.adapter },
      );
      assert.equal(batchRes1.ok, true);
      if (batchRes1.ok) {
        assert.equal(batchRes1.selectionMode, "redraft_only");
        assert.equal(batchRes1.drafted, 1);
        assert.equal(batchRes1.alreadyContactedSkipped, 1);
        assert.equal(batchRes1.remainingEligible, 0);
      }
      assert.deepEqual(fake2.calls, [pDrafted1.id]);
      assert.equal(store.getOutreachProspect(pPriorPlace.id)?.status, "selected");
      assert.notEqual(
        store.listProspectMessages(pDrafted1.id)[0]?.subject,
        "Old Draft Subject",
      );
      assert.equal(
        store.listProspectMessages(pApprovedProtected.id)[0]?.subject,
        "Pinned Approved",
      );
      assert.equal(
        store.getOutreachProspect(pSkippedInBatch.id)?.status,
        "skipped",
      );

      // Deselect pPriorPlace so discovered fallback runs with maxProspects=2 & skipPriorContacted=true.
      workflows.deselectProspectsForCampaign(batchCamp.id, [pPriorPlace.id]);

      // 4b. maxProspects=2 + skipPriorContacted=true skips both pPriorPlace and pPriorDomain, drafts 2 of 3 fresh discovered.
      const fake3 = makeFakeDraftAdapter();
      const batchRes2 = await workflows.draftCampaignProspects(
        batchCamp.id,
        tid,
        {
          includeDiscoveredFallback: true,
          skipPriorContacted: true,
          maxProspects: 2,
        },
        { draftProspect: fake3.adapter },
      );
      assert.equal(batchRes2.ok, true);
      if (batchRes2.ok) {
        assert.equal(batchRes2.selectionMode, "discovered_fallback");
        assert.equal(batchRes2.drafted, 2);
        assert.equal(batchRes2.alreadyContactedSkipped, 2);
        assert.equal(batchRes2.remainingEligible, 1);
      }
      assert.deepEqual(fake3.calls, [pDisc1.id, pDisc2.id]);
      assert.equal(store.getOutreachProspect(pDisc3.id)?.status, "discovered");
      assert.equal(store.getOutreachProspect(pPriorDomain.id)?.status, "discovered");

      // 4c. AI cap error halts remaining drafts cleanly without throwing.
      const capCamp = store.createOutreachCampaign({
        name: "AI Cap Test",
        locationQuery: "Navan",
        keywords: ["clinic"],
      });
      for (let i = 1; i <= 4; i++) {
        store.upsertOutreachProspect({
          campaignId: capCamp.id,
          placeId: `cap_p_${i}`,
          businessName: `Cap Biz ${i}`,
          email: `info@capbiz${i}.ie`,
          websiteDomain: `capbiz${i}.ie`,
          channel: "email",
          status: "selected",
          enrichStatus: "enriched",
        });
      }
      let capCalls = 0;
      const capRes = await workflows.draftCampaignProspects(
        capCamp.id,
        tid,
        {},
        {
          draftProspect: async () => {
            capCalls++;
            return {
              ok: false,
              error: "Monthly AI usage limit reached.",
              aiCapReached: true,
            };
          },
        },
      );
      assert.equal(capRes.ok, true);
      if (capRes.ok) {
        assert.equal(capRes.drafted, 0);
        assert.equal(capRes.skipped, 4);
        assert.equal(
          capRes.errors.length,
          1,
          "AI cap error should be recorded only once across the batch",
        );
        assert.match(capRes.errors[0]!, /usage limit/i);
      }
      assert.ok(capCalls >= 1);

      // ── 5. markProspectRepliedAndPromote (status + cancel + idempotent CRM promotion) ──
      const replyCamp = store.createOutreachCampaign({
        name: "Reply Promote Workflow Test",
        locationQuery: "Navan",
        keywords: ["rugby club"],
      });
      const pReply = store.upsertOutreachProspect({
        campaignId: replyCamp.id,
        placeId: "wf_reply_1",
        businessName: "Meath Athletics Club",
        category: "Sports club",
        address: "Navan, Co. Meath",
        phone: "046 901 5555",
        websiteUrl: "https://meathathletics.ie",
        email: "chair@meathathletics.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;
      store.saveDraftMessages(replyCamp.id, pReply.id, [
        { step: 1, subject: "Club recovery passes", bodyText: "Step 1" },
        { step: 2, subject: "Re: Club recovery passes", bodyText: "Step 2" },
      ]);
      store.approveProspectMessages(pReply.id);
      const replyMsgsBefore = store.listProspectMessages(pReply.id);
      store.markMessageSent(replyMsgsBefore[0]!.id, {
        sentAtMs: Date.parse("2026-12-08T10:00:00Z"),
      });
      store.promoteNextFollowUp(
        pReply.id,
        1,
        Date.parse("2026-12-08T10:00:00Z"),
        4,
      );
      store.updateOutreachProspect(pReply.id, {
        status: "sending",
        lastContactedAt: Date.parse("2026-12-08T10:00:00Z"),
      });

      // Wrong campaign ID rejected without mutation.
      const wrongCampReply = await workflows.markProspectRepliedAndPromote(
        pReply.id,
        { campaignId: batchCamp.id },
      );
      assert.equal(wrongCampReply.ok, false);
      assert.equal(store.getOutreachProspect(pReply.id)?.status, "sending");

      const firstReplyTs = Date.parse("2026-12-08T14:30:00Z");
      const reply1 = await workflows.markProspectRepliedAndPromote(pReply.id, {
        campaignId: replyCamp.id,
        repliedAtMs: firstReplyTs,
        replySnippet: "Yes, please send over squad pricing for 40 athletes.",
        actor: "user",
      });
      assert.ok(reply1.ok);
      assert.equal(reply1.created, true);

      const pReplyAfter1 = store.getOutreachProspect(pReply.id)!;
      assert.equal(pReplyAfter1.status, "replied");
      assert.equal(pReplyAfter1.repliedAt, firstReplyTs);
      assert.equal(pReplyAfter1.promotedLeadId, reply1.leadId);
      assert.equal(
        store.listProspectMessages(pReply.id)[1]?.status,
        "cancelled",
      );

      const corpPipeline = getPipeline(reply1.pipelineId);
      assert.equal(corpPipeline?.name, promote.CORPORATE_PIPELINE_NAME);

      // Calling a second time is strictly idempotent: no duplicate lead, original repliedAt preserved.
      const reply2 = await workflows.markProspectRepliedAndPromote(pReply.id, {
        campaignId: replyCamp.id,
        repliedAtMs: firstReplyTs + 3600_000,
        replySnippet: "Follow-up message",
        actor: "automation",
      });
      assert.equal(reply2.ok, true);
      if (reply2.ok) {
        assert.equal(reply2.leadId, reply1.leadId);
        assert.equal(reply2.created, false);
      }
      assert.equal(
        store.getOutreachProspect(pReply.id)?.repliedAt,
        firstReplyTs,
      );
      const crmLeads = db
        .select()
        .from(schema.leads)
        .where(eq(schema.leads.email, "chair@meathathletics.ie"))
        .all();
      assert.equal(crmLeads.length, 1);

      // ── 6. Channel switch & email override invariants ──
      const mutCamp = store.createOutreachCampaign({
        name: "Channel & Email Invariants",
        locationQuery: "Navan",
        keywords: ["dentist"],
      });

      const pChannel = store.upsertOutreachProspect({
        campaignId: mutCamp.id,
        placeId: "mut_chan_1",
        businessName: "Navan Dental Clinic",
        email: "reception@navandental.ie",
        websiteUrl: "https://navandental.ie",
        channel: "email",
        status: "discovered",
        enrichStatus: "enriched",
      }).prospect;
      store.saveDraftMessages(mutCamp.id, pChannel.id, [
        { step: 1, subject: "Dental wellness", bodyText: "Hello" },
      ]);
      store.approveProspectMessages(pChannel.id);

      // Switching email -> call cancels pending messages and moves to call_list.
      const toCall = workflows.switchProspectChannel(
        mutCamp.id,
        pChannel.id,
        "call",
      );
      assert.equal(toCall.ok, true);
      if (toCall.ok) assert.equal(toCall.changed, 1);
      assert.equal(store.getOutreachProspect(pChannel.id)?.channel, "call");
      assert.equal(
        store.getOutreachProspect(pChannel.id)?.status,
        "call_list",
      );
      assert.equal(
        store.getOutreachProspect(pChannel.id)?.callStatus,
        "to_call",
      );
      assert.equal(
        store.listProspectMessages(pChannel.id)[0]?.status,
        "cancelled",
      );

      // Switching call -> email when valid unsuppressed email exists moves back to discovered.
      const backToEmail = workflows.switchProspectChannel(
        mutCamp.id,
        pChannel.id,
        "email",
      );
      assert.equal(backToEmail.ok, true);
      assert.equal(store.getOutreachProspect(pChannel.id)?.channel, "email");
      assert.equal(
        store.getOutreachProspect(pChannel.id)?.status,
        "discovered",
      );
      assert.equal(store.getOutreachProspect(pChannel.id)?.callStatus, null);

      // Call-only prospect without email cannot switch to email.
      const pNoEmail = store.upsertOutreachProspect({
        campaignId: mutCamp.id,
        placeId: "mut_no_email",
        businessName: "No Email Clinic",
        phone: "046 900 3333",
        channel: "call",
        status: "call_list",
        enrichStatus: "no_email",
      }).prospect;
      const badSwitch = workflows.switchProspectChannel(
        mutCamp.id,
        pNoEmail.id,
        "email",
      );
      assert.equal(badSwitch.ok, false);
      if (!badSwitch.ok) assert.match(badSwitch.error, /valid email/i);

      // Setting email on an uncalled call_list prospect auto-promotes it to email/discovered.
      const setEmailAutoPromote = workflows.setProspectEmail(
        mutCamp.id,
        pNoEmail.id,
        "  Manager@NoEmailClinic.ie ",
      );
      assert.equal(setEmailAutoPromote.ok, true);
      const promotedEmailRow = store.getOutreachProspect(pNoEmail.id)!;
      assert.equal(promotedEmailRow.email, "manager@noemailclinic.ie");
      assert.equal(promotedEmailRow.channel, "email");
      assert.equal(promotedEmailRow.status, "discovered");
      assert.equal(promotedEmailRow.callStatus, null);
      assert.equal(promotedEmailRow.enrichStatus, "enriched");

      // Setting email on a call_list prospect WITH recorded call disposition keeps it on call_list.
      const pSpokeCall = store.upsertOutreachProspect({
        campaignId: mutCamp.id,
        placeId: "mut_spoke_call",
        businessName: "Spoke Already Ltd",
        phone: "046 900 4444",
        channel: "call",
        status: "call_list",
        callStatus: "spoke",
        enrichStatus: "no_email",
      }).prospect;
      const setEmailKeepCall = workflows.setProspectEmail(
        mutCamp.id,
        pSpokeCall.id,
        "owner@spokealready.ie",
      );
      assert.equal(setEmailKeepCall.ok, true);
      assert.equal(
        store.getOutreachProspect(pSpokeCall.id)?.email,
        "owner@spokealready.ie",
      );
      assert.equal(
        store.getOutreachProspect(pSpokeCall.id)?.status,
        "call_list",
      );

      // Suppression blocks email override, and contacted/terminal status blocks both channel switch and email override.
      const supRes = workflows.addOutreachSuppression({
        target: "blockedcorp.ie",
        reason: "manual",
      });
      assert.equal(supRes.ok, true);
      const setSuppressedEmail = workflows.setProspectEmail(
        mutCamp.id,
        pNoEmail.id,
        "hr@blockedcorp.ie",
      );
      assert.equal(setSuppressedEmail.ok, false);
      if (!setSuppressedEmail.ok) {
        assert.match(setSuppressedEmail.error, /suppression/i);
      }

      store.updateOutreachProspect(pChannel.id, {
        status: "sent",
        lastContactedAt: Date.now(),
      });
      assert.equal(
        workflows.switchProspectChannel(mutCamp.id, pChannel.id, "call").ok,
        false,
      );
      assert.equal(
        workflows.setProspectEmail(mutCamp.id, pChannel.id, "new@navandental.ie")
          .ok,
        false,
      );

      // ── 7. discoverAndEnrichCampaign & createOrUpdateAndDiscoverCampaign with fake adapters ──
      assert.match(
        workflows.translateDiscoveryError("not_configured"),
        /GOOGLE_PLACES_API_KEY/,
      );
      assert.match(
        workflows.translateDiscoveryError("cap_reached"),
        /monthly local business research cap/i,
      );

      const campCountBeforePreflight = store.listOutreachCampaigns().length;
      const unconfiguredDisc = await workflows.createOrUpdateAndDiscoverCampaign(
        { tenantId: tid, preset: "local-offices", locationQuery: "Navan" },
        { isPlacesConfigured: () => false },
      );
      assert.equal(unconfiguredDisc.ok, false);
      assert.equal(
        store.listOutreachCampaigns().length,
        campCountBeforePreflight,
      );

      const cappedDisc = await workflows.createOrUpdateAndDiscoverCampaign(
        { tenantId: tid, preset: "local-offices", locationQuery: "Navan" },
        {
          isPlacesConfigured: () => true,
          assertUnderResearchCap: () => {
            throw new ResearchCapError();
          },
        },
      );
      assert.equal(cappedDisc.ok, false);
      assert.equal(
        store.listOutreachCampaigns().length,
        campCountBeforePreflight,
      );

      let capturedEnrichLimit = 0;
      const fakeDiscoverSuccess =
        await workflows.createOrUpdateAndDiscoverCampaign(
          {
            tenantId: tid,
            preset: "local-offices",
            locationQuery: "Navan, Co. Meath",
          },
          {
            isPlacesConfigured: () => true,
            assertUnderResearchCap: () => {},
            discover: async (cid) => {
              store.upsertOutreachProspect({
                campaignId: cid,
                placeId: "disc_fake_1",
                businessName: "Fake Office 1",
                email: "hr@fakeoffice1.ie",
                websiteUrl: "https://fakeoffice1.ie",
                channel: "email",
                status: "discovered",
                enrichStatus: "enriched",
              });
              store.upsertOutreachProspect({
                campaignId: cid,
                placeId: "disc_fake_2",
                businessName: "Fake Office 2",
                phone: "046 900 8888",
                channel: "call",
                status: "call_list",
                enrichStatus: "no_email",
              });
              return {
                ok: true,
                discovered: 2,
                newCount: 2,
                skippedClosed: 1,
                cappedKeywords: 1,
              };
            },
            enrich: async (_cid, limit) => {
              capturedEnrichLimit = limit ?? 0;
              return {
                enriched: 1,
                emailReady: 1,
                callList: 1,
                failed: 1,
              };
            },
          },
        );
      assert.equal(fakeDiscoverSuccess.ok, true);
      if (fakeDiscoverSuccess.ok) {
        assert.equal(fakeDiscoverSuccess.createdCampaign, true);
        assert.equal(capturedEnrichLimit, 40);
        assert.equal(fakeDiscoverSuccess.discovered, 2);
        assert.equal(fakeDiscoverSuccess.newCount, 2);
        assert.equal(fakeDiscoverSuccess.skippedClosed, 1);
        assert.equal(fakeDiscoverSuccess.summary.emailReady, 1);
        assert.equal(fakeDiscoverSuccess.summary.callList, 1);
        assert.equal(fakeDiscoverSuccess.errors.length, 2);
      }

      // ── 8. Campaign activate / pause preflight ──
      const statusCamp = store.createOutreachCampaign({
        name: "Preflight Status Test",
        locationQuery: "Navan",
        keywords: ["architects"],
      });
      store.updateOutreachCampaign(statusCamp.id, {
        status: "paused",
        consecutiveFailures: 3,
        pauseReason: "SMTP error",
      });

      const activateNoEmail = workflows.setCampaignSendingStatus(
        statusCamp.id,
        tid,
        "active",
        { isEmailConfigured: () => false },
      );
      assert.equal(activateNoEmail.ok, false);
      if (!activateNoEmail.ok) {
        assert.match(activateNoEmail.error, /Email sending is not configured/i);
      }
      assert.equal(store.getOutreachCampaign(statusCamp.id)?.status, "paused");

      const activateOk = workflows.setCampaignSendingStatus(
        statusCamp.id,
        tid,
        "active",
        { isEmailConfigured: () => true },
      );
      assert.equal(activateOk.ok, true);
      const afterActivate = store.getOutreachCampaign(statusCamp.id)!;
      assert.equal(afterActivate.status, "active");
      assert.equal(afterActivate.consecutiveFailures, 0);
      assert.equal(afterActivate.pauseReason, null);

      const pauseOk = workflows.setCampaignSendingStatus(
        statusCamp.id,
        tid,
        "paused",
      );
      assert.equal(pauseOk.ok, true);
      assert.equal(store.getOutreachCampaign(statusCamp.id)?.status, "paused");

      const invalidDraftStatus = workflows.setCampaignSendingStatus(
        statusCamp.id,
        tid,
        "draft",
      );
      assert.equal(invalidDraftStatus.ok, false);
    });
  });

  console.log("workflows.test.ts: all assertions passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

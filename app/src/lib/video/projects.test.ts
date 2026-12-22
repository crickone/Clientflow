// Run: npm test -- src/lib/video/projects.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("redirect() stub called in a test");
      },
      notFound: () => {
        throw new Error("notFound() stub called in a test");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal(
    "../adonisMap/testSupport",
  ) as typeof import("../adonisMap/testSupport");
  const { runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { setKey } = requireLocal("../settings") as typeof import("../settings");
  const { AiCapError } = requireLocal(
    "../ai/usage",
  ) as typeof import("../ai/usage");
  const {
    addAsset,
    applyConversationalAiEdit,
    applyManualProjectPatch,
    assertProjectCanTransition,
    canEditProject,
    canPlanProject,
    canRenderProject,
    canTranscribeProject,
    createProject,
    createProjectWithClips,
    ensureUploadDir,
    getAssets,
    getProject,
    hasRenderablePlan,
    listProjects,
    planProject,
    ProjectTransitionError,
    renderProjectPipeline,
    setStatus,
    transcribeProject,
    updateProjectFields,
  } = requireLocal("./projects") as typeof import("./projects");
  const {
    parseTimeline,
    resolveProjectTimeline,
    synthesizeTimeline,
  } = requireLocal("./timeline") as typeof import("./timeline");
  const { projectDirFor, tenantUploadRoot } = requireLocal(
    "./uploadPaths",
  ) as typeof import("./uploadPaths");
  const { parseVideoEditConfig } = requireLocal(
    "./styleModel",
  ) as typeof import("./styleModel");

  type Transcript = import("../ai/transcribe").Transcript;
  type CutPlan = import("../ai/planCut").CutPlan;
  type AiEditDirectorInput =
    import("../ai/video/aiEditDirector").AiEditDirectorInput;
  type RenderInput = import("./render").RenderInput;
  type ClipVisionSummary = import("./styleModel").ClipVisionSummary;

  let passed = 0;
  function ok(name: string, cond: boolean) {
    assert.ok(cond, name);
    passed++;
  }

  const sampleTranscript: Transcript = {
    language: "en",
    durationSeconds: 14,
    text: "Welcome to recovery. Feel stronger faster with hyperbaric oxygen.",
    words: [
      { word: "Welcome", start: 0.2, end: 0.7 },
      { word: "to", start: 0.7, end: 0.9 },
      { word: "recovery.", start: 0.9, end: 1.6 },
      { word: "Feel", start: 4.5, end: 4.9 },
      { word: "stronger", start: 4.9, end: 5.5 },
      { word: "faster", start: 5.5, end: 6.0 },
      { word: "with", start: 6.0, end: 6.3 },
      { word: "hyperbaric", start: 6.3, end: 7.0 },
      { word: "oxygen.", start: 7.0, end: 7.8 },
    ],
    segments: [
      { id: 0, start: 0.2, end: 1.6, text: "Welcome to recovery." },
      {
        id: 1,
        start: 4.5,
        end: 7.8,
        text: "Feel stronger faster with hyperbaric oxygen.",
      },
    ],
  };

  // ── 1. resolveProjectTimeline pure contract ─────────────────────────────
  {
    const persistedDoc = {
      mainSegments: [{ sourceStart: 4.0, sourceEnd: 8.0 }],
      brollInserts: [{ startSec: 1, endSec: 3, brollAssetId: 42, brollStartSec: 0 }],
    };
    const fromPersisted = resolveProjectTimeline(
      {
        timelineJson: JSON.stringify(persistedDoc),
        autoTrimSilence: true,
        planJson: null,
      },
      sampleTranscript,
    );
    assert.deepStrictEqual(
      fromPersisted,
      persistedDoc,
      "resolveProjectTimeline returns parsed timelineJson when present",
    );
    passed++;

    const synthesized = resolveProjectTimeline(
      {
        timelineJson: null,
        autoTrimSilence: true,
        planJson: JSON.stringify({
          brollInserts: [
            { startSec: 1.0, endSec: 2.5, brollAssetId: 7, reason: "legacy" },
          ],
        }),
      },
      sampleTranscript,
    );
    const expected = synthesizeTimeline(
      {
        autoTrimSilence: true,
        planJson: JSON.stringify({
          brollInserts: [
            { startSec: 1.0, endSec: 2.5, brollAssetId: 7, reason: "legacy" },
          ],
        }),
      },
      sampleTranscript,
    );
    assert.deepStrictEqual(
      synthesized,
      expected,
      "resolveProjectTimeline synthesizes fallback timeline when timelineJson is absent",
    );
    ok(
      "autoTrimSilence splits long 2.9s silence into 2 segments",
      synthesized.mainSegments.length === 2,
    );
    assert.strictEqual(synthesized.brollInserts.length, 1);
    passed++;

    const emptySegmentsFallback = resolveProjectTimeline(
      {
        timelineJson: JSON.stringify({ mainSegments: [], brollInserts: [] }),
        autoTrimSilence: false,
        planJson: null,
      },
      sampleTranscript,
    );
    assert.strictEqual(
      emptySegmentsFallback.mainSegments.length,
      1,
      "resolveProjectTimeline falls back to synthesis when persisted mainSegments is empty",
    );
    passed++;
  }

  const slug = `video-projects-test-${Date.now()}`;
  let capturedTenantId = 0;

  try {
    await withScratchTenant(slug, async (tenantId) => {
      capturedTenantId = tenantId;

      await runWithTenant(tenantId, async () => {
        setKey("business_profile", {
          businessName: "Optimal Health",
          website: "optimalhealth.ie",
          phone: "083 123 4567",
          location: "Clonmel",
        });

        // ── 2. Atomic createProjectWithClips rollback on failure ──────────
        let createdDirDuringAttempt = "";
        let createdIdDuringAttempt = 0;
        await assert.rejects(
          () =>
            createProjectWithClips(
              {
                name: "Doomed Upload",
                aspectRatio: "9:16",
                targetSeconds: 30,
                toneNotes: null,
              },
              { libraryMain: "missing.mp4" },
              {
                ingestClips: async (projectId) => {
                  createdIdDuringAttempt = projectId;
                  createdDirDuringAttempt = ensureUploadDir(projectId);
                  fs.writeFileSync(
                    path.join(createdDirDuringAttempt, "partial.mp4"),
                    Buffer.from("partial"),
                  );
                  addAsset({
                    projectId,
                    kind: "main",
                    filename: "partial.mp4",
                    originalName: "partial.mp4",
                    mimeType: "video/mp4",
                    sizeBytes: 7,
                    durationSeconds: 5,
                    width: 1080,
                    height: 1920,
                  });
                  throw new Error("Simulated clip ingestion failure");
                },
              },
            ),
          /Simulated clip ingestion failure/,
        );
        passed++;

        ok("failed creation captured a project id", createdIdDuringAttempt > 0);
        assert.strictEqual(
          getProject(createdIdDuringAttempt),
          null,
          "orphaned video_projects row must be deleted on clip ingestion error",
        );
        assert.strictEqual(
          getAssets(createdIdDuringAttempt).length,
          0,
          "partial video_assets rows must be deleted on clip ingestion error",
        );
        assert.strictEqual(
          fs.existsSync(createdDirDuringAttempt),
          false,
          "upload directory on disk must be removed on clip ingestion error",
        );
        assert.strictEqual(
          listProjects().length,
          0,
          "no orphaned projects exist after rollback",
        );
        passed += 4;

        // Successful atomic creation preserves autoPickLibraryBroll: false
        const createdOk = await createProjectWithClips(
          {
            name: "Clean Atomic Reel",
            aspectRatio: "1:1",
            targetSeconds: 45,
            toneNotes: "Warm",
            autoPickLibraryBroll: false,
          },
          {},
          {
            ingestClips: async (projectId) => {
              const dir = ensureUploadDir(projectId);
              fs.writeFileSync(path.join(dir, "main.mp4"), Buffer.from("mp4"));
              addAsset({
                projectId,
                kind: "main",
                filename: "main.mp4",
                originalName: "main.mp4",
                mimeType: "video/mp4",
                sizeBytes: 3,
                durationSeconds: 14,
                width: 1080,
                height: 1080,
              });
            },
          },
        );
        ok(
          "successful createProjectWithClips persists project",
          getProject(createdOk.id) !== null,
        );
        assert.strictEqual(
          parseVideoEditConfig(createdOk.editConfigJson).autoPickLibraryBroll,
          false,
          "autoPickLibraryBroll: false is stored on initial insert",
        );
        passed++;

        // ── 3. Unified status-transition guard + useSavedPlan live bug fix ──
        const timelineOnlyProject = {
          status: "transcribed" as const,
          transcriptJson: JSON.stringify(sampleTranscript),
          timelineJson: JSON.stringify({
            mainSegments: [{ sourceStart: 0, sourceEnd: 10 }],
            brollInserts: [],
          }),
          planJson: null,
        };
        assert.strictEqual(
          hasRenderablePlan(timelineOnlyProject),
          true,
          "hasRenderablePlan must be true when ONLY timelineJson exists (planJson === null)",
        );
        assert.deepStrictEqual(
          canRenderProject(timelineOnlyProject, { useSavedPlan: true }),
          { ok: true },
          "useSavedPlan: true must be allowed when ONLY timelineJson exists",
        );
        passed += 2;

        const planOnlyProject = {
          status: "transcribed" as const,
          transcriptJson: JSON.stringify(sampleTranscript),
          timelineJson: null,
          planJson: JSON.stringify({ brollInserts: [] }),
        };
        assert.strictEqual(
          hasRenderablePlan(planOnlyProject),
          true,
          "hasRenderablePlan remains true for legacy planJson-only projects",
        );
        assert.deepStrictEqual(
          canRenderProject(planOnlyProject, { useSavedPlan: true }),
          { ok: true },
        );
        passed += 2;

        const noPlanProject = {
          status: "transcribed" as const,
          transcriptJson: JSON.stringify(sampleTranscript),
          timelineJson: null,
          planJson: null,
        };
        assert.strictEqual(hasRenderablePlan(noPlanProject), false);
        const rejectedSavedPlan = canRenderProject(noPlanProject, {
          useSavedPlan: true,
        });
        assert.strictEqual(rejectedSavedPlan.ok, false);
        if (!rejectedSavedPlan.ok) {
          assert.strictEqual(rejectedSavedPlan.status, 400);
        }
        passed += 3;

        // Busy states reject edit / transcribe / plan / render with 409
        for (const busy of ["transcribing", "planning", "rendering"] as const) {
          const busyProj = {
            status: busy,
            transcriptJson: JSON.stringify(sampleTranscript),
            timelineJson: null,
            planJson: null,
          };
          const e = canEditProject(busyProj);
          const t = canTranscribeProject(busyProj);
          const p = canPlanProject(busyProj);
          const r = canRenderProject(busyProj);
          assert.ok(!e.ok && e.status === 409, `edit blocked during ${busy}`);
          assert.ok(!t.ok && t.status === 409, `transcribe blocked during ${busy}`);
          assert.ok(!p.ok && p.status === 409, `plan blocked during ${busy}`);
          assert.ok(!r.ok && r.status === 409, `render blocked during ${busy}`);
          passed += 4;
        }

        // assertProjectCanTransition throws ProjectTransitionError with httpStatus
        assert.throws(
          () =>
            assertProjectCanTransition(
              {
                status: "queued",
                transcriptJson: null,
                timelineJson: null,
                planJson: null,
              },
              "plan",
            ),
          (err: unknown) =>
            err instanceof ProjectTransitionError && err.httpStatus === 409,
        );
        assert.throws(
          () =>
            assertProjectCanTransition(
              {
                status: "transcribed",
                transcriptJson: null,
                timelineJson: null,
                planJson: null,
              },
              "render",
            ),
          (err: unknown) =>
            err instanceof ProjectTransitionError && err.httpStatus === 400,
        );
        passed += 2;

        // ── 4. Shared applyManualProjectPatch ─────────────────────────────
        setStatus(createdOk.id, "rendering");
        const busyPatch = applyManualProjectPatch(createdOk.id, {
          captionFont: "Inter",
        });
        assert.ok(!busyPatch.ok && busyPatch.status === 409);
        setStatus(createdOk.id, "transcribed", {
          transcriptJson: JSON.stringify(sampleTranscript),
        });
        const emptyPatch = applyManualProjectPatch(createdOk.id, {});
        assert.ok(!emptyPatch.ok && emptyPatch.status === 400);
        const goodPatch = applyManualProjectPatch(createdOk.id, {
          captionFont: "Inter",
          timeline: {
            mainSegments: [{ sourceStart: 0, sourceEnd: 10 }],
            // Stale asset ID 999999 must self-heal (be dropped) without rejecting.
            brollInserts: [
              { startSec: 1, endSec: 3, brollAssetId: 999999, reason: "stale" },
            ],
          },
        });
        assert.ok(goodPatch.ok, "valid manual patch succeeds");
        if (goodPatch.ok) {
          assert.strictEqual(goodPatch.project.captionFont, "Inter");
          const savedTl = parseTimeline(goodPatch.project.timelineJson);
          assert.ok(savedTl && savedTl.brollInserts.length === 0);
        }
        passed += 4;

        // ── 5. applyConversationalAiEdit (all 4 drift fixes + persist flag) ─
        const aiProj = createProject({
          name: "AI Edit Drift Check",
          aspectRatio: "9:16",
          targetSeconds: 30,
          toneNotes: null,
        });
        setStatus(aiProj.id, "transcribed", {
          transcriptJson: JSON.stringify(sampleTranscript),
        });
        addAsset({
          projectId: aiProj.id,
          kind: "main",
          filename: "main.mp4",
          originalName: "talking.mp4",
          mimeType: "video/mp4",
          sizeBytes: 100,
          durationSeconds: 14,
          width: 1080,
          height: 1920,
        });
        // Ready B-roll with NULL durationSeconds -> must default to 4 (not 0)
        const readyNullDurBroll = addAsset({
          projectId: aiProj.id,
          kind: "broll",
          filename: "broll-ready.mp4",
          originalName: "Chamber Shot.mp4",
          mimeType: "video/mp4",
          sizeBytes: 50,
          durationSeconds: null,
          width: 1080,
          height: 1920,
        });
        // Unready placeholders: empty filename & generating/failed genStatus -> MUST be filtered out
        db.insert(schema.videoAssets)
          .values([
            {
              projectId: aiProj.id,
              kind: "broll",
              filename: "",
              originalName: "Empty filename placeholder",
              mimeType: "video/mp4",
              sizeBytes: 0,
              genStatus: null,
            },
            {
              projectId: aiProj.id,
              kind: "broll",
              filename: "inflight.mp4",
              originalName: "Generating clip",
              mimeType: "video/mp4",
              sizeBytes: 0,
              genStatus: "generating",
            },
            {
              projectId: aiProj.id,
              kind: "broll",
              filename: "broken.mp4",
              originalName: "Failed clip",
              mimeType: "video/mp4",
              sizeBytes: 0,
              genStatus: "failed",
            },
          ])
          .run();

        let observedDirectorInput: AiEditDirectorInput | null = null;

        // 5a. persist: false does NOT overwrite DB
        const previewRes = await applyConversationalAiEdit(
          aiProj.id,
          "Warm grade and hook banner",
          {
            persist: false,
            adapters: {
              runAiEdit: async (input) => {
                observedDirectorInput = input;
                return {
                  ok: true,
                  plan: {
                    summary: "Applied warm luxury grade and hook banner.",
                    changes: ["Applied Warm Luxury grade", "Added hook banner"],
                    stylePatch: {
                      colorGrade: "warm_luxury",
                      hookTitle: "RECOVERY REDEFINED",
                    },
                  },
                };
              },
            },
          },
        );
        assert.ok(previewRes.ok, "persist:false AI edit succeeds");
        assert.ok(observedDirectorInput !== null);
        const dirIn = observedDirectorInput as unknown as AiEditDirectorInput;
        assert.strictEqual(
          dirIn.businessContact,
          "optimalhealth.ie · 083 123 4567",
          "businessContact uses consistent ' · ' separator",
        );
        assert.strictEqual(
          dirIn.brollAssets.length,
          1,
          "unready empty-filename / generating / failed B-roll assets are filtered out",
        );
        assert.strictEqual(dirIn.brollAssets[0].assetId, readyNullDurBroll.id);
        assert.strictEqual(
          dirIn.brollAssets[0].durationSeconds,
          4,
          "null B-roll durationSeconds defaults to 4 (not 0)",
        );
        const afterPreview = getProject(aiProj.id)!;
        assert.strictEqual(
          parseVideoEditConfig(afterPreview.editConfigJson).colorGrade,
          "none",
          "persist:false must NOT mutate editConfigJson in DB",
        );
        assert.strictEqual(
          afterPreview.timelineJson,
          null,
          "persist:false must NOT mutate timelineJson in DB",
        );
        passed += 7;

        // 5b. persist: true saves timeline, editConfig, and fieldsPatch to DB
        const savedRes = await applyConversationalAiEdit(
          aiProj.id,
          "Apply warm luxury grade and Inter captions",
          {
            persist: true,
            adapters: {
              runAiEdit: async () => ({
                ok: true,
                plan: {
                  summary: "Saved warm luxury grade and Inter font.",
                  changes: ["Applied Warm Luxury grade", "Changed caption font to Inter"],
                  stylePatch: {
                    colorGrade: "warm_luxury",
                    hookTitle: "RECOVERY REDEFINED",
                  },
                  fieldsPatch: {
                    captionFont: "Inter",
                  },
                },
              }),
            },
          },
        );
        assert.ok(savedRes.ok, "persist:true AI edit succeeds");
        const afterSave = getProject(aiProj.id)!;
        assert.strictEqual(
          parseVideoEditConfig(afterSave.editConfigJson).colorGrade,
          "warm_luxury",
          "persist:true saves editConfigJson",
        );
        assert.strictEqual(
          afterSave.captionFont,
          "Inter",
          "persist:true saves fieldsPatch",
        );
        assert.ok(
          parseTimeline(afterSave.timelineJson) !== null,
          "persist:true saves timelineJson",
        );
        passed += 4;

        // 5c. AiCapError is caught cleanly with status 402 and code "ai_cap"
        const capRes = await applyConversationalAiEdit(
          aiProj.id,
          "Add progress bar",
          {
            persist: true,
            adapters: {
              runAiEdit: async () => {
                throw new AiCapError("Monthly AI cap reached.");
              },
            },
          },
        );
        assert.strictEqual(capRes.ok, false, "AiCapError returns ok:false (no unhandled throw)");
        if (!capRes.ok) {
          assert.strictEqual(capRes.status, 402);
          assert.strictEqual(capRes.code, "ai_cap");
        }
        passed += 3;

        // ── 6. Awaitable pipeline end-to-end: transcribe -> plan -> render ──
        const pipeProj = createProject({
          name: "End-to-End Pipeline Reel",
          aspectRatio: "9:16",
          targetSeconds: 30,
          toneNotes: "Crisp clinic intro",
        });
        const pipeDir = ensureUploadDir(pipeProj.id);
        fs.writeFileSync(path.join(pipeDir, "main.mp4"), Buffer.from("main"));
        const pipeMain = addAsset({
          projectId: pipeProj.id,
          kind: "main",
          filename: "main.mp4",
          originalName: "doctor-intro.mp4",
          mimeType: "video/mp4",
          sizeBytes: 4,
          durationSeconds: 14,
          width: 1920,
          height: 1080,
        });

        let autoPopulateCalls = 0;
        let visionCalls = 0;
        let planCalls = 0;
        let capturedRenderInput: RenderInput | null = null;
        let addedBrollId = 0;

        const fakeAdapters = {
          transcribe: async () => sampleTranscript,
          autoPopulateLibraryBroll: async ({ projectId }: { projectId: number }) => {
            autoPopulateCalls++;
            const b = addAsset({
              projectId,
              kind: "broll",
              filename: "lib-hbot.mp4",
              originalName: "HBOT - 01.mp4",
              mimeType: "video/mp4",
              sizeBytes: 10,
              durationSeconds: 6,
              width: 1080,
              height: 1920,
            });
            addedBrollId = b.id;
            return [b.id];
          },
          ensureVision: async () => {
            visionCalls++;
            const map = new Map<number, ClipVisionSummary>();
            map.set(pipeMain.id, {
              summary: "Clinician speaking on right third",
              tags: ["clinician"],
              bestStartSec: 0,
              cropOffsetX: 0.25,
            });
            if (addedBrollId) {
              map.set(addedBrollId, {
                summary: "Hyperbaric chamber door closing",
                tags: ["hbot"],
                bestStartSec: 1.0,
              });
            }
            return map;
          },
          planEdit: async (): Promise<CutPlan> => {
            planCalls++;
            return {
              brollInserts: addedBrollId
                ? [
                    {
                      startSec: 4.8,
                      endSec: 7.2,
                      brollAssetId: addedBrollId,
                      reason: "Matches hyperbaric mention",
                      brollStartSec: 1.0,
                    },
                  ]
                : [],
              storyOrder: [1, 0],
              suggestedHookTitle: "FASTER RECOVERY",
              suggestedColorGrade: "clean_clinical",
              suggestedCaptionStyle: "pill_box",
            };
          },
          resolveLogoPath: async () => null,
          render: async (input: RenderInput) => {
            capturedRenderInput = input;
            fs.writeFileSync(input.outputPath, Buffer.from("rendered-mp4"));
          },
        };

        // 6a. transcribeProject runs transcribe -> auto-match -> vision -> plan -> status "transcribed"
        const tRes = await transcribeProject(pipeProj.id, {
          adapters: fakeAdapters,
        });
        assert.strictEqual(tRes.transcript.segments.length, 2);
        assert.strictEqual(autoPopulateCalls, 1, "auto-populates B-roll when none attached");
        assert.strictEqual(visionCalls, 1, "runs vision summaries during initial plan");
        assert.strictEqual(planCalls, 1, "runs cut planner during initial plan");

        const afterTranscribe = getProject(pipeProj.id)!;
        assert.strictEqual(afterTranscribe.status, "transcribed");
        assert.ok(afterTranscribe.transcriptJson !== null);
        assert.ok(afterTranscribe.planJson !== null);
        assert.ok(afterTranscribe.timelineJson !== null);
        const mergedCfg = parseVideoEditConfig(afterTranscribe.editConfigJson);
        assert.strictEqual(mergedCfg.hookTitle, "FASTER RECOVERY");
        assert.strictEqual(mergedCfg.colorGrade, "clean_clinical");
        assert.strictEqual(
          mergedCfg.captionStyle,
          "brand",
          "automatic brand captions are preserved and never clobbered by AI cut planning",
        );
        assert.strictEqual(mergedCfg.cropOffsetX, 0.25);
        passed += 11;

        // 6b. planProject with autoStoryCut: true reorders story segments
        await planProject(pipeProj.id, {
          autoStoryCut: true,
          adapters: fakeAdapters,
        });
        const afterPlan = getProject(pipeProj.id)!;
        assert.strictEqual(afterPlan.status, "transcribed");
        assert.strictEqual(
          autoPopulateCalls,
          1,
          "does not re-run autoPopulateLibraryBroll once B-roll exists",
        );
        assert.strictEqual(planCalls, 2);
        const storyTl = parseTimeline(afterPlan.timelineJson)!;
        assert.ok(
          storyTl.mainSegments[0].sourceStart >= 4.0,
          "autoStoryCut places segment 1 (4.5s) before segment 0 (0.2s)",
        );
        assert.strictEqual(
          parseVideoEditConfig(afterPlan.editConfigJson).autoStoryCut,
          true,
        );
        passed += 5;

        // Add a generating placeholder to ensure renderProjectPipeline excludes it
        db.insert(schema.videoAssets)
          .values({
            projectId: pipeProj.id,
            kind: "broll",
            filename: "",
            originalName: "Generating placeholder",
            mimeType: "video/mp4",
            sizeBytes: 0,
            genStatus: "generating",
          })
          .run();

        // Enable endCard without contact to verify fallback contact injection
        const cfgWithEndCard = parseVideoEditConfig(afterPlan.editConfigJson);
        cfgWithEndCard.endCard = {
          enabled: true,
          headline: "Book Today",
          cta: "Book Now",
          contact: "",
          durationSec: 3,
        };
        updateProjectFields(pipeProj.id, {
          editConfigJson: JSON.stringify(cfgWithEndCard),
        });

        // 6c. renderProjectPipeline renders from timeline without re-running planEdit
        const rRes = await renderProjectPipeline(pipeProj.id, {
          adapters: fakeAdapters,
        });
        assert.strictEqual(
          planCalls,
          2,
          "renderProjectPipeline uses saved timeline and does not re-plan",
        );
        assert.ok(capturedRenderInput !== null);
        const rIn = capturedRenderInput as unknown as RenderInput;
        assert.strictEqual(
          rIn.brollAssets.length,
          1,
          "renderProjectPipeline excludes unready generating B-roll assets",
        );
        assert.strictEqual(
          rIn.editConfig?.endCard?.contact,
          "083 123 4567",
          "endCard contact falls back to tenant phone",
        );
        const afterRender = getProject(pipeProj.id)!;
        assert.strictEqual(afterRender.status, "rendered");
        assert.strictEqual(afterRender.outputFilename, rRes.outputFilename);
        assert.ok(fs.existsSync(rRes.outputPath));
        passed += 7;

        // 6d. renderProjectPipeline fallback planning (no timelineJson, useSavedPlan=false)
        // uses the SAME shared planProjectPipeline (populating planJson + timelineJson + editConfigJson)
        const legacyProj = createProject({
          name: "Legacy Render Plan Fallback",
          aspectRatio: "1:1",
          targetSeconds: 30,
          toneNotes: null,
        });
        const legacyDir = ensureUploadDir(legacyProj.id);
        fs.writeFileSync(path.join(legacyDir, "main.mp4"), Buffer.from("main"));
        addAsset({
          projectId: legacyProj.id,
          kind: "main",
          filename: "main.mp4",
          originalName: "legacy.mp4",
          mimeType: "video/mp4",
          sizeBytes: 4,
          durationSeconds: 14,
          width: 1080,
          height: 1080,
        });
        setStatus(legacyProj.id, "transcribed", {
          transcriptJson: JSON.stringify(sampleTranscript),
        });
        await renderProjectPipeline(legacyProj.id, {
          useSavedPlan: false,
          adapters: {
            ...fakeAdapters,
            autoPopulateLibraryBroll: async () => [],
            ensureVision: async () => new Map(),
          },
        });
        const afterLegacyRender = getProject(legacyProj.id)!;
        assert.strictEqual(afterLegacyRender.status, "rendered");
        assert.ok(
          afterLegacyRender.planJson !== null &&
            afterLegacyRender.timelineJson !== null,
          "fallback render planning persists both planJson and timelineJson via shared pipeline",
        );
        assert.strictEqual(
          parseVideoEditConfig(afterLegacyRender.editConfigJson).hookTitle,
          "FASTER RECOVERY",
          "fallback render planning merges director suggestions via shared pipeline",
        );
        passed += 3;

        // 6e. Guarded planning failure during transcribeProject still saves transcript
        const cappedProj = createProject({
          name: "Capped Tenant Reel",
          aspectRatio: "9:16",
          targetSeconds: 30,
          toneNotes: null,
        });
        const cappedDir = ensureUploadDir(cappedProj.id);
        fs.writeFileSync(path.join(cappedDir, "main.mp4"), Buffer.from("main"));
        addAsset({
          projectId: cappedProj.id,
          kind: "main",
          filename: "main.mp4",
          originalName: "capped.mp4",
          mimeType: "video/mp4",
          sizeBytes: 4,
          durationSeconds: 14,
          width: 1080,
          height: 1920,
        });
        const cappedRes = await transcribeProject(cappedProj.id, {
          adapters: {
            transcribe: async () => sampleTranscript,
            autoPopulateLibraryBroll: async () => [],
            ensureVision: async () => new Map(),
            planEdit: async () => {
              throw new AiCapError("Monthly AI cap reached.");
            },
          },
        });
        assert.strictEqual(cappedRes.plan, null);
        const afterCapped = getProject(cappedProj.id)!;
        assert.strictEqual(
          afterCapped.status,
          "transcribed",
          "planning AiCapError during transcription still saves transcript and lands on transcribed",
        );
        assert.ok(afterCapped.transcriptJson !== null);
        passed += 3;

        // Clean up tenant upload dirs created during test
        void projectDirFor;
      });
    });

    console.log(`projects.test.ts: all ${passed} assertions passed`);
  } finally {
    if (capturedTenantId > 0) {
      fs.rmSync(tenantUploadRoot(capturedTenantId), {
        recursive: true,
        force: true,
      });
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

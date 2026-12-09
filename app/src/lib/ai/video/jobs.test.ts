// Run: npm test -- src/lib/ai/video/jobs.test.ts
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
    "../../adonisMap/testSupport",
  ) as typeof import("../../adonisMap/testSupport");
  const { runWithTenant } = requireLocal(
    "../../db/tenant",
  ) as typeof import("../../db/tenant");
  const { controlSqlite } = requireLocal(
    "../../db/control",
  ) as typeof import("../../db/control");
  const { AiCapError, recordFlatUsage, setTenantCapCents } = requireLocal(
    "../usage",
  ) as typeof import("../usage");
  const {
    addLibraryAsset,
    deleteLibraryAsset,
    libraryDir,
  } = requireLocal("../../image/library") as typeof import("../../image/library");
  const { transposeFor } = requireLocal(
    "../../video/ffmpeg",
  ) as typeof import("../../video/ffmpeg");
  const {
    addAsset,
    createProject,
    ensureUploadDir,
    getAssets,
    getProject,
    updateProjectFields,
  } = requireLocal("../../video/projects") as typeof import("../../video/projects");
  const {
    filterReadyAssets,
    getReadyAssets,
    isAssetReady,
  } = requireLocal(
    "../../video/readyAssets",
  ) as typeof import("../../video/readyAssets");
  const { FAL_V2V_MODEL_ID, VIDEO_MODEL_ID } = requireLocal(
    "./falVideoClient",
  ) as typeof import("./falVideoClient");
  const { RUNWAY_MODEL_ID, RUNWAY_V2V_MODEL_ID } = requireLocal(
    "./runwayClient",
  ) as typeof import("./runwayClient");
  const {
    clampV2vSlice,
    createGeneratingAsset,
    executeBrollGenerationJob,
    executeV2VJob,
    getBrollProviderAvailability,
    getV2VProviderAvailability,
    quoteBrollJob,
    quoteV2VJob,
    resolveV2vProvider,
    startBrollGenerationJobs,
    startV2VJob,
    VideoJobError,
  } = requireLocal("./jobs") as typeof import("./jobs");
  const { projectDirFor } = requireLocal(
    "../../video/uploadPaths",
  ) as typeof import("../../video/uploadPaths");

  let passed = 0;
  function check(name: string, cond: boolean) {
    assert.ok(cond, name);
    passed++;
  }

  // ── 1. Shared transposeFor semantics ───────────────────────────────────────
  assert.strictEqual(transposeFor(undefined), "");
  assert.strictEqual(transposeFor(0), "");
  assert.strictEqual(transposeFor(90), "transpose=1,");
  assert.strictEqual(transposeFor(180), "transpose=1,transpose=1,");
  assert.strictEqual(transposeFor(270), "transpose=2,");
  assert.strictEqual(transposeFor(-90), "transpose=2,");
  assert.strictEqual(transposeFor(450), "transpose=1,");
  assert.strictEqual(transposeFor(NaN), "");
  passed += 8;

  // ── 2. Canonical ready-asset predicate ─────────────────────────────────────
  check("uploaded clip (genStatus null + filename) is ready", isAssetReady({ filename: "main.mp4", genStatus: null }));
  check("completed AI clip (genStatus ready + filename) is ready", isAssetReady({ filename: "aibroll-1.mp4", genStatus: "ready" }));
  check("empty filename is NOT ready", !isAssetReady({ filename: "", genStatus: null }));
  check("whitespace filename is NOT ready", !isAssetReady({ filename: "   ", genStatus: "ready" }));
  check("dot filename is NOT ready", !isAssetReady({ filename: ".", genStatus: null }));
  check("generating row with empty filename is NOT ready", !isAssetReady({ filename: "", genStatus: "generating" }));
  check("generating row even with filename is NOT ready", !isAssetReady({ filename: "partial.mp4", genStatus: "generating" }));
  check("failed row even with filename is NOT ready", !isAssetReady({ filename: "bad.mp4", genStatus: "failed" }));
  check("null asset is NOT ready", !isAssetReady(null));

  const mixed = [
    { id: 1, kind: "main", filename: "main.mp4", genStatus: null },
    { id: 2, kind: "broll", filename: "", genStatus: "generating" },
    { id: 3, kind: "broll", filename: "", genStatus: "failed" },
    { id: 4, kind: "broll", filename: "clip.mp4", genStatus: "ready" },
  ];
  assert.deepEqual(
    filterReadyAssets(mixed).map((a) => a.id),
    [1, 4],
  );
  assert.deepEqual(
    filterReadyAssets(mixed, "broll").map((a) => a.id),
    [4],
  );
  assert.deepEqual(
    filterReadyAssets(mixed, "main").map((a) => a.id),
    [1],
  );
  passed += 3;

  // ── 3. Provider resolution, availability, and flat cost quoting ────────────
  {
    const bothConfigured = {
      fal: { isConfigured: () => true },
      runway: { isConfigured: () => true },
      renderTokensConfigured: () => true,
    };
    const falOnly = {
      fal: { isConfigured: () => true },
      runway: { isConfigured: () => false },
    };
    const runwayOnly = {
      fal: { isConfigured: () => false },
      runway: { isConfigured: () => true },
    };
    const noneConfigured = {
      fal: { isConfigured: () => false },
      runway: { isConfigured: () => false },
      renderTokensConfigured: () => false,
    };

    assert.deepEqual(getBrollProviderAvailability(bothConfigured), {
      falKling26: true,
      runwayGen4: true,
    });
    assert.deepEqual(getV2VProviderAvailability(bothConfigured), {
      klingO1: true,
      runwayAleph: true,
      tokensConfigured: true,
    });

    // B-roll prefers Runway Gen-4 for plain clips when both configured
    const qRunway = quoteBrollJob({ durationSec: 5, count: 2 }, bothConfigured);
    assert.equal(qRunway.genProvider, "runway_gen4");
    assert.equal(qRunway.modelId, RUNWAY_MODEL_ID);
    assert.equal(qRunway.unitCostCents, 25);
    assert.equal(qRunway.estimatedCostCents, 50);

    // B-roll routes two-photo transitions and native audio to Kling 2.6 (fal)
    const qFalAudio = quoteBrollJob(
      { durationSec: 10, count: 1, hasTailPhoto: true, generateAudio: true },
      bothConfigured,
    );
    assert.equal(qFalAudio.genProvider, "fal_kling_26");
    assert.equal(qFalAudio.modelId, VIDEO_MODEL_ID);
    assert.equal(qFalAudio.unitCostCents, 140);
    assert.equal(qFalAudio.estimatedCostCents, 140);

    // Tail photo / audio throws 400 when fal is missing even if Runway is present
    assert.throws(
      () => quoteBrollJob({ durationSec: 5, hasTailPhoto: true }, runwayOnly),
      (err: unknown) => err instanceof VideoJobError && err.status === 400,
    );
    assert.throws(
      () => quoteBrollJob({ durationSec: 5 }, noneConfigured),
      (err: unknown) => err instanceof VideoJobError && err.status === 400,
    );

    // V2V prefers Kling O1 on auto, falls back to Runway Aleph
    assert.equal(resolveV2vProvider("auto", bothConfigured), "kling_o1");
    assert.equal(resolveV2vProvider("auto", runwayOnly), "runway_aleph");
    assert.equal(resolveV2vProvider("runway_aleph", falOnly), null);

    const qV2vFal = quoteV2VJob({ provider: "auto", durationSec: 4 }, bothConfigured);
    assert.equal(qV2vFal.provider, "kling_o1");
    assert.equal(qV2vFal.genProvider, "fal_kling_o1");
    assert.equal(qV2vFal.modelId, FAL_V2V_MODEL_ID);
    assert.equal(qV2vFal.estimatedCostCents, 55);

    const qV2vRunway = quoteV2VJob({ provider: "runway_aleph", durationSec: 8 }, bothConfigured);
    assert.equal(qV2vRunway.provider, "runway_aleph");
    assert.equal(qV2vRunway.genProvider, "runway_aleph");
    assert.equal(qV2vRunway.modelId, RUNWAY_V2V_MODEL_ID);
    assert.equal(qV2vRunway.estimatedCostCents, 150);

    assert.throws(
      () => quoteV2VJob({ provider: "kling_o1", durationSec: 5 }, runwayOnly),
      (err: unknown) => err instanceof VideoJobError && err.status === 400,
    );

    // Slice clamping bounds to [2s, 10s]
    assert.deepEqual(clampV2vSlice(0, 25, 30), {
      startSec: 0,
      endSec: 10,
      durationSec: 10,
    });
    assert.deepEqual(clampV2vSlice(19.5, 20, 20), {
      startSec: 18,
      endSec: 20,
      durationSec: 2,
    });
    passed += 14;
  }

  // ── 4. Scratch-tenant DB boundary tests ────────────────────────────────────
  const slug = `video-jobs-test-${Date.now()}`;
  const createdLibraryIds: number[] = [];
  let createdTenantId: number | null = null;

  await withScratchTenant(slug, async (tenantId) => {
    createdTenantId = tenantId;
    try {
      const { projectId, photo1Id, photo2Id, mainClipId } = runWithTenant(tenantId, () => {
        const proj = createProject({
          name: "Generative Jobs Test Project",
          aspectRatio: "9:16",
          targetSeconds: 30,
          toneNotes: null,
        });

        // Write two tiny fake photo files into the Media Library
        const f1 = `test-job-photo1-${Date.now()}.jpg`;
        const f2 = `test-job-photo2-${Date.now()}.jpg`;
        fs.writeFileSync(path.join(libraryDir(), f1), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
        fs.writeFileSync(path.join(libraryDir(), f2), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
        const p1 = addLibraryAsset({
          filename: f1,
          originalName: "studio-hbot.jpg",
          mimeType: "image/jpeg",
          kind: "image",
          sizeBytes: 4,
          width: 1080,
          height: 1920,
          label: "HBOT",
        });
        const p2 = addLibraryAsset({
          filename: f2,
          originalName: "studio-sauna.jpg",
          mimeType: "image/jpeg",
          kind: "image",
          sizeBytes: 4,
          width: 1080,
          height: 1920,
          label: "Sauna",
        });
        createdLibraryIds.push(p1.id, p2.id);

        // Write a ready main clip on disk for V2V tests
        const dir = ensureUploadDir(proj.id);
        const mainFilename = "main-ready.mp4";
        fs.writeFileSync(path.join(dir, mainFilename), Buffer.from("fake-main-mp4-bytes"));
        const main = addAsset({
          projectId: proj.id,
          kind: "main",
          filename: mainFilename,
          originalName: "walkthrough.mp4",
          mimeType: "video/mp4",
          sizeBytes: 19,
          durationSeconds: 12,
          width: 1920,
          height: 1080,
          rotation: 90,
        });

        // Seed a timeline with one B-roll insert for auto-swap verification
        updateProjectFields(proj.id, {
          timelineJson: JSON.stringify({
            mainSegments: [{ sourceStart: 0, sourceEnd: 12 }],
            brollInserts: [
              {
                startSec: 2,
                endSec: 6,
                brollAssetId: main.id,
                brollStartSec: 1,
                reason: "initial",
              },
            ],
          }),
        });

        return {
          projectId: proj.id,
          photo1Id: p1.id,
          photo2Id: p2.id,
          mainClipId: main.id,
        };
      });

      // 4a. Live bug regression: startBrollGenerationJobs enforces assertAiAllowed
      // UPFRONT via real usage cap -> throws AiCapError and inserts ZERO generating rows!
      setTenantCapCents(tenantId, 100);
      recordFlatUsage(tenantId, "video", VIDEO_MODEL_ID, 150);

      let scheduledOnCap = 0;
      assert.throws(
        () =>
          startBrollGenerationJobs(
            {
              projectId,
              libraryAssetIds: [photo1Id, photo2Id],
              durationSec: 5,
            },
            {
              tenantId,
              adapters: {
                fal: { isConfigured: () => true },
                runway: { isConfigured: () => false },
                schedule: () => {
                  scheduledOnCap++;
                },
              },
            },
          ),
        (err: unknown) => err instanceof AiCapError,
        "over-cap tenant must throw AiCapError upfront on B-roll start",
      );
      assert.equal(scheduledOnCap, 0, "no background job scheduled when over cap");
      const assetsAfterCapBroll = runWithTenant(tenantId, () => getAssets(projectId));
      assert.equal(
        assetsAfterCapBroll.length,
        1,
        "ZERO generating rows inserted when B-roll start hits AI cap",
      );

      // Same upfront cap enforcement for startV2VJob
      assert.throws(
        () =>
          startV2VJob(
            {
              projectId,
              sourceAssetId: mainClipId,
              prompt: "Add warm golden sunset light across the studio",
              publicOrigin: "https://app.example.test",
            },
            {
              tenantId,
              adapters: {
                fal: { isConfigured: () => true },
                runway: { isConfigured: () => false },
                renderTokensConfigured: () => true,
                schedule: () => {
                  scheduledOnCap++;
                },
              },
            },
          ),
        (err: unknown) => err instanceof AiCapError,
        "over-cap tenant must throw AiCapError upfront on V2V start",
      );
      assert.equal(
        runWithTenant(tenantId, () => getAssets(projectId)).length,
        1,
        "ZERO generating rows inserted when V2V start hits AI cap",
      );
      passed += 4;

      // Reset cap headroom for happy-path & failure tests
      setTenantCapCents(tenantId, 50_000);

      // 4b. B-roll happy path: atomic "generating" row -> execute -> "ready" + probe + metered once
      const meterCalls: Array<{
        tenantId: number;
        agentKey: string;
        model: string;
        cents: number;
      }> = [];
      const pendingTasks: Array<() => Promise<void>> = [];
      let receivedTailLen = 0;
      let receivedAudioFlag = false;

      const brollAdapters = {
        fal: {
          isConfigured: () => true,
          generateBroll: async (args: {
            imageBytes: Buffer;
            imageMime: string;
            prompt: string;
            durationSec: 5 | 10;
            tailImageBytes?: Buffer;
            tailImageMime?: string;
            generateAudio?: boolean;
          }) => {
            receivedTailLen = args.tailImageBytes?.length ?? 0;
            receivedAudioFlag = Boolean(args.generateAudio);
            return Buffer.from("fake-kling-26-mp4-payload");
          },
        },
        runway: { isConfigured: () => true },
        describeMotion: async () => "Slow documentary push-in on the HBOT chamber.",
        probe: async () => ({
          durationSeconds: 10.04,
          width: 720,
          height: 1280,
          rotation: 0,
          hasAudio: true,
        }),
        assertAllowed: () => {},
        meter: (tid: number, agentKey: string, model: string, cents: number) => {
          meterCalls.push({ tenantId: tid, agentKey, model, cents });
        },
        schedule: (task: () => Promise<void>) => {
          pendingTasks.push(task);
        },
      };

      const startedBroll = startBrollGenerationJobs(
        {
          projectId,
          libraryAssetIds: [photo1Id],
          tailLibraryAssetId: photo2Id,
          generateAudio: true,
          durationSec: 10,
          preset: "camera",
        },
        { tenantId, adapters: brollAdapters },
      );

      assert.equal(startedBroll.assetIds.length, 1);
      assert.equal(startedBroll.provider, "fal_kling_26");
      assert.equal(startedBroll.estimatedCostCents, 140);
      assert.equal(pendingTasks.length, 1);

      // Verify atomic "generating" row state BEFORE worker runs
      const brollId = startedBroll.assetIds[0];
      const beforeRun = runWithTenant(tenantId, () =>
        getAssets(projectId).find((a) => a.id === brollId),
      );
      assert.ok(beforeRun, "generating asset row exists");
      assert.equal(beforeRun!.genStatus, "generating");
      assert.equal(beforeRun!.filename, "");
      assert.equal(beforeRun!.genProvider, "fal_kling_26");

      // Ready-assets query MUST exclude the in-flight row, and startV2VJob MUST reject it
      const readyWhileGenerating = runWithTenant(tenantId, () =>
        getReadyAssets(projectId),
      );
      assert.deepEqual(
        readyWhileGenerating.map((a) => a.id),
        [mainClipId],
      );
      assert.throws(
        () =>
          startV2VJob(
            {
              projectId,
              sourceAssetId: brollId,
              prompt: "Cannot edit generating clip",
              publicOrigin: "https://app.example.test",
            },
            {
              tenantId,
              adapters: {
                fal: { isConfigured: () => true },
                renderTokensConfigured: () => true,
              },
            },
          ),
        (err: unknown) => err instanceof VideoJobError && err.status === 404,
      );

      // Run the scheduled worker deterministically
      await pendingTasks.shift()!();

      const afterRun = runWithTenant(tenantId, () =>
        getAssets(projectId).find((a) => a.id === brollId),
      );
      assert.ok(afterRun);
      assert.equal(afterRun!.genStatus, "ready");
      assert.ok(afterRun!.filename.startsWith("aibroll-") && afterRun!.filename.endsWith(".mp4"));
      assert.equal(afterRun!.durationSeconds, 10.04);
      assert.equal(afterRun!.width, 720);
      assert.equal(afterRun!.height, 1280);
      assert.equal(afterRun!.genError, null);
      assert.ok(
        afterRun!.genPrompt?.includes("Smoothly transition camera and subject motion"),
        "tail transition suffix appended to AI-written prompt",
      );
      assert.equal(receivedTailLen, 4, "tail image bytes forwarded to fal");
      assert.equal(receivedAudioFlag, true, "generateAudio flag forwarded to fal");
      assert.equal(meterCalls.length, 1, "meter called exactly once on B-roll success");
      assert.deepEqual(meterCalls[0], {
        tenantId,
        agentKey: "video",
        model: VIDEO_MODEL_ID,
        cents: 140,
      });
      assert.deepEqual(
        runWithTenant(tenantId, () => getReadyAssets(projectId, "broll")).map((a) => a.id),
        [brollId],
      );
      passed += 14;

      // 4c. B-roll provider failure: transitions -> "failed" with truncated genError & ZERO charge
      const failAsset = runWithTenant(tenantId, () =>
        createGeneratingAsset({
          projectId,
          originalName: "AI b-roll · fail.jpg",
          genPrompt: "test",
          genProvider: "runway_gen4",
        }),
      );
      const longReason = "Runway rejected frame: " + "x".repeat(400);
      const meterCountBeforeFail = meterCalls.length;
      const failOutcome = await executeBrollGenerationJob(
        {
          assetId: failAsset.id,
          projectId,
          libraryAssetId: photo1Id,
          preset: "action",
          durationSec: 5,
          prompt: "Custom prompt",
        },
        {
          tenantId,
          adapters: {
            fal: { isConfigured: () => false },
            runway: {
              isConfigured: () => true,
              generateBroll: async () => {
                throw new Error(longReason);
              },
            },
            assertAllowed: () => {},
            meter: (tid, agentKey, model, cents) => {
              meterCalls.push({ tenantId: tid, agentKey, model, cents });
            },
          },
        },
      );
      assert.equal(failOutcome.ok, false);
      const failedRow = runWithTenant(tenantId, () =>
        getAssets(projectId).find((a) => a.id === failAsset.id),
      );
      assert.equal(failedRow!.genStatus, "failed");
      assert.equal(failedRow!.genError?.length, 300, "genError truncated to 300 chars");
      assert.equal(
        meterCalls.length,
        meterCountBeforeFail,
        "provider failure MUST NOT charge",
      );
      assert.ok(
        !runWithTenant(tenantId, () => getReadyAssets(projectId)).some(
          (a) => a.id === failAsset.id,
        ),
        "failed asset excluded from getReadyAssets",
      );
      passed += 5;

      // 4d. V2V happy path: ffmpeg uses shared transposeFor(90), creates ready output,
      // swaps timeline B-roll insert, meters once, and cleans up temp staging file!
      const v2vTasks: Array<() => Promise<void>> = [];
      let capturedFfmpegArgs: string[] = [];
      let capturedSignedUrl = "";
      let capturedTempPath = "";

      const v2vAdapters = {
        fal: {
          isConfigured: () => true,
          editVideo: async (args: {
            videoUrl: string;
            prompt: string;
            imageDataUris?: string[];
            keepAudio?: boolean;
          }) => {
            capturedSignedUrl = args.videoUrl;
            return Buffer.from("fake-v2v-edited-mp4-bytes");
          },
        },
        runway: { isConfigured: () => false },
        renderTokensConfigured: () => true,
        signToken: () => "signed-tok-123",
        hasAudioStream: async () => true,
        ffmpeg: async (args: string[]) => {
          capturedFfmpegArgs = args;
          // Create the temp output file so we can verify cleanup in finally
          capturedTempPath = args[args.length - 1];
          fs.writeFileSync(capturedTempPath, Buffer.from("staged-v2v-input"));
        },
        probe: async () => ({
          durationSeconds: 6.2,
          width: 720,
          height: 1280,
          rotation: 0,
          hasAudio: true,
        }),
        assertAllowed: () => {},
        meter: (tid: number, agentKey: string, model: string, cents: number) => {
          meterCalls.push({ tenantId: tid, agentKey, model, cents });
        },
        schedule: (task: () => Promise<void>) => {
          v2vTasks.push(task);
        },
      };

      const startedV2v = startV2VJob(
        {
          projectId,
          sourceAssetId: mainClipId,
          startSec: 1,
          endSec: 7,
          prompt: "Cinematic warm dusk lighting with subtle steam",
          keepAudio: true,
          provider: "auto",
          publicOrigin: "https://app.example.test/",
          replaceBrollIndex: 0,
        },
        { tenantId, adapters: v2vAdapters },
      );

      assert.equal(startedV2v.provider, "kling_o1");
      assert.equal(startedV2v.genProvider, "fal_kling_o1");
      assert.equal(startedV2v.estimatedCostCents, 110);
      assert.equal(v2vTasks.length, 1);

      await v2vTasks.shift()!();

      const vfIdx = capturedFfmpegArgs.indexOf("-vf");
      assert.ok(vfIdx >= 0, "ffmpeg invoked with -vf");
      assert.ok(
        capturedFfmpegArgs[vfIdx + 1].startsWith("transpose=1,"),
        "V2V ffmpeg filter starts with canonical transposeFor(90) = transpose=1,",
      );
      assert.equal(
        capturedSignedUrl,
        "https://app.example.test/api/social/video/signed-tok-123",
      );
      assert.ok(
        capturedTempPath && !fs.existsSync(capturedTempPath),
        "temp v2v-in-*.mp4 cleaned up after V2V run",
      );

      const v2vRow = runWithTenant(tenantId, () =>
        getAssets(projectId).find((a) => a.id === startedV2v.assetId),
      );
      assert.ok(v2vRow);
      assert.equal(v2vRow!.genStatus, "ready");
      assert.equal(v2vRow!.sourceAssetId, mainClipId);
      assert.ok(v2vRow!.filename.startsWith("aiv2v-") && v2vRow!.filename.endsWith(".mp4"));
      assert.equal(v2vRow!.durationSeconds, 6.2);

      // Timeline auto-swap updated insert 0 to point at the new V2V asset
      const updatedProj = runWithTenant(tenantId, () => getProject(projectId));
      const updatedTl = JSON.parse(updatedProj!.timelineJson!) as {
        brollInserts: Array<{ brollAssetId: number; brollStartSec: number }>;
      };
      assert.equal(updatedTl.brollInserts[0].brollAssetId, startedV2v.assetId);
      assert.equal(updatedTl.brollInserts[0].brollStartSec, 0);

      // Meter charged once for >5s Kling O1 (110c)
      assert.equal(meterCalls.length, 2);
      assert.deepEqual(meterCalls[1], {
        tenantId,
        agentKey: "video",
        model: FAL_V2V_MODEL_ID,
        cents: 110,
      });
      passed += 12;

      // 4e. V2V failure path: marks failed, does NOT charge, and still cleans up temp file
      let failTempPath = "";
      const v2vFailAsset = runWithTenant(tenantId, () =>
        createGeneratingAsset({
          projectId,
          originalName: "AI edit · fail.mp4",
          genPrompt: "Transform fail test",
          genProvider: "runway_aleph",
          sourceAssetId: mainClipId,
        }),
      );
      const v2vFailResult = await executeV2VJob(
        {
          outputAssetId: v2vFailAsset.id,
          projectId,
          sourceAssetId: mainClipId,
          startSec: 0,
          endSec: 4,
          prompt: "Transform fail test",
          keepAudio: false,
          provider: "runway_aleph",
          publicOrigin: "https://app.example.test",
        },
        {
          tenantId,
          adapters: {
            fal: { isConfigured: () => false },
            runway: {
              isConfigured: () => true,
              editVideo: async () => {
                throw new Error("Runway Aleph failed: safety filter");
              },
            },
            renderTokensConfigured: () => true,
            signToken: () => "signed-tok-fail",
            hasAudioStream: async () => false,
            ffmpeg: async (args) => {
              failTempPath = args[args.length - 1];
              fs.writeFileSync(failTempPath, Buffer.from("staged-fail-input"));
            },
            assertAllowed: () => {},
            meter: (tid, agentKey, model, cents) => {
              meterCalls.push({ tenantId: tid, agentKey, model, cents });
            },
          },
        },
      );
      assert.equal(v2vFailResult.ok, false);
      const v2vFailRow = runWithTenant(tenantId, () =>
        getAssets(projectId).find((a) => a.id === v2vFailAsset.id),
      );
      assert.equal(v2vFailRow!.genStatus, "failed");
      assert.ok(v2vFailRow!.genError?.includes("safety filter"));
      assert.equal(meterCalls.length, 2, "failed V2V MUST NOT charge");
      assert.ok(
        failTempPath && !fs.existsSync(failTempPath),
        "temp v2v-in-*.mp4 cleaned up even on failure",
      );
      passed += 5;
    } finally {
      // Clean up test library files, control DB usage rows, and tenant uploads
      runWithTenant(tenantId, () => {
        for (const id of createdLibraryIds) {
          deleteLibraryAsset(id);
        }
      });
      controlSqlite.prepare("DELETE FROM ai_usage WHERE tenant_id = ?").run(tenantId);
      controlSqlite.prepare("DELETE FROM tenant_ai_cap WHERE tenant_id = ?").run(tenantId);
      if (createdTenantId !== null) {
        const tenantUploads = path.dirname(projectDirFor(createdTenantId, 1));
        fs.rmSync(tenantUploads, { recursive: true, force: true });
      }
    }
  });

  console.log(`ai/video/jobs.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

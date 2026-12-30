// Run: npm test -- src/lib/video/libraryReel.test.ts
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
  const { setKey } = requireLocal("../settings") as typeof import("../settings");
  const { AiCapError } = requireLocal(
    "../ai/usage",
  ) as typeof import("../ai/usage");
  const {
    createProject,
    getAssets,
    getProject,
    uploadDir,
  } = requireLocal("./projects") as typeof import("./projects");
  const { parseTimeline } = requireLocal(
    "./timeline",
  ) as typeof import("./timeline");
  const { tenantUploadRoot } = requireLocal(
    "./uploadPaths",
  ) as typeof import("./uploadPaths");
  const { buildAndRenderLibraryReel } = requireLocal(
    "./libraryReel",
  ) as typeof import("./libraryReel");
  const { inspectRenderedReelStoryboard } = requireLocal(
    "./reelQa",
  ) as typeof import("./reelQa");

  type LibraryReelAdapters = import("./libraryReel").LibraryReelAdapters;
  type ResolvedReelMediaItem = import("./libraryReel").ResolvedReelMediaItem;
  type ReelDirectorPlan = import("./libraryReelModel").ReelDirectorPlan;
  type MatchedSceneMedia = import("./libraryReelModel").MatchedSceneMedia;
  type Transcript = import("../ai/transcribe").Transcript;

  let passed = 0;
  function ok(name: string, cond: boolean) {
    assert.ok(cond, name);
    passed++;
  }

  // ── 1. Storyboard QA adapter seam (pure in-process, zero FFmpeg/HTTP) ────
  {
    const sampleScene: MatchedSceneMedia = {
      sceneIndex: 0,
      text: "Recover faster after heavy weeks",
      startSec: 0,
      endSec: 4,
      durationSec: 4,
      media: {
        kind: "video",
        assetId: 101,
        filename: "hbot-clip.mp4",
        label: "HBOT chamber",
        category: "HBOT",
        durationSeconds: 10,
        width: 1080,
        height: 1920,
        aiDescription: "Client stepping into hyperbaric chamber",
      },
      trimStartSec: 0,
      photoMotion: null,
      reason: "exact assetId match",
      focalX: 0.5,
      focalY: 0.45,
    };

    let seenBase64 = "";
    let seenPrompt = "";
    const report = await inspectRenderedReelStoryboard({
      mp4Path: "/tmp/does-not-need-to-exist.mp4",
      durationSec: 12,
      aspectRatio: "9:16",
      topic: "Hyperbaric oxygen recovery",
      isVoiceover: false,
      scenes: [sampleScene],
      catalogText: "#101 HBOT chamber\n#202 Infrared bed",
      meter: { tenantId: 1, agentKey: "video" },
      adapters: {
        extractStoryboard: async () => Buffer.from("fake-jpeg-sheet"),
        inspectVision: async ({ sheetBase64, prompt }) => {
          seenBase64 = sheetBase64;
          seenPrompt = prompt;
          return '<qa>{"approved":false,"patches":[{"sceneIndex":0,"reason":"Head cropped","focalY":0.22}]}</qa>';
        },
      },
    });

    assert.strictEqual(
      seenBase64,
      Buffer.from("fake-jpeg-sheet").toString("base64"),
      "inspectRenderedReelStoryboard forwards storyboard sheet as base64",
    );
    ok(
      "QA prompt embeds rendered scene metadata and catalog",
      seenPrompt.includes("Client stepping into hyperbaric chamber") &&
        seenPrompt.includes("#202 Infrared bed"),
    );
    assert.strictEqual(report.approved, false);
    assert.strictEqual(report.patches.length, 1);
    assert.strictEqual(report.patches[0].sceneIndex, 0);
    assert.strictEqual(report.patches[0].focalY, 0.22);
    passed++;
  }

  const slug = `library-reel-test-${Date.now()}`;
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

        const baseMedia = (): ResolvedReelMediaItem[] => [
          {
            kind: "video",
            assetId: 101,
            filename: "hbot-chamber.mp4",
            label: "HBOT chamber",
            category: "HBOT",
            durationSeconds: 12,
            width: 1080,
            height: 1920,
            rotation: 0,
            filePath: "/fake/hbot-chamber.mp4",
            aiDescription: "Hyperbaric oxygen chamber interior",
            aiTags: ["hbot", "oxygen", "recovery"],
            focalX: 0.5,
            focalY: 0.45,
            aiQuality: 5,
          },
          {
            kind: "video",
            assetId: 202,
            filename: "infrared-bed.mp4",
            label: "Infrared bed",
            category: "Infrared",
            durationSeconds: 10,
            width: 1080,
            height: 1920,
            rotation: 0,
            filePath: "/fake/infrared-bed.mp4",
            aiDescription: "Red light infrared recovery suite",
            aiTags: ["infrared", "red light", "recovery"],
            focalX: 0.5,
            focalY: 0.4,
            aiQuality: 5,
          },
        ];

        const basePlan = (): ReelDirectorPlan => ({
          hookTitle: "Faster Recovery",
          ctaHeadline: "Book Your Session",
          ctaSubline: "Online in 60 seconds",
          caption: "Recover deeper every week at Optimal Health.",
          musicMood: "calm",
          colorGrade: "clean_clinical",
          captionStyle: "brand",
          scenes: [
            {
              text: "Breathe deeper in our chamber",
              visualQuery: "hyperbaric chamber",
              categoryHint: "HBOT",
              durationSec: 4,
              assetId: 101,
              visualMode: "footage",
            },
            {
              text: "Warm red light calms sore joints",
              visualQuery: "infrared bed",
              categoryHint: "Infrared",
              durationSec: 4,
              assetId: 202,
              visualMode: "footage",
            },
            {
              text: "Feel the difference in one visit",
              visualQuery: "hyperbaric chamber",
              categoryHint: "HBOT",
              durationSec: 4,
              assetId: 101,
              visualMode: "footage",
            },
          ],
        });

        function makeBaseAdapters(
          overrides: Partial<LibraryReelAdapters> = {},
        ): LibraryReelAdapters {
          return {
            ensureIndexed: async () => undefined,
            listMedia: async () => baseMedia(),
            planReel: async () => basePlan(),
            renderScene: async ({ outputPath }) => {
              fs.writeFileSync(outputPath, Buffer.from("fake-scene-mp4"));
            },
            assembleMontage: async ({ outputPath }) => {
              fs.writeFileSync(outputPath, Buffer.from("fake-main-montage"));
            },
            probeMedia: async () => ({
              durationSeconds: 12,
              width: 1080,
              height: 1920,
              rotation: 0,
              hasAudio: false,
            }),
            copyBroll: async () => null,
            listMusicTracks: () => [],
            resolveLogoPath: async () => null,
            render: async ({ outputPath }) => {
              fs.writeFileSync(outputPath, Buffer.from("fake-final-output"));
            },
            ...overrides,
          };
        }

        // ── 2. Approved Storyboard QA: Export stays locked during QA, publishes once ──
        {
          const project = createProject({
            name: "Approved Library Reel",
            aspectRatio: "9:16",
            targetSeconds: 15,
            toneNotes: null,
            autoPickLibraryBroll: false,
          });

          let statusDuringQa: string | null = null;
          let stageDuringQa: string | null = null;
          let outputDuringQa: string | null = "unset";
          let renderCalls = 0;

          const result = await buildAndRenderLibraryReel(
            project.id,
            tenantId,
            {
              topic: "Hyperbaric oxygen and red light recovery",
              style: "text_music",
              aspectRatio: "9:16",
              targetSeconds: 15,
            },
            {
              adapters: makeBaseAdapters({
                render: async ({ outputPath }) => {
                  renderCalls++;
                  fs.writeFileSync(outputPath, Buffer.from(`render-${renderCalls}`));
                },
                inspectStoryboard: async () => {
                  const snap = getProject(project.id);
                  statusDuringQa = snap?.status ?? null;
                  stageDuringQa = snap?.generationStage ?? null;
                  outputDuringQa = snap?.outputFilename ?? null;
                  return { approved: true, patches: [] };
                },
              }),
            },
          );

          assert.ok(result, "approved pipeline returns BuildLibraryReelResult");
          assert.strictEqual(result.qaPatched, false);
          assert.strictEqual(renderCalls, 1, "approved QA renders once");
          assert.strictEqual(
            statusDuringQa,
            "rendering",
            "project stays in rendering (Export locked) while Storyboard QA runs",
          );
          assert.strictEqual(stageDuringQa, "Checking visual quality");
          assert.strictEqual(
            outputDuringQa,
            null,
            "outputFilename stays null until Storyboard QA approves",
          );

          const finalProject = getProject(project.id);
          assert.strictEqual(finalProject?.status, "rendered");
          assert.strictEqual(finalProject?.generationStage, null);
          assert.strictEqual(finalProject?.outputFilename, result.outputFilename);
          const outFile = path.join(uploadDir(project.id), result.outputFilename);
          ok("published output MP4 exists on disk", fs.existsSync(outFile));
          const mainAssets = getAssets(project.id).filter((a) => a.kind === "main");
          assert.strictEqual(mainAssets.length, 1, "exactly one main asset row");
          passed++;
        }

        // ── 3. Patched Storyboard QA: single publish, duration/transcript sync, disk cleanup ──
        {
          const project = createProject({
            name: "Patched Library Reel",
            aspectRatio: "9:16",
            targetSeconds: 15,
            toneNotes: null,
            autoPickLibraryBroll: false,
          });

          const observedStatuses: string[] = [];
          const renderedDraftPaths: string[] = [];
          const assembledMainPaths: string[] = [];
          const sceneRenderCalls: Array<{
            sceneIndex: number;
            assetId: number;
            focalX: number | null | undefined;
            text: string;
          }> = [];
          let probeCalls = 0;

          const result = await buildAndRenderLibraryReel(
            project.id,
            tenantId,
            {
              topic: "Hyperbaric oxygen and red light recovery",
              style: "text_music",
              aspectRatio: "9:16",
              targetSeconds: 15,
            },
            {
              adapters: makeBaseAdapters({
                renderScene: async ({ scene, outputPath }) => {
                  sceneRenderCalls.push({
                    sceneIndex: scene.sceneIndex,
                    assetId: scene.media.assetId,
                    focalX: scene.focalX,
                    text: scene.text,
                  });
                  fs.writeFileSync(outputPath, Buffer.from(`scene-${scene.sceneIndex}`));
                },
                assembleMontage: async ({ outputPath }) => {
                  assembledMainPaths.push(outputPath);
                  fs.writeFileSync(outputPath, Buffer.from("montage"));
                },
                probeMedia: async () => {
                  probeCalls++;
                  return {
                    durationSeconds: probeCalls === 1 ? 12.0 : 14.5,
                    width: 1080,
                    height: 1920,
                    rotation: 0,
                    hasAudio: false,
                  };
                },
                render: async ({ outputPath }) => {
                  observedStatuses.push(getProject(project.id)?.status ?? "missing");
                  renderedDraftPaths.push(outputPath);
                  fs.writeFileSync(outputPath, Buffer.from(`draft-${renderedDraftPaths.length}`));
                },
                inspectStoryboard: async () => {
                  observedStatuses.push(getProject(project.id)?.status ?? "missing");
                  return {
                    approved: false,
                    patches: [
                      {
                        sceneIndex: 0,
                        reason: "Recycled ad frame",
                        assetId: 202,
                        focalX: 0.35,
                        text: "Fresh recovery beat",
                      },
                    ],
                  };
                },
              }),
            },
          );

          assert.ok(result, "patched pipeline returns BuildLibraryReelResult");
          assert.strictEqual(result.qaPatched, true);
          assert.deepStrictEqual(
            observedStatuses,
            ["rendering", "rendering", "rendering"],
            "status never flips to rendered before final post-QA publish",
          );
          assert.strictEqual(renderedDraftPaths.length, 2, "draft render + post-QA final render");
          assert.strictEqual(assembledMainPaths.length, 2, "initial montage + patched QA montage");

          const patchedCall = sceneRenderCalls[sceneRenderCalls.length - 1];
          assert.strictEqual(patchedCall.sceneIndex, 0);
          assert.strictEqual(patchedCall.assetId, 202);
          assert.strictEqual(patchedCall.focalX, 0.35);
          assert.strictEqual(patchedCall.text, "Fresh recovery beat");

          const finalProject = getProject(project.id);
          assert.strictEqual(finalProject?.status, "rendered");
          assert.strictEqual(finalProject?.generationStage, null);
          assert.strictEqual(finalProject?.targetSeconds, 15, "Math.round(14.5) === 15");
          assert.strictEqual(
            finalProject?.outputFilename,
            path.basename(renderedDraftPaths[1]),
          );

          const savedTranscript = JSON.parse(finalProject!.transcriptJson!) as Transcript;
          assert.strictEqual(savedTranscript.durationSeconds, 14.5);
          ok(
            "patched text_music beat synced into transcriptJson",
            savedTranscript.text.includes("Fresh recovery beat"),
          );

          const savedTimeline = parseTimeline(finalProject!.timelineJson);
          assert.ok(savedTimeline);
          assert.strictEqual(
            savedTimeline.mainSegments[0].sourceEnd,
            14.5,
            "post-QA re-probed duration synced into timelineJson",
          );

          const mainAssets = getAssets(project.id).filter((a) => a.kind === "main");
          assert.strictEqual(mainAssets.length, 1, "replaceMainAsset keeps strictly one main row");
          ok(
            "main asset updated to -qa.mp4 montage",
            mainAssets[0].filename.endsWith("-qa.mp4"),
          );
          assert.strictEqual(mainAssets[0].durationSeconds, 14.5);

          ok(
            "superseded pre-QA main montage was unlinked from disk",
            !fs.existsSync(assembledMainPaths[0]),
          );
          ok(
            "patched post-QA main montage exists on disk",
            fs.existsSync(assembledMainPaths[1]),
          );
          ok(
            "superseded pre-QA draft output MP4 was unlinked from disk",
            !fs.existsSync(renderedDraftPaths[0]),
          );
          ok(
            "final published post-QA output MP4 exists on disk",
            fs.existsSync(renderedDraftPaths[1]),
          );
          passed++;
        }

        // ── 4. Fail-soft QA on AiCapError: publishes verified draft cleanly ────
        {
          const project = createProject({
            name: "AI Cap QA Fallback Reel",
            aspectRatio: "9:16",
            targetSeconds: 15,
            toneNotes: null,
            autoPickLibraryBroll: false,
          });

          let firstDraftFile = "";
          const result = await buildAndRenderLibraryReel(
            project.id,
            tenantId,
            {
              topic: "Red light recovery",
              style: "text_music",
              aspectRatio: "9:16",
              targetSeconds: 15,
            },
            {
              adapters: makeBaseAdapters({
                render: async ({ outputPath }) => {
                  firstDraftFile = path.basename(outputPath);
                  fs.writeFileSync(outputPath, Buffer.from("draft-fallback"));
                },
                inspectStoryboard: async () => {
                  throw new AiCapError("Monthly AI allowance reached");
                },
              }),
            },
          );

          assert.ok(result, "fail-soft QA still returns published result");
          assert.strictEqual(result.qaPatched, false);
          assert.strictEqual(result.outputFilename, firstDraftFile);

          const finalProject = getProject(project.id);
          assert.strictEqual(finalProject?.status, "rendered");
          assert.strictEqual(finalProject?.error, null);
          assert.strictEqual(finalProject?.generationStage, null);
          assert.strictEqual(finalProject?.outputFilename, firstDraftFile);
          ok(
            "fallback draft MP4 remains on disk after AiCapError in QA",
            fs.existsSync(path.join(uploadDir(project.id), firstDraftFile)),
          );
          passed++;
        }
      });
    });

    console.log(`libraryReel.test.ts: ${passed} assertions passed`);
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

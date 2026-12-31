// Run: npm test -- src/lib/image/rawMediaHygiene.test.ts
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
  const {
    filterEligibleRawMedia,
    isEligibleRawMedia,
    isGeneratedExportFilename,
  } = requireLocal("./rawMediaHygiene") as typeof import("./rawMediaHygiene");
  const {
    eligibleLibraryPhotos,
    formatLibraryCatalogForBrief,
    pickBestLibraryPhoto,
    selectAssetsToIndex,
  } = requireLocal("./photoIndex.parse") as typeof import("./photoIndex.parse");
  const {
    addLibraryAsset,
    ensureLibraryFolder,
    libraryDir,
    photoChoiceFor,
    photoChoices,
  } = requireLocal("./library") as typeof import("./library");
  const {
    filterEligibleReelMedia,
    isEligibleReelBroll,
  } = requireLocal("../video/reelStyles") as typeof import("../video/reelStyles");
  const { listLibraryVideoClips } = requireLocal(
    "../video/brollLibrary",
  ) as typeof import("../video/brollLibrary");
  const { withScratchTenant } = requireLocal(
    "../adonisMap/testSupport",
  ) as typeof import("../adonisMap/testSupport");
  const { runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("../db/tenant");

  type PhotoCatalogAsset = import("./photoIndex.parse").PhotoCatalogAsset;

  let passed = 0;
  function ok(name: string, cond: unknown) {
    assert.ok(cond, name);
    passed++;
  }

  // ── 1. Pure hygiene parity across Reels, Carousels, and rawMediaHygiene ──
  {
    ok("detects generated export prefixes", isGeneratedExportFilename("reel-179805-x.mp4"));
    ok("detects post-* export prefix", isGeneratedExportFilename("post-179805-slide1.png"));
    ok("detects sandbox-* export prefix", isGeneratedExportFilename("sandbox-99.mp4"));
    ok("allows raw upload img-* filename", !isGeneratedExportFilename("img-179805-bed.jpg"));
    ok("allows raw upload vid-* filename", !isGeneratedExportFilename("vid-179805-hbot.mp4"));

    const folders = new Map<number, string>([
      [1, "Clinic Rooms"],
      [2, "Finished Ads"],
      [3, "Seasonal"],
    ]);

    const assets: PhotoCatalogAsset[] = [
      {
        id: 10,
        filename: "img-clean-bed.jpg",
        originalName: "red-light-bed.jpg",
        kind: "image",
        label: "Infrared bed",
        folderId: 1,
        width: 1600,
        height: 1066,
        aiDescription: "Warm glowing red light therapy bed in clean clinic room",
        aiTags: '["infrared","red-light","bed"]',
        focalX: 0.5,
        focalY: 0.5,
        aiQuality: 5,
        excludeFromAi: false,
      },
      {
        id: 11,
        filename: "post-17980001-offer.png",
        originalName: "offer-slide.png",
        kind: "image",
        label: "Spring Offer Slide",
        folderId: 1,
        width: 1080,
        height: 1350,
        aiDescription: "Clean clinic photo",
        aiTags: '["clinic"]',
        focalX: 0.5,
        focalY: 0.5,
        aiQuality: 4,
        excludeFromAi: false,
      },
      {
        id: 12,
        filename: "img-17980002-recycled.jpg",
        originalName: "ad-graphic.jpg",
        kind: "image",
        label: "Old Promo",
        folderId: 2,
        width: 1080,
        height: 1080,
        aiDescription: "Studio image inside Finished Ads folder",
        aiTags: '["studio"]',
        focalX: 0.5,
        focalY: 0.5,
        aiQuality: 4,
        excludeFromAi: false,
      },
      {
        id: 13,
        filename: "img-17980003-christmas.jpg",
        originalName: "christmas-lounge.jpg",
        kind: "image",
        label: "Christmas tree in reception",
        folderId: 3,
        width: 1600,
        height: 1066,
        aiDescription: "Clinic lounge decorated with Christmas tree and lights",
        aiTags: '["christmas","lounge"]',
        focalX: 0.5,
        focalY: 0.5,
        aiQuality: 5,
        excludeFromAi: false,
      },
      {
        id: 14,
        filename: "img-17980004-baked.png",
        originalName: "thank-you-hours.png",
        kind: "image",
        label: "Thank you post",
        folderId: 1,
        width: 1080,
        height: 1350,
        aiDescription: "Graphic card with baked-in text and opening hours",
        aiTags: '["baked-text","graphic-post"]',
        focalX: 0.5,
        focalY: 0.5,
        aiQuality: 4,
        excludeFromAi: false,
      },
    ];

    // Everyday topic: ONLY clean raw photo #10 survives for Carousels!
    const everyday = eligibleLibraryPhotos(assets, {
      folderPaths: folders,
      topic: "How red light therapy supports sleep and joint comfort",
    });
    assert.deepEqual(
      everyday.map((a) => a.id),
      [10],
      "Carousels block post-* exports, Finished Ads folder, baked-text graphics, and off-season Christmas shots",
    );
    const everydayCatalog = formatLibraryCatalogForBrief(assets, folders, 45, {
      topic: "How red light therapy supports sleep and joint comfort",
    });
    ok("Carousel catalog includes clean photo #10", everydayCatalog.includes("#10"));
    ok("Carousel catalog excludes export #11", !everydayCatalog.includes("#11"));
    ok("Carousel catalog excludes Finished Ads #12", !everydayCatalog.includes("#12"));
    ok("Carousel catalog excludes off-season Christmas #13", !everydayCatalog.includes("#13"));
    ok("Carousel catalog excludes baked-text #14", !everydayCatalog.includes("#14"));

    // Christmas topic unlocks raw Christmas photo #13 while STILL blocking exports/ads/baked-text!
    const festive = eligibleLibraryPhotos(assets, {
      folderPaths: folders,
      topic: "Happy Christmas from Optimal Health",
    });
    assert.deepEqual(
      festive.map((a) => a.id).sort((a, b) => a - b),
      [10, 13],
      "Festive topic unlocks raw Christmas photo #13 while still excluding exports, ads folder, and baked text",
    );

    const pickedFestive = pickBestLibraryPhoto(
      "christmas tree clinic lounge",
      assets,
      new Set(),
      folders,
      "landscape",
      { topic: "Christmas opening times" },
    );
    assert.equal(pickedFestive?.id, 13);

    // Reel delegate matches rawMediaHygiene identically
    assert.equal(
      isEligibleReelBroll(
        {
          filename: "post-99-slide.png",
          label: "Slide",
          category: "Clinic",
          aiDescription: "Clean photo",
          aiTags: [],
          aiQuality: 5,
        },
        { topic: "Recovery week" },
      ),
      isEligibleRawMedia(
        {
          filename: "post-99-slide.png",
          label: "Slide",
          category: "Clinic",
          aiDescription: "Clean photo",
          aiTags: [],
          aiQuality: 5,
        },
        { topic: "Recovery week" },
      ),
    );
    assert.equal(
      filterEligibleReelMedia(
        [
          { filename: "ad-1.mp4", label: "Ad", category: null, aiDescription: null, aiTags: [], aiQuality: 4 },
          { filename: "vid-1.mp4", label: "Raw", category: "HBOT", aiDescription: "Clean clip", aiTags: ["hbot"], aiQuality: 5 },
        ],
        { topic: "HBOT session" },
      ).length,
      1,
    );
    assert.equal(
      filterEligibleRawMedia(
        [
          { filename: "img-1.jpg", excludeFromAi: true, aiQuality: 5 },
          { filename: "img-2.jpg", excludeFromAi: false, aiQuality: 1 },
        ],
        { topic: "Anything", fallbackToNonExcluded: true },
      ).length,
      0,
      "hard exclusions (excludeFromAi and quality 1) are never bypassed by fallback",
    );
    passed++;
  }

  // ── 2. Vision indexer selection skips generated export filenames ─────────
  {
    const toIndex = selectAssetsToIndex(
      [
        { id: 1, filename: "reel-17980-final.mp4", kind: "video", excludeFromAi: false, aiIndexedAt: null },
        { id: 2, filename: "post-17980-s1.png", kind: "image", excludeFromAi: false, aiIndexedAt: null },
        { id: 3, filename: "sandbox-17980.mp4", kind: "video", excludeFromAi: false, aiIndexedAt: null },
        { id: 4, filename: "vid-17980-raw.mp4", kind: "video", excludeFromAi: false, aiIndexedAt: null },
        { id: 5, filename: "img-17980-raw.jpg", kind: "image", excludeFromAi: false, aiIndexedAt: null },
        { id: 6, filename: "img-17980-excl.jpg", kind: "image", excludeFromAi: true, aiIndexedAt: null },
        { id: 7, filename: "img-17980-done.jpg", kind: "image", excludeFromAi: false, aiIndexedAt: new Date() },
      ],
      { limit: 12, includeVideos: true },
    );
    assert.deepEqual(
      toIndex.map((a) => a.id),
      [4, 5],
      "selectAssetsToIndex skips reel-*, post-*, sandbox-*, excluded, and already-indexed assets",
    );
    passed++;
  }

  // ── 3. DB-backed photoChoices() hygiene + exact photoChoiceFor(id) + cached video rotation ──
  const slug = `raw-media-hygiene-test-${Date.now()}`;
  const createdFiles: string[] = [];

  try {
    await withScratchTenant(slug, async (tenantId) => {
      await runWithTenant(tenantId, async () => {
        const adsFolder = ensureLibraryFolder("Finished Ads");
        const clinicFolder = ensureLibraryFolder("HBOT");

        const cleanPhoto = addLibraryAsset({
          filename: `img-clean-${Date.now()}.jpg`,
          originalName: "chamber-raw.jpg",
          mimeType: "image/jpeg",
          kind: "image",
          sizeBytes: 100,
          width: 1600,
          height: 1066,
          label: "HBOT chamber",
          folderId: clinicFolder.id,
        });
        const recycledAdPhoto = addLibraryAsset({
          filename: `post-export-${Date.now()}.png`,
          originalName: "exported-ad.png",
          mimeType: "image/png",
          kind: "image",
          sizeBytes: 100,
          width: 1080,
          height: 1350,
          label: "Exported ad graphic",
          folderId: adsFolder.id,
        });

        const choices = photoChoices({ topic: "Hyperbaric oxygen recovery" });
        assert.deepEqual(
          choices.map((c) => c.id),
          [cleanPhoto.id],
          "photoChoices() filters out exported ads & Finished Ads folder for AI creative pickers",
        );

        // Explicit operator-pinned asset ID still resolves via photoChoiceFor(id)
        const explicit = photoChoiceFor(recycledAdPhoto.id);
        assert.equal(
          explicit?.id,
          recycledAdPhoto.id,
          "photoChoiceFor(explicitAssetId) still resolves manually pinned assets",
        );
        passed++;

        // Cached video rotation in brollLibrary: probed once, zero redundant probes on second read!
        const videoFile = `vid-rotated-${Date.now()}.mp4`;
        const videoPath = path.join(libraryDir(), videoFile);
        fs.writeFileSync(videoPath, Buffer.from("fake-rotated-video"));
        createdFiles.push(videoPath);

        const vidRow = addLibraryAsset({
          filename: videoFile,
          originalName: "Sideways Phone Clip.mp4",
          mimeType: "video/mp4",
          kind: "video",
          sizeBytes: 18,
          width: 1920,
          height: 1080,
          label: "Sideways Phone Clip",
          folderId: clinicFolder.id,
        });

        let probeCalls = 0;
        const fakeProbe = async () => {
          probeCalls++;
          return {
            durationSeconds: 8.4,
            width: 1920,
            height: 1080,
            rotation: 90,
            hasAudio: true,
          };
        };

        const firstPass = await listLibraryVideoClips({
          sort: "newest",
          probeMedia: fakeProbe,
        });
        const clip1 = firstPass.find((c) => c.id === vidRow.id);
        assert.ok(clip1, "video clip listed on first pass");
        assert.equal(probeCalls, 1, "probed exactly once on cache miss");
        assert.equal(clip1.rotation, 90, "caches display rotation tag (90)");
        assert.equal(clip1.width, 1080, "swaps width/height for 90-degree sideways clip");
        assert.equal(clip1.height, 1920);
        assert.equal(clip1.durationSeconds, 8.4);

        const secondPass = await listLibraryVideoClips({
          sort: "newest",
          probeMedia: fakeProbe,
        });
        const clip2 = secondPass.find((c) => c.id === vidRow.id);
        assert.equal(
          probeCalls,
          1,
          "second read serves cached duration, dimensions, AND rotation with zero extra ffprobe calls",
        );
        assert.equal(clip2?.rotation, 90);
        passed++;
      });
    });

    console.log(`rawMediaHygiene.test.ts: ${passed} assertions passed`);
  } finally {
    for (const f of createdFiles) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        // ignore
      }
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

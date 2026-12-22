// Run: npm test -- src/lib/video/render.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { probe } from "./ffmpeg";
import { renderProject, runFfmpeg } from "./render";
import { resolveVideoBrandStyle } from "./brandStyle";
import { OPTIMAL_HEALTH_DESIGN_SYSTEM } from "@/lib/design/presets";
import type { Transcript } from "@/lib/ai/transcribe";

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

async function generateSyntheticClip(
  outPath: string,
  workDir: string,
  opts: {
    durationSec: number;
    width: number;
    height: number;
    color: string;
    withAudio: boolean;
    freqHz?: number;
  },
) {
  const args = [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${opts.color}:s=${opts.width}x${opts.height}:d=${opts.durationSec}:r=30`,
  ];
  if (opts.withAudio) {
    args.push(
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${opts.freqHz ?? 440}:sample_rate=44100:duration=${opts.durationSec}`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-shortest",
      outPath,
    );
  } else {
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      outPath,
    );
  }
  await runFfmpeg(args, workDir);
}

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "video-render-test-"));
  try {
    // Generate tiny synthetic 2s clips (landscape main + B-roll + music bed + silent clip)
    const mainPath = path.join(workDir, "main.mp4");
    const brollPath = path.join(workDir, "broll.mp4");
    const musicPath = path.join(workDir, "music.m4a");
    const silentPath = path.join(workDir, "silent.mp4");

    await generateSyntheticClip(mainPath, workDir, {
      durationSec: 2.2,
      width: 640,
      height: 360,
      color: "0x1c2833",
      withAudio: true,
      freqHz: 440,
    });
    await generateSyntheticClip(brollPath, workDir, {
      durationSec: 2.0,
      width: 360,
      height: 640,
      color: "0x7d3c98",
      withAudio: false,
    });
    await generateSyntheticClip(silentPath, workDir, {
      durationSec: 1.5,
      width: 360,
      height: 640,
      color: "0x2e4053",
      withAudio: false,
    });
    await runFfmpeg(
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=220:sample_rate=44100:duration=3",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        musicPath,
      ],
      workDir,
    );

    const transcript: Transcript = {
      language: "en",
      durationSeconds: 2.2,
      text: "Here is your recovery plan today.",
      words: [
        { word: "Here", start: 0.1, end: 0.35 },
        { word: "is", start: 0.35, end: 0.55 },
        { word: "your", start: 0.55, end: 0.8 },
        { word: "recovery", start: 0.85, end: 1.35 },
        { word: "plan", start: 1.35, end: 1.65 },
        { word: "today.", start: 1.65, end: 2.0 },
      ],
      segments: [
        { id: 0, start: 0.1, end: 2.0, text: "Here is your recovery plan today." },
      ],
    };

    // ── Test 1: Full Phase 1 broadcast pipeline (every feature enabled) ──
    const outFull = path.join(workDir, "out-full.mp4");
    await renderProject({
      mainPath,
      mainRotation: 0,
      brollAssets: [{ assetId: 10, filePath: brollPath, rotation: 0 }],
      plan: {
        brollInserts: [
          { startSec: 0.6, endSec: 1.4, brollAssetId: 10, reason: "test cutaway", brollStartSec: 0.2 },
        ],
      },
      mainSegments: [
        { sourceStart: 0.0, sourceEnd: 1.0 },
        { sourceStart: 1.0, sourceEnd: 2.0 },
      ],
      transcript,
      aspectRatio: "9:16",
      outputPath: outFull,
      workDir,
      captionFont: "Inter",
      musicPath,
      musicVolume: 0.25,
      brandAccentHex: "#5B95FF",
      brandHeadingFont: "space-grotesk",
      businessName: "Optimal Health",
      editConfig: {
        colorGrade: "warm_luxury",
        captionStyle: "pill_box",
        captionAccentHex: null,
        voiceEnhance: true,
        musicAutoDuck: true,
        punchInZoom: true,
        brollTransition: "dissolve",
        hookTitle: "TEST HOOK BANNER",
        hookDurationSec: 1.2,
        lowerThird: {
          title: "Dr. Jane Smith",
          subtitle: "Lead Physiotherapist",
          startSec: 0.5,
          durationSec: 1.2,
        },
        endCard: {
          enabled: true,
          headline: "Book Your Recovery Session",
          cta: "Book Now",
          contact: "optimalhealth.ie",
          durationSec: 2.0,
        },
        cropOffsetX: 0.35,
      },
    });

    ok("full render output exists", fs.existsSync(outFull));
    ok("full render output is non-empty", fs.statSync(outFull).size > 10_000);
    const fullMeta = await probe(outFull);
    assert.strictEqual(fullMeta.width, 1080, "full render width is 1080");
    assert.strictEqual(fullMeta.height, 1920, "full render height is 1920");
    assert.strictEqual(fullMeta.hasAudio, true, "full render has audio stream");
    ok(
      `full render duration (${fullMeta.durationSeconds.toFixed(2)}s) matches 2s body + 2s end card`,
      fullMeta.durationSeconds >= 3.5 && fullMeta.durationSeconds <= 4.6,
    );
    passed += 3;

    // ── Test 2: Silent main clip + captions off + no editConfig fallback ─
    const outSilent = path.join(workDir, "out-silent.mp4");
    await renderProject({
      mainPath: silentPath,
      brollAssets: [],
      plan: { brollInserts: [] },
      transcript: {
        language: "en",
        durationSeconds: 1.5,
        text: "",
        words: [],
        segments: [],
      },
      aspectRatio: "1:1",
      outputPath: outSilent,
      workDir,
      editConfig: {
        colorGrade: "clean_clinical",
        captionStyle: "none",
        captionAccentHex: null,
        voiceEnhance: true,
        musicAutoDuck: true,
        punchInZoom: false,
        brollTransition: "cut",
        hookTitle: null,
        hookDurationSec: 3,
        lowerThird: null,
        endCard: null,
        cropOffsetX: 0,
      },
    });

    ok("silent clip render output exists", fs.existsSync(outSilent));
    const silentMeta = await probe(outSilent);
    assert.strictEqual(silentMeta.width, 1080, "1:1 render width is 1080");
    assert.strictEqual(silentMeta.height, 1080, "1:1 render height is 1080");
    assert.strictEqual(silentMeta.hasAudio, true, "silent main clip receives clean anullsrc audio");
    ok(
      `silent clip duration (${silentMeta.durationSeconds.toFixed(2)}s) matches 1.5s`,
      silentMeta.durationSeconds >= 1.2 && silentMeta.durationSeconds <= 2.0,
    );
    passed += 3;

    // ── Test 3: Brand (Auto) caption style + bottom readability scrim + Sage Field brandStyle ─
    const sageBrand = resolveVideoBrandStyle({
      designSystem: OPTIMAL_HEALTH_DESIGN_SYSTEM,
      theme: { accent: "#B84B27" },
      venueType: "clinic",
    });
    const outBrand = path.join(workDir, "out-brand.mp4");
    await renderProject({
      mainPath,
      brollAssets: [],
      plan: { brollInserts: [] },
      transcript,
      aspectRatio: "9:16",
      outputPath: outBrand,
      workDir,
      captionFont: "Inter",
      brandStyle: sageBrand,
      businessName: "Optimal Health",
      editConfig: {
        colorGrade: "clean_clinical",
        captionStyle: "brand",
        captionAccentHex: null,
        voiceEnhance: false,
        musicAutoDuck: false,
        punchInZoom: false,
        brollTransition: "dissolve",
        hookTitle: "Your first visit explained",
        hookDurationSec: 1.2,
        lowerThird: null,
        endCard: null,
        cropOffsetX: 0,
      },
    });
    ok("brand-auto render output exists", fs.existsSync(outBrand));
    const brandMeta = await probe(outBrand);
    assert.strictEqual(brandMeta.width, 1080, "brand render width is 1080");
    assert.strictEqual(brandMeta.height, 1920, "brand render height is 1920");
    ok(
      `brand render duration (${brandMeta.durationSeconds.toFixed(2)}s) matches 2.2s without scrim truncation`,
      brandMeta.durationSeconds >= 1.8 && brandMeta.durationSeconds <= 2.7,
    );
    const assText = fs.readFileSync(path.join(workDir, "captions.ass"), "utf8");
    ok("brand light-editorial ASS uses BrandEditorial style", assText.includes("Style: BrandEditorial,"));
    ok("brand light-editorial ASS stays sentence case", assText.includes("recovery"));
    passed += 4;

    console.log(`render.test.ts: all ${passed} assertions passed`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

import { meteredCreate, type MeterContext } from "@/lib/ai/metered";
import { MODELS } from "@/lib/ai/modelRegistry";
import { runFfmpeg } from "@/lib/video/ffmpeg";
import type { MatchedSceneMedia } from "@/lib/video/libraryReelModel";
import { extractReelQaReport, type ReelQaReport } from "@/lib/video/reelQa.parse";

const STORYBOARD_QA_PROMPT = `You are a senior video editor doing a final visual QA check on a 6-frame storyboard contact sheet extracted from a rendered social media Reel (frames arranged left-to-right, top-to-bottom covering the start, middle scenes, and end card).

Inspect the rendered frames AND the scene list below for genuine visual defects:
1. Awkward crop cutting off a person's face/head or showing an empty wall/corner -> return "focalX" (0.05..0.95) and/or "focalY" (0.05..0.95) for that sceneIndex.
2. Blurry, overly dark, accidental, or topic-mismatched video clip/photo -> return a replacement "assetId" from the verified library catalog below.
3. Recycled finished ad, previous exported reel, off-season Christmas/holiday clip (when the topic is NOT seasonal), or a static graphic/thank-you post that already has text/captions baked onto the image/video colliding with our overlays -> ALWAYS replace it with a clean raw camera clip/photo "assetId" from the catalog below.
4. Awkward, clipped, or stiff on-screen beat text (ONLY in music+text mode; do not change spoken voiceover script) -> return a cleaner shorter "text" with ZERO em/en dashes.

Return ONLY valid JSON inside <qa>...</qa>:
{"approved": true, "patches": []}
OR if a scene genuinely needs a fix:
{"approved": false, "patches": [{"sceneIndex": 1, "reason": "Short reason", "focalX": 0.4, "assetId": 42}]}

Be surgical: ONLY patch scenes with real visual defects. Approve cleanly when the reel looks sharp and cohesive.`;

/**
 * Extract 6 evenly spaced frames from a finished MP4 and stitch them into a
 * single 3x2 JPEG storyboard contact sheet (~110KB) for one cheap multimodal check.
 */
export async function extractReelStoryboardSheet(opts: {
  mp4Path: string;
  durationSec: number;
  aspectRatio: "9:16" | "1:1";
}): Promise<Buffer | null> {
  const { mp4Path, durationSec, aspectRatio } = opts;
  if (!fs.existsSync(mp4Path)) return null;

  const total = Math.max(1.5, durationSec);
  const fracs = [0.08, 0.24, 0.42, 0.58, 0.74, 0.92];
  const tag = crypto.randomBytes(4).toString("hex");
  const tmpFiles: string[] = [];
  const tileW = 320;
  const tileH = aspectRatio === "9:16" ? 568 : 320;

  try {
    const buffers: Buffer[] = [];
    for (let i = 0; i < fracs.length; i++) {
      const ts = Number(Math.max(0.1, Math.min(total - 0.15, total * fracs[i])).toFixed(2));
      const framePath = path.join(os.tmpdir(), `adonis-sb-${tag}-${i}.jpg`);
      tmpFiles.push(framePath);
      try {
        await runFfmpeg(
          [
            "-y",
            "-ss",
            String(ts),
            "-i",
            mp4Path,
            "-frames:v",
            "1",
            "-vf",
            `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2`,
            "-q:v",
            "5",
            framePath,
          ],
          { logPrefix: `[reel-qa:f${i}]` },
        );
        if (fs.existsSync(framePath)) {
          buffers.push(await sharp(framePath).resize(tileW, tileH, { fit: "fill" }).toBuffer());
        }
      } catch {
        // skip single frame extraction glitch
      }
    }

    if (buffers.length === 0) return null;

    const cols = 3;
    const rows = Math.ceil(buffers.length / cols);
    const gap = 10;
    const sheetW = cols * tileW + (cols + 1) * gap;
    const sheetH = rows * tileH + (rows + 1) * gap;

    return await sharp({
      create: {
        width: sheetW,
        height: sheetH,
        channels: 3,
        background: { r: 18, g: 18, b: 18 },
      },
    })
      .composite(
        buffers.map((buf, idx) => ({
          input: buf,
          left: gap + (idx % cols) * (tileW + gap),
          top: gap + Math.floor(idx / cols) * (tileH + gap),
        })),
      )
      .jpeg({ quality: 80 })
      .toBuffer();
  } finally {
    for (const f of tmpFiles) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        // ignore
      }
    }
  }
}

/** Injectable adapters so Storyboard QA runs in-process without FFmpeg or Anthropic HTTP. */
export interface ReelQaAdapters {
  extractStoryboard?: typeof extractReelStoryboardSheet;
  inspectVision?: (opts: {
    sheetBase64: string;
    prompt: string;
    meter: MeterContext;
  }) => Promise<string>;
}

async function defaultInspectVision(opts: {
  sheetBase64: string;
  prompt: string;
  meter: MeterContext;
}): Promise<string> {
  const msg = await meteredCreate(opts.meter, () => ({
    model: MODELS.sonnet,
    max_tokens: 1400,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/jpeg",
              data: opts.sheetBase64,
            },
          },
          { type: "text", text: opts.prompt },
        ],
      },
    ],
  }));

  return msg.content
    .filter((b) => b.type === "text")
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n");
}

/**
 * Run a single Claude Sonnet Vision check on the rendered reel's 6-frame
 * storyboard contact sheet and return targeted scene patches (if any).
 */
export async function inspectRenderedReelStoryboard(opts: {
  mp4Path: string;
  durationSec: number;
  aspectRatio: "9:16" | "1:1";
  topic: string;
  isVoiceover: boolean;
  scenes: readonly MatchedSceneMedia[];
  catalogText: string;
  meter: MeterContext;
  adapters?: ReelQaAdapters;
}): Promise<ReelQaReport> {
  const extract = opts.adapters?.extractStoryboard ?? extractReelStoryboardSheet;
  const sheet = await extract({
    mp4Path: opts.mp4Path,
    durationSec: opts.durationSec,
    aspectRatio: opts.aspectRatio,
  });
  if (!sheet) return { approved: true, patches: [] };

  const sceneSummary = opts.scenes.map((s) => ({
    sceneIndex: s.sceneIndex,
    startSec: s.startSec,
    endSec: s.endSec,
    visualMode: s.visualMode ?? "footage",
    assetId: s.media.assetId,
    mediaKind: s.media.kind,
    mediaDescription: s.media.aiDescription ?? s.media.label,
    focalX: s.focalX ?? 0.5,
    focalY: s.focalY ?? 0.45,
    text: s.text,
  }));

  const prompt = [
    STORYBOARD_QA_PROMPT,
    "",
    `Topic: ${opts.topic}`,
    `Audio mode: ${opts.isVoiceover ? "voiceover (do NOT alter scene text; only patch assetId or focalX/focalY)" : "music + on-screen text"}`,
    "",
    "Rendered scenes (0-indexed):",
    JSON.stringify(sceneSummary, null, 2),
    opts.catalogText ? `\nAvailable media library for replacements:\n${opts.catalogText}` : "",
  ].join("\n");

  const inspect = opts.adapters?.inspectVision ?? defaultInspectVision;
  const text = await inspect({
    sheetBase64: sheet.toString("base64"),
    prompt,
    meter: opts.meter,
  });

  return extractReelQaReport(text, opts.scenes.length);
}

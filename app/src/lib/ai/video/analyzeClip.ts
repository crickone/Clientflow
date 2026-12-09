import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { AiCapError } from "@/lib/ai/usage";
import { db, schema } from "@/lib/db";
import { extractFrame } from "@/lib/video/ffmpeg";
import { parseVisionSummary, type ClipVisionSummary } from "@/lib/video/styleModel";
import { projectDirFor } from "@/lib/video/uploadPaths";

export interface AnalyzeClipInput {
  filePath: string;
  durationSeconds: number;
  rotation?: number;
  originalName: string;
  tenantId: number;
}

export interface AnalyzeClipResult extends ClipVisionSummary {
  cropOffsetX: number;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sampleTimestamps(durationSeconds: number): number[] {
  const dur = Math.max(0.2, Number(durationSeconds) || 0);
  if (dur <= 1.2) {
    return [Number((dur * 0.5).toFixed(2))];
  }
  const raw = [dur * 0.15, dur * 0.5, dur * 0.8].map((t) =>
    Number(clamp(t, 0, Math.max(0, dur - 0.1)).toFixed(2)),
  );
  const out: number[] = [];
  for (const t of raw) {
    if (out.length === 0 || t - out[out.length - 1] >= 0.25) {
      out.push(t);
    }
  }
  return out;
}

/**
 * Sample up to 3 representative frames from a video clip, downscale to max
 * 512px wide, and ask Claude (via `meteredCreate` + Sonnet) to describe what
 * is visually happening, pick the strongest action start second, and estimate
 * horizontal subject framing (`cropOffsetX` in [-1..+1]).
 */
export async function analyzeVideoClip(
  input: AnalyzeClipInput,
): Promise<AnalyzeClipResult> {
  const duration = Math.max(0.2, Number(input.durationSeconds) || 0);
  const rot = ((Number(input.rotation) || 0) % 360 + 360) % 360;
  const timestamps = sampleTimestamps(duration);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cs-vision-"));

  try {
    const frames: Array<{ sec: number; base64: string }> = [];
    for (let i = 0; i < timestamps.length; i++) {
      const sec = timestamps[i];
      const rawPath = path.join(tmpDir, `frame-${i}.jpg`);
      try {
        await extractFrame(input.filePath, rawPath, sec, 640);
        const rawBuf = await fs.readFile(rawPath);
        const resized = await sharp(rawBuf)
          .rotate(rot)
          .resize({ width: 512, withoutEnlargement: true })
          .jpeg({ quality: 78 })
          .toBuffer();
        frames.push({ sec, base64: resized.toString("base64") });
      } catch {
        // Skip a single unreadable seek frame; continue with remaining samples.
      }
    }

    if (frames.length === 0) {
      return {
        summary: input.originalName,
        tags: [],
        bestStartSec: 0,
        cropOffsetX: 0,
      };
    }

    const content: Anthropic.MessageParam["content"] = [];
    for (const f of frames) {
      content.push({
        type: "text",
        text: `Frame at ${f.sec.toFixed(2)}s (clip duration ${duration.toFixed(2)}s):`,
      });
      content.push({
        type: "image",
        source: {
          type: "base64",
          media_type: "image/jpeg",
          data: f.base64,
        },
      });
    }
    content.push({
      type: "text",
      text:
        `Filename: "${input.originalName}". ` +
        "Return ONLY raw JSON (no markdown fences) describing what is visually shown so a video editor can place this clip accurately:\n" +
        "{\n" +
        '  "summary": "1-2 concise sentences naming the subject, equipment/setting, lighting, and movement.",\n' +
        '  "tags": ["3 to 6 short lowercase visual tags"],\n' +
        `  "bestStartSec": number between 0 and ${Math.max(0, duration - 0.5).toFixed(2)} where the strongest/clearest visual action starts,\n` +
        '  "cropOffsetX": number between -1 and 1 where the main subject sits horizontally (-1 = far left, 0 = centered, +1 = far right)\n' +
        "}",
    });

    const message = await meteredCreate(
      { tenantId: input.tenantId, agentKey: "video" },
      () => ({
        model: MODELS.sonnet,
        max_tokens: 2048,
        output_config: { effort: "low" },
        system:
          "You are a concise post-production assistant analysing still frames from a short-form video clip. " +
          "Describe only what is clearly visible. Never use emojis. Reply with raw JSON only.",
        messages: [{ role: "user", content }],
      }),
    );

    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start >= 0 && end > start) {
        parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
      }
    }

    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.replace(/\s+/g, " ").trim().slice(0, 360)
        : input.originalName;
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .map((t) =>
            typeof t === "string"
              ? t.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 40)
              : "",
          )
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const maxStart = Math.max(0, duration - 0.5);
    const bestStartSec = Number(
      clamp(Number(parsed.bestStartSec ?? 0), 0, maxStart).toFixed(2),
    );
    const cropOffsetX = Number(
      clamp(Number(parsed.cropOffsetX ?? 0), -1, 1).toFixed(2),
    );

    return { summary, tags, bestStartSec, cropOffsetX };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function isEffectiveLandscape(asset: {
  width: number | null;
  height: number | null;
  rotation: number | null;
}): boolean {
  const w = asset.width ?? 0;
  const h = asset.height ?? 0;
  if (!w || !h) return false;
  const rot = ((Number(asset.rotation) || 0) % 360 + 360) % 360;
  const effW = rot === 90 || rot === 270 ? h : w;
  const effH = rot === 90 || rot === 270 ? w : h;
  return effW > effH;
}

/**
 * Ensure every ready B-roll clip (and a landscape main clip, for smart
 * horizontal reframing) on `projectId` has a cached `vision_summary` JSON.
 * Fail-soft per clip: skips unreadable files or AI cap errors cleanly without
 * blocking the cut planner.
 */
export async function ensureAssetVisionSummaries(
  projectId: number,
  tenantId: number,
): Promise<Map<number, ClipVisionSummary>> {
  const assets = db
    .select()
    .from(schema.videoAssets)
    .where(eq(schema.videoAssets.projectId, projectId))
    .all();

  const summaries = new Map<number, ClipVisionSummary>();
  const dir = projectDirFor(tenantId, projectId);

  for (const asset of assets) {
    const existing = parseVisionSummary(asset.visionSummary);
    if (existing) {
      summaries.set(asset.id, existing);
      continue;
    }

    if (!asset.filename) continue;
    if (asset.genStatus === "generating" || asset.genStatus === "failed") continue;

    const shouldAnalyze =
      asset.kind === "broll" ||
      (asset.kind === "main" && isEffectiveLandscape(asset));
    if (!shouldAnalyze) continue;

    const filePath = path.join(dir, asset.filename);
    if (!existsSync(filePath)) continue;

    try {
      const result = await analyzeVideoClip({
        filePath,
        durationSeconds: asset.durationSeconds ?? 4,
        rotation: asset.rotation ?? 0,
        originalName: asset.originalName,
        tenantId,
      });
      db.update(schema.videoAssets)
        .set({ visionSummary: JSON.stringify(result) })
        .where(eq(schema.videoAssets.id, asset.id))
        .run();
      summaries.set(asset.id, result);
    } catch (err) {
      if (err instanceof AiCapError) {
        console.warn(
          `[content-studio] vision analysis skipped for project ${projectId} (AI cap reached)`,
        );
        break;
      }
      console.warn(
        `[content-studio] vision analysis failed for asset ${asset.id}:`,
        err,
      );
    }
  }

  return summaries;
}

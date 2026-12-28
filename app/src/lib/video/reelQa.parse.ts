/**
 * Pure parser for the post-render Video Storyboard Vision QA pass.
 * Zero runtime/DB imports so it can be unit-tested fast in Node.
 */

import { stripAiDashes } from "@/lib/design/archetypes";

export interface ReelQaPatch {
  sceneIndex: number;
  reason?: string;
  assetId?: number;
  focalX?: number;
  focalY?: number;
  text?: string;
}

export interface ReelQaReport {
  approved: boolean;
  patches: ReelQaPatch[];
}

function clampOpt(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Number(Math.max(min, Math.min(max, v)).toFixed(2));
}

export function extractReelQaReport(raw: string, sceneCount: number): ReelQaReport {
  const m = raw.match(/<qa>([\s\S]*?)<\/qa>/i);
  const cleaned = (m ? m[1] : raw)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return { approved: true, patches: [] };
  }

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return { approved: true, patches: [] };
  }

  const rawPatches = Array.isArray(obj.patches) ? obj.patches : [];
  const patches: ReelQaPatch[] = [];
  for (const item of rawPatches) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const sceneIndex = Number(o.sceneIndex);
    if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex >= sceneCount) continue;

    const patch: ReelQaPatch = { sceneIndex };
    if (typeof o.reason === "string") patch.reason = o.reason.trim().slice(0, 180);
    const aid = Number(o.assetId);
    if (Number.isInteger(aid) && aid > 0) patch.assetId = aid;
    const fx = clampOpt(o.focalX, 0.05, 0.95);
    const fy = clampOpt(o.focalY, 0.05, 0.95);
    if (fx !== undefined) patch.focalX = fx;
    if (fy !== undefined) patch.focalY = fy;
    if (typeof o.text === "string" && o.text.trim()) {
      patch.text = stripAiDashes(o.text.replace(/\s+/g, " ").trim()).slice(0, 140);
    }

    if (
      patch.assetId != null ||
      patch.focalX !== undefined ||
      patch.focalY !== undefined ||
      patch.text !== undefined
    ) {
      patches.push(patch);
    }
  }

  return {
    approved: obj.approved === true || patches.length === 0,
    patches,
  };
}

import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { AiCapError } from "@/lib/ai/usage";
import { normalizeVideoStyle } from "@/lib/ai/video/videoIdeas.model";
import { createAndQueueLibraryReel } from "@/lib/video/libraryReel";

export const dynamic = "force-dynamic";

/**
 * Create a new Content Studio video project directly from a topic/idea using
 * footage and photos in the tenant's Content Library, then automatically build
 * and render the finished MP4 in the background.
 */
export async function POST(req: Request) {
  const __auth = await guard("user");
  if (__auth) return __auth;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  if (!topic) {
    return NextResponse.json(
      { ok: false, error: "Tell Adonis what the video is about first." },
      { status: 400 },
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : undefined;
  const style = normalizeVideoStyle(body.style);
  const aspectRatio = body.aspectRatio === "1:1" ? "1:1" : "9:16";
  const rawSeconds = Number(body.targetSeconds ?? (style === "voiceover" ? 30 : 20));
  const targetSeconds = Number.isFinite(rawSeconds)
    ? Math.max(15, Math.min(60, Math.round(rawSeconds)))
    : 25;
  const voicePreset =
    typeof body.voicePreset === "string" && body.voicePreset.trim()
      ? body.voicePreset.trim()
      : null;
  const preferredFolder =
    typeof body.preferredFolder === "string" && body.preferredFolder.trim()
      ? body.preferredFolder.trim()
      : null;
  const toneNotes =
    typeof body.toneNotes === "string" && body.toneNotes.trim()
      ? body.toneNotes.trim()
      : null;

  try {
    const created = await createAndQueueLibraryReel({
      topic,
      name,
      style,
      aspectRatio,
      targetSeconds,
      voicePreset,
      preferredFolder,
      toneNotes,
    });
    return NextResponse.json({
      ok: true,
      projectId: created.projectId,
      name: created.name,
    });
  } catch (err) {
    if (err instanceof AiCapError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 429 });
    }
    const message =
      err instanceof Error ? err.message : "Couldn't start creating the video.";
    const status =
      message.includes("Content Library") ||
      message.includes("Media Library") ||
      message.includes("Tell Adonis")
        ? 400
        : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

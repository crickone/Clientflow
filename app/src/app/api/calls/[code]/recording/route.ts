import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { saveAndTranscribeCallRecording } from "@/lib/calls/store";

export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // 24 MB (OpenAI Whisper limit is 25 MB)

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected multipart form data." }, { status: 400 });
  }

  const audio = form.get("audio");
  if (!(audio instanceof File)) {
    return NextResponse.json({ ok: false, error: "Missing audio file." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ ok: false, error: "Recording exceeds the 24 MB upload limit." }, { status: 413 });
  }

  const durationRaw = form.get("durationSec");
  const durationSec = typeof durationRaw === "string" && /^\d+$/.test(durationRaw) ? Number(durationRaw) : undefined;

  let participants: string[] | undefined;
  const partsRaw = form.get("participants");
  if (typeof partsRaw === "string" && partsRaw.trim()) {
    try {
      const arr = JSON.parse(partsRaw);
      if (Array.isArray(arr)) {
        participants = arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
      }
    } catch {
      // ignore malformed participants list
    }
  }

  const audioBytes = Buffer.from(await audio.arrayBuffer());
  const res = await saveAndTranscribeCallRecording({
    tenantId: m.tenant.id,
    code,
    audioBytes,
    mimeType: audio.type || "audio/webm",
    durationSec,
    participants,
  });

  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 404 });
  }
  return NextResponse.json({ ok: true, call: res.call });
}

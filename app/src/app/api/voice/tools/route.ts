import { NextResponse, type NextRequest } from "next/server";

import { handleLiveVoiceTool } from "@/lib/voice/liveBooking";
import { parseVoiceToolRequest, verifyVoiceToolSecret } from "@/lib/voice/liveBookingModel";

export const dynamic = "force-dynamic";

/**
 * Live server-tool endpoint for ElevenLabs Conversational AI calls.
 * Supports real-time `check_availability` and `book_appointment` during an
 * active inbound or outbound call. Public path guarded by constant-time secret
 * verification and fail-closed tenant lookup via `conversation_id`.
 */
export async function POST(req: NextRequest) {
  const expected =
    process.env.ELEVENLABS_TOOL_SECRET?.trim() ||
    process.env.ELEVENLABS_WEBHOOK_SECRET?.trim() ||
    null;
  const provided = req.headers.get("authorization") || req.headers.get("x-voice-tool-secret");

  if (!verifyVoiceToolSecret(provided, expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = parseVoiceToolRequest(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const result = await handleLiveVoiceTool(parsed.data);
  return NextResponse.json(result, { status: 200 });
}

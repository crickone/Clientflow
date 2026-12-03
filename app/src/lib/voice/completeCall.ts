import "server-only";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { addMessage } from "@/lib/leads";
import { leadPipelineIdOnConn } from "@/lib/pipeline/pipelineRepo";
import { setStageToId } from "@/lib/pipeline/stage";
import { listStagesOnConn } from "@/lib/pipeline/stageRepo";
import { completeCall, getCall, resolveProviderCall, type VoiceCallStatus } from "./calls";
import { getCallFlowForTenant } from "./flow";
import { billedMinutesFor } from "./pricing";
import { completeForLead } from "./queue";
import { meterVoiceCall } from "./usage";

export interface FinalizeVoiceCallInput {
  /** Twilio CallSid (indexed at dial / inbound time). */
  callSid: string;
  /** Optional explicit tenant/call IDs when already verified from a stream token. */
  tenantId?: number;
  callId?: number;
  /** Measured call length in seconds. */
  durationSeconds: number;
  /** Optional Twilio terminal status (completed | busy | no-answer | failed | canceled). */
  twilioStatus?: string | null;
  /** Optional formatted transcript lines ("Caller: ...\nAgent: ..."). */
  transcript?: string | null;
  /** Optional short summary / outcome note. */
  outcome?: string | null;
  /** Optional Twilio recording URL. */
  recordingUrl?: string | null;
}

function resolveStatus(seconds: number, twilioStatus?: string | null): VoiceCallStatus {
  const st = (twilioStatus ?? "").toLowerCase();
  if (st === "failed") return "failed";
  if (st === "busy" || st === "no-answer" || st === "canceled") return "no_answer";
  return billedMinutesFor(seconds) === 0 ? "no_answer" : "completed";
}

function fallbackSummary(transcript: string | null | undefined, outcome: string | null | undefined, status: VoiceCallStatus): string | null {
  if (outcome && outcome.trim()) return outcome.trim().slice(0, 500);
  if (status === "no_answer") return "No answer";
  if (status === "failed") return "Call failed";
  if (!transcript || !transcript.trim()) return "Call completed";
  const lines = transcript
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const callerLines = lines.filter((l) => l.startsWith("Caller:")).slice(-2);
  if (callerLines.length > 0) {
    return callerLines.join(" / ").slice(0, 260);
  }
  return lines.slice(-2).join(" / ").slice(0, 260);
}

/**
 * Idempotently finalize a Gemini Live / Twilio voice call:
 * - Resolves tenant fail-closed via `voice_call_index` (or verified token IDs)
 * - Claims the row via `completeCall` (guarded on `status = 'dialling'`) so
 *   concurrent WebSocket close + Twilio StatusCallback NEVER double-bill
 * - Meters billable minutes via `meterVoiceCall`
 * - Writes transcript + summary to the lead's timeline, stops queue retries,
 *   and advances the lead's pipeline stage if configured.
 */
export function finalizeVoiceCall(input: FinalizeVoiceCallInput): { ok: true; finalized: boolean } {
  const resolved =
    input.tenantId && input.callId
      ? { tenantId: input.tenantId, callId: input.callId }
      : resolveProviderCall(input.callSid);
  if (!resolved) return { ok: true, finalized: false };

  const seconds = Math.max(0, Math.round(Number(input.durationSeconds || 0)));
  const status = resolveStatus(seconds, input.twilioStatus);
  const cleanTranscript = input.transcript?.trim() || null;
  const cleanRecording = input.recordingUrl?.trim() || null;
  const summary = fallbackSummary(cleanTranscript, input.outcome, status);

  let finalized = false;
  runWithTenant(resolved.tenantId, () => {
    const tdb = getTenantDbById(resolved.tenantId);
    const call = getCall(tdb, resolved.callId);
    if (!call) return;

    const rawDb = (tdb as unknown as { $client: import("better-sqlite3").Database }).$client;

    const claimed = completeCall(tdb, resolved.callId, {
      status,
      durationSeconds: seconds,
      billedMinutes: billedMinutesFor(seconds),
      costCents: 0,
      outcome: summary,
      transcript: cleanTranscript,
      recordingUrl: cleanRecording,
    });

    if (!claimed) {
      // Already finalized by the other callback (e.g. WebSocket closed first,
      // then Twilio StatusCallback delivered the recording URL a moment later).
      if (cleanRecording && !call.recordingUrl) {
        rawDb
          .prepare("UPDATE voice_calls SET recording_url = ? WHERE id = ?")
          .run(cleanRecording, resolved.callId);
      }
      return;
    }

    finalized = true;
    const charge = meterVoiceCall(resolved.tenantId, {
      seconds,
      ref: input.callSid || `call-${resolved.callId}`,
    });
    rawDb
      .prepare("UPDATE voice_calls SET cost_cents = ?, billed_minutes = ? WHERE id = ?")
      .run(charge.chargedCents, charge.billedMinutes, resolved.callId);

    if (call.leadId && status === "completed") {
      completeForLead(tdb, call.leadId);
      const flow = getCallFlowForTenant(resolved.tenantId);
      if (flow.onAnsweredStageRole) {
        try {
          const stage = listStagesOnConn(tdb, leadPipelineIdOnConn(tdb, call.leadId) ?? undefined).find(
            (st) => st.role === flow.onAnsweredStageRole,
          );
          if (stage) setStageToId(call.leadId, stage.id, "automation");
        } catch (err) {
          console.error("[voice complete] could not advance lead stage:", err);
        }
      }
    }

    if (call.leadId) {
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      const isInbound = call.direction === "inbound";
      const header =
        status === "no_answer"
          ? isInbound
            ? "Missed inbound AI call"
            : "AI voice agent called — no answer"
          : status === "failed"
            ? "AI voice agent call failed"
            : `${isInbound ? "Inbound AI receptionist call" : "AI voice agent call"} — ${mins}m ${secs}s`;
      addMessage({
        leadId: call.leadId,
        direction: isInbound ? "inbound" : "outbound",
        channel: "call",
        aiGenerated: true,
        content: [header, summary ? `Summary: ${summary}` : null, cleanTranscript]
          .filter(Boolean)
          .join("\n\n"),
        providerMessageId: input.callSid || `voice-${resolved.callId}`,
        status: "delivered",
        sentAt: new Date(),
      });
    }
  });

  return { ok: true, finalized };
}

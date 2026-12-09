import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import { applyConversationalAiEdit } from "@/lib/video/projects";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Conversational "Ask AI to Edit" endpoint.
 *
 * Delegates to `applyConversationalAiEdit(..., { persist: false })` so the
 * editor receives a deterministically validated edit patch (`timeline`,
 * `editConfig`, `fieldsPatch`, optional `v2vSuggestion`) WITHOUT overwriting
 * the DB directly — allowing the editor to push the prior snapshot onto its
 * undo stack, apply the new state live, and persist via its normal PATCH flow.
 */
export async function POST(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;

  const id = Number(params.id);

  let body: {
    instruction?: unknown;
    timeline?: unknown;
    editConfig?: unknown;
  };
  try {
    body = (await req.json()) as {
      instruction?: unknown;
      timeline?: unknown;
      editConfig?: unknown;
    };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const instruction =
    typeof body?.instruction === "string" ? body.instruction : "";

  const result = await applyConversationalAiEdit(id, instruction, {
    persist: false,
    clientTimeline: body?.timeline,
    clientEditConfig: body?.editConfig,
    maxInstructionLength: 600,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    summary: result.summary,
    changes: result.appliedChanges,
    timeline: result.timeline,
    editConfig: result.editConfig,
    fieldsPatch: result.fieldsPatch,
    v2vSuggestion: result.v2vSuggestion,
  });
}

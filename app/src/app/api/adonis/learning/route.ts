import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import {
  getEditLearningStore,
  recordHumanMessageEdit,
  saveEditLearningStore,
} from "@/lib/adonis/editLearning";
import {
  LEARNING_CHANNELS,
  type LearningChannel,
} from "@/lib/adonis/editLearningModel";
import { getOutcomeMemoryForTenant } from "@/lib/adonis/outcomeMemory";

export const dynamic = "force-dynamic";

/** Read learned rules & recent edit examples (staff-readable, admin-editable). */
export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });
  try {
    return Response.json({
      ok: true,
      learning: getEditLearningStore(),
      outcomeMemory: getOutcomeMemoryForTenant(membership.tenant.id),
      canEdit: membership.role === "admin",
    });
  } catch (err) {
    console.error("[adonis/learning GET]", err);
    return Response.json({ ok: false, error: "Could not read learned preferences." }, { status: 500 });
  }
}

/** Record a human edit / revision tweak so Adonis improves future drafts. */
export async function POST(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: { channel?: unknown; aiDraft?: unknown; humanFinal?: unknown; note?: unknown };
  try {
    body = (await req.json()) as {
      channel?: unknown;
      aiDraft?: unknown;
      humanFinal?: unknown;
      note?: unknown;
    };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const channel: LearningChannel = LEARNING_CHANNELS.has(body.channel as LearningChannel)
    ? (body.channel as LearningChannel)
    : "adonis_chat";
  const aiDraft = typeof body.aiDraft === "string" ? body.aiDraft : "";
  const humanFinal = typeof body.humanFinal === "string" ? body.humanFinal : "";
  const note = typeof body.note === "string" ? body.note : null;

  const result = recordHumanMessageEdit({
    tenantId: membership.tenant.id,
    channel,
    aiDraft,
    humanFinal,
    note,
    editedBy: membership.user.name?.trim() || membership.user.email,
  });

  return Response.json({ ok: true, ...result });
}

/** Admin controls: toggle master learning switch or pause/resume an individual rule. */
export async function PATCH(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;

  let body: { enabled?: unknown; ruleId?: unknown; ruleEnabled?: unknown };
  try {
    body = (await req.json()) as { enabled?: unknown; ruleId?: unknown; ruleEnabled?: unknown };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    let store = getEditLearningStore();
    if (typeof body.enabled === "boolean") {
      store = { ...store, enabled: body.enabled };
    }
    if (typeof body.ruleId === "string" && typeof body.ruleEnabled === "boolean") {
      store = {
        ...store,
        rules: store.rules.map((r) =>
          r.id === body.ruleId
            ? { ...r, enabled: body.ruleEnabled as boolean, updatedAt: new Date().toISOString() }
            : r,
        ),
      };
    }
    const saved = saveEditLearningStore(store);
    return Response.json({ ok: true, learning: saved });
  } catch (err) {
    console.error("[adonis/learning PATCH]", err);
    return Response.json({ ok: false, error: "Could not update learned preferences." }, { status: 500 });
  }
}

/** Admin controls: remove a single rule, a single example, or clear all learned history. */
export async function DELETE(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;

  const url = new URL(req.url);
  const ruleId = url.searchParams.get("ruleId");
  const exampleId = url.searchParams.get("exampleId");
  const clearAll = url.searchParams.get("all") === "1";

  try {
    let store = getEditLearningStore();
    if (clearAll) {
      store = { ...store, rules: [], examples: [], lastLearnedAt: null };
    } else if (ruleId) {
      store = { ...store, rules: store.rules.filter((r) => r.id !== ruleId) };
    } else if (exampleId) {
      store = { ...store, examples: store.examples.filter((e) => e.id !== exampleId) };
    } else {
      return Response.json({ ok: false, error: "Specify ruleId, exampleId, or all=1" }, { status: 400 });
    }
    const saved = saveEditLearningStore(store);
    return Response.json({ ok: true, learning: saved });
  } catch (err) {
    console.error("[adonis/learning DELETE]", err);
    return Response.json({ ok: false, error: "Could not delete learned item." }, { status: 500 });
  }
}

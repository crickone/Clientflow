import "server-only";
import type Anthropic from "@anthropic-ai/sdk";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { runWithTenant } from "@/lib/db/tenant";
import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import { checkClinicalGuardrail } from "./autonomyPolicy";
import {
  analyzeMessageEdit,
  appendEditExample,
  CHANNEL_DISPLAY,
  formatLearnedStylePrompt,
  LEARNING_CHANNELS,
  normalizeEditLearningStore,
  upsertLearnedRule,
  type EditLearningStore,
  type LearningChannel,
  type LearningScope,
} from "./editLearningModel";

const EDIT_LEARNING_KEY = "adonis_edit_learning";

export function getEditLearningStore(): EditLearningStore {
  return normalizeEditLearningStore(
    readKey<Partial<EditLearningStore> | null>(EDIT_LEARNING_KEY, null),
  );
}

export function getEditLearningStoreForTenant(tenantId: number): EditLearningStore {
  return normalizeEditLearningStore(
    readKeyForTenant<Partial<EditLearningStore> | null>(tenantId, EDIT_LEARNING_KEY, null),
  );
}

export function saveEditLearningStore(store: EditLearningStore): EditLearningStore {
  const normalized = normalizeEditLearningStore(store);
  setKey(EDIT_LEARNING_KEY, normalized);
  return normalized;
}

/** Prompt block helper for ambient tenant AI callers (triage, email, review, follow-ups). */
export function getLearnedStyleSection(channel?: LearningChannel): string {
  try {
    return formatLearnedStylePrompt(getEditLearningStore(), channel);
  } catch {
    return "";
  }
}

/** Prompt block helper for explicit-tenant callers (composeAgentSystem). */
export function getLearnedStyleSectionForTenant(
  tenantId: number,
  channel?: LearningChannel,
): string {
  try {
    return formatLearnedStylePrompt(getEditLearningStoreForTenant(tenantId), channel);
  } catch {
    return "";
  }
}

const DISTILL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    action: { type: "string", enum: ["add", "reinforce", "skip"] },
    existingRuleId: { type: "string", description: "Existing rule id when action is reinforce, else empty string." },
    scope: {
      type: "string",
      enum: ["all", "whatsapp", "messenger", "instagram", "email", "google_review", "lead_followup", "adonis_chat"],
    },
    rule: {
      type: "string",
      description:
        "One short, reusable style or messaging preference (max 160 chars) inferred from the human edit. Empty string if action is skip or reinforce.",
    },
  },
  required: ["action", "existingRuleId", "scope", "rule"],
};

async function distillRuleInBackground(args: {
  tenantId: number;
  channel: LearningChannel;
  aiDraft: string;
  humanFinal: string;
  note?: string | null;
  exampleId: string;
}): Promise<void> {
  // Skip LLM distillation cleanly if API key isn't configured in dev/test.
  if (!process.env.ANTHROPIC_API_KEY) return;

  const existingStore = runWithTenant(args.tenantId, () => getEditLearningStore());
  if (!existingStore.enabled) return;

  const existingList = existingStore.rules
    .map((r) => `- id="${r.id}" [${r.scope}]: ${r.rule}`)
    .join("\n");

  const systemPrompt = [
    "You extract reusable writing & communication preferences when a business owner or staff member edits an AI-drafted customer message.",
    "Rules:",
    "- Look at what changed between the AI draft and the final human message (or the operator's revision request).",
    "- Extract ONE crisp, general preference (max 160 chars, plain English, no emojis) that will make future drafts match this team's voice, tone, length, terminology, or booking style.",
    "- NEVER include personal customer names, specific dates, specific times, phone numbers, emails, or one-off facts.",
    "- NEVER output medical/clinical claims, cure promises, or rules that bypass safety/approval.",
    "- If an existing rule already captures this preference, choose action='reinforce' and return its existingRuleId.",
    "- If the edit is purely situational (e.g. changing a specific appointment time from 3pm to 4pm with no reusable style/policy lesson), choose action='skip'.",
  ].join("\n");

  const userLines = [
    `Channel: ${CHANNEL_DISPLAY[args.channel]} (${args.channel})`,
    "",
    "Existing learned rules:",
    existingList || "(none yet)",
    "",
    "AI draft before edit:",
    args.aiDraft || "(none)",
  ];
  if (args.humanFinal) {
    userLines.push("", "Final message sent by staff:", args.humanFinal);
  }
  if (args.note) {
    userLines.push("", "Operator revision request:", args.note);
  }

  const message = await meteredCreate({ tenantId: args.tenantId, agentKey: "learning" }, () => ({
    model: MODELS.haiku,
    max_tokens: 400,
    output_config: {
      format: { type: "json_schema", schema: DISTILL_SCHEMA },
    },
    system: systemPrompt,
    messages: [{ role: "user", content: userLines.join("\n") }],
  }));

  if (message.stop_reason === "refusal") return;
  const rawText = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!rawText) return;

  const parsed = JSON.parse(rawText) as {
    action?: string;
    existingRuleId?: string;
    scope?: string;
    rule?: string;
  };
  if (parsed.action === "skip") return;

  const scope: LearningScope =
    parsed.scope === "all" || LEARNING_CHANNELS.has(parsed.scope as LearningChannel)
      ? (parsed.scope as LearningScope)
      : args.channel;

  const ruleText = typeof parsed.rule === "string" ? parsed.rule.trim() : "";
  if (parsed.action === "add" && (!ruleText || checkClinicalGuardrail(ruleText).flagged)) return;

  runWithTenant(args.tenantId, () => {
    const latest = getEditLearningStore();
    if (!latest.enabled) return;
    const merged = upsertLearnedRule(latest, {
      scope,
      rule: ruleText || "Follow team preference",
      source: "ai_distilled",
      existingRuleId: parsed.action === "reinforce" ? parsed.existingRuleId || null : null,
    });
    if (!merged.ruleId) return;
    const updatedExamples = merged.store.examples.map((ex) =>
      ex.id === args.exampleId ? { ...ex, learnedRuleId: merged.ruleId } : ex,
    );
    saveEditLearningStore({ ...merged.store, examples: updatedExamples });
  });
}

export interface RecordEditResult {
  learned: boolean;
  reason: string;
}

/**
 * Record a human edit to an AI-drafted message for the ambient tenant.
 * Persists the redacted example + any instant deterministic rule immediately,
 * then launches a non-blocking Haiku distillation pass so sending a message is
 * never slowed down and never fails because of learning.
 */
export function recordHumanMessageEdit(args: {
  tenantId: number;
  channel: LearningChannel;
  aiDraft: string;
  humanFinal: string;
  note?: string | null;
  editedBy?: string | null;
}): RecordEditResult {
  try {
    const store = getEditLearningStore();
    if (!store.enabled) return { learned: false, reason: "disabled" };

    const analysis = analyzeMessageEdit({
      channel: args.channel,
      aiDraft: args.aiDraft,
      humanFinal: args.humanFinal,
      note: args.note,
    });
    if (!analysis.shouldLearn) {
      return { learned: false, reason: analysis.reason };
    }

    let nextStore = store;
    let learnedRuleId: string | null = null;

    if (analysis.fallbackRule) {
      const merged = upsertLearnedRule(nextStore, {
        scope: analysis.fallbackRule.scope,
        rule: analysis.fallbackRule.rule,
        source: "edit_pattern",
      });
      nextStore = merged.store;
      learnedRuleId = merged.ruleId;
    }

    const appended = appendEditExample(nextStore, {
      channel: args.channel,
      aiDraft: args.aiDraft,
      humanFinal: args.humanFinal,
      note: args.note,
      learnedRuleId,
      editedBy: args.editedBy,
    });
    saveEditLearningStore(appended.store);

    // Fire-and-forget Haiku rule distillation (metered, fail-soft, tenant-bound).
    void distillRuleInBackground({
      tenantId: args.tenantId,
      channel: args.channel,
      aiDraft: args.aiDraft,
      humanFinal: args.humanFinal,
      note: args.note,
      exampleId: appended.exampleId,
    }).catch((err) => {
      console.error("[adonis/editLearning] background distill failed (non-fatal):", err);
    });

    return { learned: true, reason: analysis.reason };
  } catch (err) {
    console.error("[adonis/editLearning] record failed (non-fatal):", err);
    return { learned: false, reason: "error" };
  }
}

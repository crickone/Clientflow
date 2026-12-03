/**
 * Edit-Learning model for Adonis ("learn as you go").
 *
 * Pure, dependency-free analysis, PII redaction, safety filtering, deterministic
 * fallback lesson extraction, store normalization, and prompt formatting.
 *
 * Every time staff edit an AI-drafted message (WhatsApp, Messenger, Instagram,
 * Email, Google Review, Lead Follow-up, or Adonis approval card), we check if
 * the edit is substantive and safe, capture a compact redacted before/after
 * example, and maintain a bounded list of toggleable Learned Rules that feed
 * straight back into future AI drafts.
 */

import { checkClinicalGuardrail } from "./autonomyPolicy";

export type LearningChannel =
  | "whatsapp"
  | "messenger"
  | "instagram"
  | "email"
  | "google_review"
  | "lead_followup"
  | "adonis_chat";

export type LearningScope = LearningChannel | "all";

export const LEARNING_CHANNELS: ReadonlySet<LearningChannel> = new Set([
  "whatsapp",
  "messenger",
  "instagram",
  "email",
  "google_review",
  "lead_followup",
  "adonis_chat",
]);

export const CHANNEL_DISPLAY: Record<LearningScope, string> = {
  all: "All channels",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  email: "Email",
  google_review: "Google Review",
  lead_followup: "Lead Follow-up",
  adonis_chat: "Adonis Chat",
};

export interface LearnedRule {
  id: string;
  scope: LearningScope;
  rule: string;
  source: "ai_distilled" | "edit_pattern";
  hits: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EditExample {
  id: string;
  channel: LearningChannel;
  aiDraft: string;
  humanFinal: string;
  note: string | null;
  learnedRuleId: string | null;
  editedBy: string | null;
  createdAt: string;
}

export interface EditLearningStore {
  enabled: boolean;
  rules: LearnedRule[];
  examples: EditExample[];
  totalEditsLearned: number;
  lastLearnedAt: string | null;
}

export const MAX_LEARNED_RULES = 20;
export const MAX_EDIT_EXAMPLES = 20;
export const MAX_RULE_CHARS = 240;
export const MAX_SNIPPET_CHARS = 320;

export const EMPTY_EDIT_LEARNING_STORE: EditLearningStore = {
  enabled: true,
  rules: [],
  examples: [],
  totalEditsLearned: 0,
  lastLearnedAt: null,
};

function cleanText(raw: string, maxChars: number): string {
  const s = raw.replace(/\0/g, "").replace(/\r\n?/g, "\n").trim();
  return s.length > maxChars ? s.slice(0, maxChars).trimEnd() + "..." : s;
}

/** Lightly redact obvious personal contact details before storing reusable examples. */
export function redactPii(text: string): string {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/(?:\+?\d[\d\s\-().]{7,}\d)/g, "[phone]")
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[card]");
}

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordsOf(text: string): string[] {
  const norm = normalizeForCompare(text);
  return norm ? norm.split(" ") : [];
}

/** Token-level Jaccard similarity 0..1 (order-insensitive word overlap). */
export function tokenSimilarity(a: string, b: string): number {
  const wa = new Set(wordsOf(a));
  const wb = new Set(wordsOf(b));
  if (wa.size === 0 && wb.size === 0) return 1;
  if (wa.size === 0 || wb.size === 0) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter += 1;
  return inter / (wa.size + wb.size - inter);
}

export interface EditAnalysis {
  shouldLearn: boolean;
  reason:
    | "ok"
    | "empty"
    | "unchanged"
    | "minor_tweak"
    | "clinical_guardrail"
    | "note_feedback";
  similarity: number;
  fallbackRule: { scope: LearningScope; rule: string } | null;
}

const VOCAB_SWAPS: ReadonlyArray<{ from: RegExp; to: RegExp; rule: string }> = [
  {
    from: /\btreatments?\b/i,
    to: /\bsessions?\b/i,
    rule: 'Refer to bookings as "sessions" rather than "treatments".',
  },
  {
    from: /\bappointments?\b/i,
    to: /\bclasses\b|\bclass\b/i,
    rule: 'Refer to bookings as "classes" rather than "appointments".',
  },
  {
    from: /\bclients?\b/i,
    to: /\bmembers?\b/i,
    rule: 'Refer to people as "members" rather than "clients".',
  },
  {
    from: /\bmembers?\b/i,
    to: /\bclients?\b/i,
    rule: 'Refer to people as "clients" rather than "members".',
  },
];

/**
 * Determine whether a human edit to an AI draft is substantive and safe to learn
 * from, plus extract any immediate deterministic style rule as a zero-cost fallback.
 */
export function analyzeMessageEdit(input: {
  channel: LearningChannel;
  aiDraft: string;
  humanFinal: string;
  note?: string | null;
}): EditAnalysis {
  const draft = input.aiDraft.trim();
  const final = input.humanFinal.trim();
  const note = (input.note ?? "").trim();

  // Clinical / medical safety filter: never learn from or store unsafe medical claims.
  if (
    checkClinicalGuardrail(final).flagged ||
    checkClinicalGuardrail(note).flagged
  ) {
    return { shouldLearn: false, reason: "clinical_guardrail", similarity: 1, fallbackRule: null };
  }

  // Explicit "Change it" instruction feedback from Adonis approval card.
  if (note.length >= 6 && !final) {
    return {
      shouldLearn: true,
      reason: "note_feedback",
      similarity: 0,
      fallbackRule: null,
    };
  }

  if (!draft || !final) {
    return { shouldLearn: false, reason: "empty", similarity: 1, fallbackRule: null };
  }

  const normA = normalizeForCompare(draft);
  const normB = normalizeForCompare(final);
  if (normA === normB) {
    return { shouldLearn: false, reason: "unchanged", similarity: 1, fallbackRule: null };
  }

  const sim = tokenSimilarity(draft, final);
  const charDiff = Math.abs(draft.length - final.length);
  // Ignore tiny 1-word typo fixes when almost the whole message is identical.
  if (sim > 0.94 && charDiff < 10) {
    return { shouldLearn: false, reason: "minor_tweak", similarity: sim, fallbackRule: null };
  }

  const draftWords = wordsOf(draft).length;
  const finalWords = wordsOf(final).length;
  let fallbackRule: { scope: LearningScope; rule: string } | null = null;

  // 1. Direct studio vocabulary swap detection
  for (const swap of VOCAB_SWAPS) {
    if (swap.from.test(draft) && !swap.from.test(final) && swap.to.test(final)) {
      fallbackRule = { scope: "all", rule: swap.rule };
      break;
    }
  }

  // 2. Strong length compression detection
  if (!fallbackRule && draftWords >= 28 && finalWords <= Math.floor(draftWords * 0.6)) {
    fallbackRule = {
      scope: input.channel,
      rule: `Keep ${CHANNEL_DISPLAY[input.channel]} replies shorter and more concise (around ${Math.max(15, finalWords)} words).`,
    };
  }

  // 3. Dropped formal sign-off detection on chat channels
  if (
    !fallbackRule &&
    (input.channel === "whatsapp" || input.channel === "instagram" || input.channel === "messenger") &&
    /\b(kind regards|best regards|warm regards|sincerely)\b/i.test(draft) &&
    !/\b(kind regards|best regards|warm regards|sincerely)\b/i.test(final)
  ) {
    fallbackRule = {
      scope: input.channel,
      rule: `Keep ${CHANNEL_DISPLAY[input.channel]} messages conversational without formal email sign-offs.`,
    };
  }

  return { shouldLearn: true, reason: "ok", similarity: sim, fallbackRule };
}

/** Normalize untrusted stored JSON into a bounded EditLearningStore. */
export function normalizeEditLearningStore(
  raw: Partial<EditLearningStore> | null | undefined,
): EditLearningStore {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_EDIT_LEARNING_STORE, rules: [], examples: [] };
  }

  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : true;

  const rules: LearnedRule[] = Array.isArray(raw.rules)
    ? raw.rules
        .filter((r): r is LearnedRule => Boolean(r && typeof r === "object" && typeof r.rule === "string" && r.rule.trim()))
        .slice(0, MAX_LEARNED_RULES)
        .map((r) => {
          const scope: LearningScope =
            r.scope === "all" || LEARNING_CHANNELS.has(r.scope as LearningChannel)
              ? (r.scope as LearningScope)
              : "all";
          return {
            id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `lr_${Math.random().toString(36).slice(2, 10)}`,
            scope,
            rule: cleanText(redactPii(r.rule), MAX_RULE_CHARS),
            source: r.source === "ai_distilled" ? "ai_distilled" : "edit_pattern",
            hits: typeof r.hits === "number" && Number.isFinite(r.hits) && r.hits >= 1 ? Math.round(r.hits) : 1,
            enabled: typeof r.enabled === "boolean" ? r.enabled : true,
            createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
            updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
          };
        })
    : [];

  const examples: EditExample[] = Array.isArray(raw.examples)
    ? raw.examples
        .filter(
          (e): e is EditExample =>
            Boolean(
              e &&
                typeof e === "object" &&
                LEARNING_CHANNELS.has(e.channel as LearningChannel) &&
                typeof e.aiDraft === "string" &&
                typeof e.humanFinal === "string",
            ),
        )
        .slice(0, MAX_EDIT_EXAMPLES)
        .map((e) => ({
          id: typeof e.id === "string" && e.id.trim() ? e.id.trim() : `ex_${Math.random().toString(36).slice(2, 10)}`,
          channel: e.channel,
          aiDraft: cleanText(redactPii(e.aiDraft), MAX_SNIPPET_CHARS),
          humanFinal: cleanText(redactPii(e.humanFinal), MAX_SNIPPET_CHARS),
          note: typeof e.note === "string" && e.note.trim() ? cleanText(redactPii(e.note), MAX_RULE_CHARS) : null,
          learnedRuleId: typeof e.learnedRuleId === "string" && e.learnedRuleId.trim() ? e.learnedRuleId : null,
          editedBy: typeof e.editedBy === "string" && e.editedBy.trim() ? e.editedBy.trim() : null,
          createdAt: typeof e.createdAt === "string" ? e.createdAt : new Date().toISOString(),
        }))
    : [];

  const totalEditsLearned =
    typeof raw.totalEditsLearned === "number" && Number.isFinite(raw.totalEditsLearned) && raw.totalEditsLearned >= 0
      ? Math.round(raw.totalEditsLearned)
      : examples.length;

  const lastLearnedAt =
    typeof raw.lastLearnedAt === "string" && raw.lastLearnedAt.trim() ? raw.lastLearnedAt.trim() : null;

  return { enabled, rules, examples, totalEditsLearned, lastLearnedAt };
}

/** Merge a newly extracted or reinforced rule into a store without duplicating near-identical rules. */
export function upsertLearnedRule(
  store: EditLearningStore,
  input: {
    scope: LearningScope;
    rule: string;
    source: "ai_distilled" | "edit_pattern";
    existingRuleId?: string | null;
    nowIso?: string;
    newId?: string;
  },
): { store: EditLearningStore; ruleId: string | null } {
  const cleaned = cleanText(redactPii(input.rule), MAX_RULE_CHARS);
  if (!cleaned || checkClinicalGuardrail(cleaned).flagged) {
    return { store, ruleId: null };
  }

  const now = input.nowIso ?? new Date().toISOString();
  const nextRules = [...store.rules];

  // 1. Explicit reinforcement by rule ID
  if (input.existingRuleId) {
    const idx = nextRules.findIndex((r) => r.id === input.existingRuleId);
    if (idx !== -1) {
      nextRules[idx] = {
        ...nextRules[idx],
        hits: nextRules[idx].hits + 1,
        updatedAt: now,
      };
      return { store: { ...store, rules: nextRules, lastLearnedAt: now }, ruleId: nextRules[idx].id };
    }
  }

  // 2. Semantic/lexical near-duplicate reinforcement
  const dupIdx = nextRules.findIndex(
    (r) =>
      (r.scope === input.scope || r.scope === "all" || input.scope === "all") &&
      tokenSimilarity(r.rule, cleaned) >= 0.72,
  );
  if (dupIdx !== -1) {
    const existing = nextRules[dupIdx];
    nextRules[dupIdx] = {
      ...existing,
      // Prefer AI-distilled wording over deterministic pattern when upgrading.
      rule: input.source === "ai_distilled" ? cleaned : existing.rule,
      source: input.source === "ai_distilled" ? "ai_distilled" : existing.source,
      hits: existing.hits + 1,
      updatedAt: now,
    };
    return { store: { ...store, rules: nextRules, lastLearnedAt: now }, ruleId: existing.id };
  }

  // 3. Insert new rule, evicting oldest low-hit rule if at capacity
  const id = input.newId ?? `lr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const created: LearnedRule = {
    id,
    scope: input.scope,
    rule: cleaned,
    source: input.source,
    hits: 1,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  nextRules.unshift(created);
  if (nextRules.length > MAX_LEARNED_RULES) {
    // Keep highest-hit and most-recent rules.
    nextRules.sort((a, b) => b.hits - a.hits || b.updatedAt.localeCompare(a.updatedAt));
    nextRules.length = MAX_LEARNED_RULES;
  }

  return {
    store: { ...store, rules: nextRules, lastLearnedAt: now },
    ruleId: id,
  };
}

/** Append an anonymized edit example into the rolling history. */
export function appendEditExample(
  store: EditLearningStore,
  input: {
    channel: LearningChannel;
    aiDraft: string;
    humanFinal: string;
    note?: string | null;
    learnedRuleId?: string | null;
    editedBy?: string | null;
    nowIso?: string;
    newId?: string;
  },
): { store: EditLearningStore; exampleId: string } {
  const now = input.nowIso ?? new Date().toISOString();
  const id = input.newId ?? `ex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ex: EditExample = {
    id,
    channel: input.channel,
    aiDraft: cleanText(redactPii(input.aiDraft), MAX_SNIPPET_CHARS),
    humanFinal: cleanText(redactPii(input.humanFinal), MAX_SNIPPET_CHARS),
    note: input.note?.trim() ? cleanText(redactPii(input.note), MAX_RULE_CHARS) : null,
    learnedRuleId: input.learnedRuleId ?? null,
    editedBy: input.editedBy?.trim() || null,
    createdAt: now,
  };

  const examples = [ex, ...store.examples].slice(0, MAX_EDIT_EXAMPLES);
  return {
    store: {
      ...store,
      examples,
      totalEditsLearned: store.totalEditsLearned + 1,
      lastLearnedAt: now,
    },
    exampleId: id,
  };
}

/**
 * Format active learned rules + top recent channel-relevant before/after
 * examples for prompt injection. Returns empty string when learning is disabled
 * or nothing has been learned yet.
 */
export function formatLearnedStylePrompt(
  store: EditLearningStore,
  channel?: LearningChannel,
): string {
  if (!store.enabled) return "";

  const activeRules = store.rules
    .filter((r) => r.enabled && (!channel || r.scope === "all" || r.scope === channel))
    .sort((a, b) => b.hits - a.hits || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 12);

  const relevantExamples = store.examples
    .filter((e) => Boolean(e.aiDraft && e.humanFinal) && (!channel || e.channel === channel))
    .slice(0, 3);

  if (activeRules.length === 0 && relevantExamples.length === 0) return "";

  const lines: string[] = [
    "",
    "=== LEARNED FROM THIS TEAM'S PAST EDITS (adapt your style to match) ===",
  ];

  if (activeRules.length > 0) {
    lines.push("Preferences learned when staff edited previous drafts:");
    for (const r of activeRules) {
      const tag = r.scope === "all" ? "" : `[${CHANNEL_DISPLAY[r.scope]}] `;
      const freq = r.hits > 1 ? ` (confirmed ${r.hits}x)` : "";
      lines.push(`- ${tag}${r.rule}${freq}`);
    }
  }

  if (relevantExamples.length > 0) {
    lines.push("", "Recent examples of how this team rewrote drafts (match their tone & brevity, never copy personal details):");
    relevantExamples.forEach((ex, i) => {
      lines.push(`Example ${i + 1} (${CHANNEL_DISPLAY[ex.channel]}):`);
      lines.push(`  Draft before edit: "${ex.aiDraft}"`);
      lines.push(`  What the team sent: "${ex.humanFinal}"`);
    });
  }

  return lines.join("\n");
}

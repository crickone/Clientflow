import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { scheduleRedraft } from "@/lib/inbox/redraft";
import { checkBulkChanges, describeRequest, fromToolSet, matchTherapies, namesLine } from "@/lib/therapies/bulk";
import { applyBulkTherapyUpdate, loadTherapyRows, previewBulkUpdate, therapyNoun } from "@/lib/therapies/bulkApply";
import type { ToolContext, ToolResult } from "@/lib/agents/toolKit";

/**
 * Adonis changes several treatments at once (Settings > treatments, Edit
 * selected): start times, gap, who it needs, price, length, active. The
 * same library call as the page (lib/therapies/bulkApply), so the same
 * checks, one transaction and one activity entry. A write: it goes through
 * the approval gate, and the card lists the treatments and each change.
 *
 * The schema has no union types (some OpenRouter models reject `type: [..]`):
 * a custom start pattern is startEvery + startingAt, the standard gap is
 * gapStandard, and each price change has its own field.
 */
export const THERAPY_TOOLS: Anthropic.Tool[] = [
  {
    name: "update_therapies",
    description:
      "Change several treatments at once: start times, gap after each session, who it needs, price, session length, active. Pick them with nameContains (e.g. \"massage\" for every massage) and/or therapyIds. Only the fields in `set` change; everything else stays as it is. Refuses when nothing matches.",
    input_schema: {
      type: "object",
      properties: {
        therapyIds: { type: "array", items: { type: "integer" }, description: "Treatment ids. With nameContains, only treatments matching both." },
        nameContains: { type: "string", description: "Every treatment whose name contains this, any case." },
        set: {
          type: "object",
          description: "What to change. Leave a field out to keep it.",
          properties: {
            startPreset: { type: "string", enum: ["any", "hourly", "every30", "every20"], description: "Start times: any free time, on the hour, every 30 or every 20 minutes. Leave out when using startEvery." },
            startEvery: { type: "integer", description: "Custom start times: minutes between starts, 5 to 240." },
            startingAt: { type: "integer", description: "Custom start times: minutes past the hour of the first start, less than startEvery. Default 0." },
            gapMinutes: { type: "integer", description: "Gap after each session in minutes, 0 to 120." },
            gapStandard: { type: "boolean", description: "true = use the business's standard gap." },
            staffing: { type: "string", enum: ["whole", "setup"], description: "whole = a therapist is with the client throughout; setup = one therapist can look after several." },
            priceSet: { type: "number", description: "New price in EUR." },
            priceIncreaseBy: { type: "number", description: "Raise each price by this many EUR." },
            priceDecreaseBy: { type: "number", description: "Lower each price by this many EUR." },
            durationMinutes: { type: "integer", description: "Session length in minutes." },
            active: { type: "boolean", description: "false hides them from booking." },
          },
        },
      },
      required: ["set"],
    },
  },
];

const fail = (error: string, extra?: object): ToolResult => ({ text: JSON.stringify({ error, ...extra }) });

function selectorText(input: Record<string, unknown>): string {
  const term = typeof input.nameContains === "string" ? input.nameContains.trim() : "";
  const ids = Array.isArray(input.therapyIds) ? input.therapyIds.map(String) : [];
  const parts = [term ? `named "${term}"` : "", ids.length ? `#${ids.join(", #")}` : ""].filter(Boolean);
  return parts.join(" and ") || "(none picked)";
}

/** WRITE */
export function updateTherapiesTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const all = loadTherapyRows();
  const rows = matchTherapies(all, input);
  if (rows.length === 0) {
    return fail(`No ${therapyNoun().many} match ${selectorText(input)}. Nothing was changed.`, {
      treatments: all.map((r) => ({ id: r.id, name: r.name })),
    });
  }
  const res = applyBulkTherapyUpdate(rows.map((r) => r.id), fromToolSet(input.set), { source: "adonis" });
  if (!res.ok) return fail(res.error);
  if (res.changed > 0) scheduleRedraft(ctx.tenantId);
  const noun = therapyNoun();
  return {
    text: JSON.stringify({
      result: `Changed ${res.changed} of ${res.matched} ${res.matched === 1 ? noun.one : noun.many}.`,
      changes: res.lines,
      treatments: res.names,
    }),
  };
}

/** The Approve card line: the treatments (first 5 and "and N more") and each change. */
export function summarizeUpdateTherapies(input: Record<string, unknown>): string {
  const request = fromToolSet(input.set);
  try {
    const rows = matchTherapies(loadTherapyRows(), input);
    const noun = therapyNoun();
    if (rows.length === 0) return `Change ${noun.many} ${selectorText(input)}: none match, nothing will change`;
    const head = `Change ${rows.length} ${rows.length === 1 ? noun.one : noun.many} (${namesLine(rows.map((r) => r.name))})`;
    const plan = previewBulkUpdate(rows, request);
    if (!plan.ok) return `${head}: ${plan.error}`;
    return `${head}. ${plan.value.lines.join("; ")}`;
  } catch {
    // No tenant in scope (a test, or a card rebuilt outside the run): the request as given.
    const checked = checkBulkChanges(request);
    return `Change the treatments ${selectorText(input)}: ${checked.ok ? describeRequest(checked.value).join("; ") : checked.error}`;
  }
}

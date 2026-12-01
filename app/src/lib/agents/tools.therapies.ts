import "server-only";


import { boundTenantId, resolveCurrentTenant } from "@/lib/db/tenant";
import { scheduleRedraft } from "@/lib/inbox/redraft";
import {
  checkBulkChanges,
  describeRequest,
  fromToolSet,
  matchesSnapshot,
  matchTherapies,
  namesLine,
  snapshotRows,
  type Noun,
} from "@/lib/therapies/bulk";
import { applyBulkTherapyUpdate, loadTherapyRows, previewBulkUpdate, therapyNoun } from "@/lib/therapies/bulkApply";
import type { ToolContext, ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";

/**
 * Adonis changes several treatments at once (Settings > treatments, Edit
 * selected): start times, gap, who it needs, price, length, active. The
 * same library call as the page (lib/therapies/bulkApply), so the same
 * checks, one transaction and one activity entry. A write: it goes through
 * the approval gate, and the card lists the treatments and each change.
 *
 * What the operator approves is frozen. When the call is proposed, the gate
 * runs freezeUpdateTherapies (WRITE_TOOL_META.freeze in assistant/tools),
 * which adds `expected` to the pending input: the matched treatments' ids,
 * names and the values the change touches. The card is built from that
 * input, and on approval the tool refuses unless the selector still matches
 * exactly those treatments with exactly those values.
 *
 * The schema has no union types (some OpenRouter models reject `type: [..]`):
 * a custom start pattern is startEvery + startingAt, the standard gap is
 * gapStandard, and each price change has its own field.
 */
export const THERAPY_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "update_therapies",
    description:
      "Change several treatments at once: start times, gap after each session, who it needs, price, session length, active. Pick them with nameContains (e.g. \"massage\" for every massage) and/or therapyIds. Only the fields in `set` change; everything else stays as it is. Refuses when nothing matches, and on approval when the treatments changed since it was suggested.",
    inputSchema: {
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
            gapMinutes: { type: "integer", description: "Gap after each session in minutes, 0 to 120. Leave out when using gapStandard." },
            gapStandard: { type: "boolean", description: "true = use the business's standard gap." },
            staffing: { type: "string", enum: ["whole", "setup"], description: "whole = a therapist is with the client throughout; setup = one therapist can look after several." },
            priceSet: { type: "number", description: "New price in €. Give only one of priceSet, priceIncreaseBy and priceDecreaseBy." },
            priceIncreaseBy: { type: "number", description: "Raise each price by this many €." },
            priceDecreaseBy: { type: "number", description: "Lower each price by this many €." },
            durationMinutes: { type: "integer", description: "Session length in minutes." },
            active: { type: "boolean", description: "false hides them from booking." },
          },
        },
      },
      required: ["set"],
    },
    category: "appointments",
    write: { label: "Change treatments", summarize: ({ input }) => summarizeUpdateTherapies(input), freeze: freezeUpdateTherapies },
    run: (ctx, input) => updateTherapiesTool(ctx, input),
  }),
];

const fail = (error: string, extra?: object): ToolResult => ({ text: JSON.stringify({ error, ...extra }) });

function selectorText(input: Record<string, unknown>): string {
  const term = typeof input.nameContains === "string" ? input.nameContains.trim() : "";
  const ids = Array.isArray(input.therapyIds) ? input.therapyIds.map(String) : [];
  const parts = [term ? `named "${term}"` : "", ids.length ? `#${ids.join(", #")}` : ""].filter(Boolean);
  return parts.join(" and ") || "(none picked)";
}

const staleText = (noun: Noun) => `The ${noun.many} changed since this was suggested. Ask again.`;

/**
 * True when a tenant is in scope (a bound job or a signed-in request). False
 * only for the tenant module's own "no tenant here" errors (a test, or a card
 * rebuilt outside the run); any other error is thrown.
 */
function tenantInScope(): boolean {
  if (boundTenantId() != null) return true;
  try {
    return resolveCurrentTenant() != null;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("[tenant]")) return false;
    throw err;
  }
}

/**
 * The approval gate's freeze step (WRITE_TOOL_META.freeze): the pending
 * input plus `expected`, a snapshot of the treatments the selector matches
 * now. Any `expected` the model sent is dropped. With no tenant, or a
 * selector that does not resolve, the input goes back without `expected`,
 * and the tool refuses it on approval.
 */
export function freezeUpdateTherapies(input: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...input };
  delete rest.expected;
  if (!tenantInScope()) return rest;
  try {
    const match = matchTherapies(loadTherapyRows(), rest);
    if (!match.ok) return rest;
    const request = fromToolSet(rest.set);
    return { ...rest, expected: snapshotRows(match.value, request.ok ? request.value : {}) };
  } catch (err) {
    console.error("[update_therapies] could not read the treatments to freeze the change", err);
    return rest;
  }
}

/** WRITE */
export function updateTherapiesTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const noun = therapyNoun();
  const request = fromToolSet(input.set);
  if (!request.ok) return fail(request.error);
  const all = loadTherapyRows();
  const match = matchTherapies(all, input);
  if (!match.ok) return fail(match.error);
  const rows = match.value;
  if (rows.length === 0) {
    return fail(`No ${noun.many} match ${selectorText(input)}. Nothing was changed.`, {
      treatments: all.map((r) => ({ id: r.id, name: r.name })),
    });
  }
  // Only what the card showed: the same treatments, with the same values.
  if (input.expected === undefined) return fail(`This change was not checked against the ${noun.many} before it was approved. Ask again.`);
  if (!matchesSnapshot(rows, input.expected)) return fail(staleText(noun));

  const res = applyBulkTherapyUpdate(rows.map((r) => r.id), request.value, { source: "adonis", noun });
  if (!res.ok) return fail(res.error);
  if (res.changed > 0) scheduleRedraft(ctx.tenantId);
  return {
    text: JSON.stringify({
      result: `Changed ${res.changed} of ${res.matched} ${res.matched === 1 ? noun.one : noun.many}.`,
      changes: res.lines,
      treatments: res.names,
    }),
  };
}

/** The request alone, for a card with no treatments to read: "Price: up by €5; Active: Inactive". */
function requestLine(request: ReturnType<typeof fromToolSet>): string {
  if (!request.ok) return request.error;
  const checked = checkBulkChanges(request.value);
  return checked.ok ? describeRequest(checked.value).join("; ") : checked.error;
}

/**
 * The Approve card line: the treatments (first 5 and "and N more") and each
 * change. With no tenant in scope, the request as given. When the treatments
 * cannot be read, the card says so (and the error is logged).
 */
export function summarizeUpdateTherapies(input: Record<string, unknown>): string {
  const request = fromToolSet(input.set);
  const sel = selectorText(input);
  if (!tenantInScope()) return `Change the treatments ${sel}: ${requestLine(request)}`;
  try {
    const noun = therapyNoun();
    const match = matchTherapies(loadTherapyRows(), input);
    if (!match.ok) return `Change ${noun.many} ${sel}: ${match.error}`;
    const rows = match.value;
    if (rows.length === 0) return `Change ${noun.many} ${sel}: none match, nothing will change`;
    const head = `Change ${rows.length} ${rows.length === 1 ? noun.one : noun.many} (${namesLine(rows.map((r) => r.name))})`;
    if (!request.ok) return `${head}: ${request.error}`;
    if (input.expected !== undefined && !matchesSnapshot(rows, input.expected)) return `${head}: ${staleText(noun)}`;
    const plan = previewBulkUpdate(rows, request.value, noun);
    if (!plan.ok) return `${head}: ${plan.error}`;
    return `${head}. ${plan.value.lines.join("; ")}`;
  } catch (err) {
    console.error("[update_therapies] could not read the treatments for the Approve card", err);
    return `Change the treatments ${sel}: the treatment details could not be read. Asked for: ${requestLine(request)}`;
  }
}

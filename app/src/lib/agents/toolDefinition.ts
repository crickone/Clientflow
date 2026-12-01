import type Anthropic from "@anthropic-ai/sdk";

import type { ToolContext, ToolResult } from "@/lib/agents/toolKit";

/**
 * Tool definition: one Adonis tool in one place. Its schema (what the model
 * sees), what it does (`run`), its category and step label (what the operator
 * sees), the scheduling modes it applies to, and for a write its Approve card
 * and freeze step.
 *
 * The interface is `defineTool` plus `toolRegistry(list)`. Everything the rest
 * of the app needs about tools is derived from one list of definitions by
 * `toolRegistry`: the model's tool list, dispatch, the write-approval gate
 * (isWrite, freeze, the card line), the chat-only rule, the scheduling-mode
 * slice, the step labels and the category groups. Nothing about a tool is kept
 * in a second structure, so a tool cannot be listed in one place and forgotten
 * in another. The list itself is `TOOL_DEFINITIONS` in @/lib/assistant/tools.
 *
 * Pure: no database, no tenant. The registry is tested with fake definitions.
 */

export type ToolInput = Record<string, unknown>;

/** What a write's card line is built from: `v(key)` is the input's field as trimmed text ("" when missing); `who` is clientName, else name. */
export type CardArgs = { v: (key: string) => string; who: string; input: ToolInput };

export type WriteStep = {
  /** The Approve card's name for the action. */
  label: string;
  /** The one line the operator reads on the Approve card. */
  summarize: (args: CardArgs) => string;
  /**
   * Rewrites a proposed call's input before it is stored for approval: the
   * card is built from the frozen input and the approval runs exactly it.
   * update_therapies pins the matched treatments and their current values.
   */
  freeze?: (input: ToolInput) => ToolInput;
  /**
   * Approved only from the Adonis chat, never through /api/assistant/execute:
   * the chat runs an approval detached from the request, so a long Meta upload
   * is not cut off (and retried into a second ad) by a request timeout.
   */
  chatOnly?: true;
};

/** The headings the tool-access toggles on /agents/[key] group tools under, in display order. */
export const TOOL_CATEGORIES = [
  { key: "leads", label: "Leads & follow-up" },
  { key: "booking", label: "Booking" },
  { key: "messaging", label: "Messaging" },
  { key: "ads", label: "Ads & social numbers" },
  { key: "clients", label: "Clients" },
  { key: "money", label: "Money & invoices" },
  { key: "appointments", label: "Appointments" },
  { key: "classes", label: "Classes & attendance" },
  { key: "memberships", label: "Memberships & packages" },
  { key: "coaching", label: "Nutrition & workouts" },
  { key: "content", label: "Content & campaigns" },
  { key: "map", label: "Business map" },
  { key: "general", label: "General" },
] as const;

export type ToolCategoryKey = (typeof TOOL_CATEGORIES)[number]["key"];

export type SchedulingMode = "appointments" | "timetable";

export type ToolModes = {
  /** Offered only to accounts in this scheduling mode (1:1 appointments or group-class timetable). */
  scheduling?: SchedulingMode;
  /** Offered only when the account's Google Drive is connected. */
  needsDrive?: true;
};

export type ToolRun = ToolResult | string | Promise<ToolResult | string>;

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Anthropic.Tool.InputSchema;
  category: ToolCategoryKey;
  /** What the chat's steps panel says while it runs. Without one the name is shown in words. */
  stepLabel?: string;
  modes?: ToolModes;
  /**
   * Present on a tool that changes data or has an effect outside the app. Its
   * presence is what makes it a write: it never runs in the chat loop, it waits
   * for the operator's Approve click. This is the code-level barrier against
   * prompt injection: even if untrusted email content convinces the model to
   * call send_client_email or cancel_booking, nothing happens until the
   * operator approves it. A read tool (one that only reads the tenant's own
   * data) has no `write` and runs freely.
   */
  write?: WriteStep;
  /** A plain string result is the tool's text. */
  run: (ctx: ToolContext, input: ToolInput) => ToolRun;
};

/** Checks a definition against the interface; returns it unchanged. */
export function defineTool(def: ToolDefinition): ToolDefinition {
  return def;
}

/** The schema the model sees, in the key order the API has always been sent. */
export function modelTool(def: ToolDefinition): Anthropic.Tool {
  return { name: def.name, description: def.description, input_schema: def.inputSchema };
}

/** A write's Approve card line, from its own definition. */
export function cardLine(write: WriteStep, input: ToolInput): string {
  const v = (k: string) => {
    const x = input[k];
    return x == null ? "" : String(x).trim();
  };
  const who = v("clientName") || v("name");
  return write.summarize({ v, who, input });
}

/** A tool's Approve card line: its write's card, or for a tool that is not a write its name with spaces. */
export function summarizeDefinition(def: ToolDefinition, input: ToolInput): string {
  return def.write ? cardLine(def.write, input) : def.name.replace(/_/g, " ");
}

/** "some_new_tool" -> "Some new tool"; a name without "_" (an old chat's saved label) is returned unchanged. */
export function toolNameInWords(name: string): string {
  if (!name.includes("_")) return name;
  const words = name.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const CHAT_ONLY_MESSAGE = "Approve this from the Adonis chat. It sends the ad to Meta and can take several minutes.";
export const FROZEN_ONLY_MESSAGE = "Approve this from the Adonis chat. The change is checked when it is suggested there.";

export type ToolGroup = { key: string; label: string; tools: string[] };

export type ToolRegistry = {
  /** Every definition, in list order. */
  definitions: readonly ToolDefinition[];
  /** What the model is offered, in list order. */
  tools: Anthropic.Tool[];
  /** The write-approval gate's tool set. */
  writeTools: ReadonlySet<string>;
  isWrite: (name: string) => boolean;
  /** A proposed write's input as it is stored for approval: the tool's freeze step, else unchanged. */
  freeze: (name: string, input: ToolInput) => ToolInput;
  /** The Approve card line; a name that is not a write tool is shown in words with spaces. */
  summarize: (name: string, input: ToolInput) => string;
  /** Runs a tool. Never throws: an unknown name or a thrown error comes back as the result's text. */
  execute: (name: string, input: ToolInput, ctx: ToolContext) => Promise<ToolResult>;
  /** Why /api/assistant/execute refuses this write (it must be approved from the chat), or null. */
  outsideChatRefusal: (name: string) => string | null;
  /** The tools an account is offered for its scheduling mode and Drive connection. */
  slice: (mode: SchedulingMode, driveConnected: boolean) => Anthropic.Tool[];
  /** Step label per tool, for the tools that have one. */
  stepLabels: Readonly<Record<string, string>>;
  /** Every category with its tools in list order; empty categories are left out. */
  categories: ToolGroup[];
  /** The given tool names grouped by category, in category order; names with no definition go last under "Other". */
  groupByCategory: (toolNames: readonly string[]) => ToolGroup[];
};

/**
 * Derives the whole tool surface from one list of definitions. Throws on a
 * duplicate name: two definitions for one name would make dispatch and the
 * gate disagree about which one runs.
 */
export function toolRegistry(definitions: readonly ToolDefinition[]): ToolRegistry {
  const byName = new Map<string, ToolDefinition>();
  for (const d of definitions) {
    if (byName.has(d.name)) throw new Error(`[tools] "${d.name}" is defined twice`);
    byName.set(d.name, d);
  }
  const writeOf = (name: string) => byName.get(name)?.write;

  const tools = definitions.map(modelTool);
  const writeTools = new Set(definitions.filter((d) => d.write).map((d) => d.name));

  const categoryOf = (name: string) => byName.get(name)?.category;
  const groupByCategory = (toolNames: readonly string[]): ToolGroup[] => {
    const groups = TOOL_CATEGORIES.map((c) => ({
      key: c.key as string,
      label: c.label as string,
      tools: toolNames.filter((t) => categoryOf(t) === c.key),
    })).filter((g) => g.tools.length > 0);
    const other = toolNames.filter((t) => !categoryOf(t));
    if (other.length > 0) groups.push({ key: "other", label: "Other", tools: [...other] });
    return groups;
  };

  return {
    definitions,
    tools,
    writeTools,
    isWrite: (name) => writeTools.has(name),
    freeze: (name, input) => {
      const freeze = writeOf(name)?.freeze;
      return freeze ? freeze(input) : input;
    },
    summarize: (name, input) => {
      const write = writeOf(name);
      return write ? cardLine(write, input) : name.replace(/_/g, " ");
    },
    execute: async (name, input, ctx) => {
      try {
        const def = byName.get(name);
        if (!def) return { text: `Unknown tool: ${name}` };
        const r = await def.run(ctx, input);
        return typeof r === "string" ? { text: r } : r;
      } catch (err) {
        return { text: `Tool "${name}" failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
    outsideChatRefusal: (name) => {
      const write = writeOf(name);
      if (write?.chatOnly) return CHAT_ONLY_MESSAGE;
      if (write?.freeze) return FROZEN_ONLY_MESSAGE;
      return null;
    },
    slice: (mode, driveConnected) =>
      tools.filter((_, i) => {
        const modes = definitions[i].modes;
        return (!modes?.scheduling || modes.scheduling === mode) && (!modes?.needsDrive || driveConnected);
      }),
    stepLabels: Object.fromEntries(definitions.filter((d) => d.stepLabel).map((d) => [d.name, d.stepLabel as string])),
    categories: groupByCategory(definitions.map((d) => d.name)),
    groupByCategory,
  };
}

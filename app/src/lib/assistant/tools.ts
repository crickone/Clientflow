import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { toolRegistry, type ToolDefinition } from "@/lib/agents/toolDefinition";
import type { ToolArtifact, ToolContext, ToolResult } from "@/lib/agents/toolKit";
import { GENERAL_TOOLS } from "@/lib/agents/tools.general";
import { MESSAGE_TOOLS } from "@/lib/agents/tools.messages";
import { MONEY_TOOLS } from "@/lib/agents/tools.money";
import { APPOINTMENT_TOOLS } from "@/lib/agents/tools.appointments";
import { CLIENT_TOOLS } from "@/lib/agents/tools.clients";
import { COACHING_TOOLS } from "@/lib/agents/tools.coaching";
import { CLASS_TOOLS } from "@/lib/agents/tools.classes";
import { MEMBERSHIP_TOOLS } from "@/lib/agents/tools.memberships";
import { SALES_TOOLS } from "@/lib/agents/tools.sales";
import { MARKETING_TOOLS } from "@/lib/agents/tools.marketing";
import { CAMPAIGN_TOOLS } from "@/lib/agents/tools.campaign";
import { POSTS_TOOLS } from "@/lib/agents/tools.posts";
import { SCHEDULE_TOOLS } from "@/lib/agents/tools.schedule";
import { WEBSITE_TOOLS } from "@/lib/agents/tools.website";
import { FILES_TOOLS } from "@/lib/agents/tools.files";
import { ADS_TOOLS } from "@/lib/agents/tools.ads";
import { OFFERS_TOOLS } from "@/lib/agents/tools.offers";
import { THERAPY_TOOLS } from "@/lib/agents/tools.therapies";
import { GOOGLE_TOOLS } from "@/lib/agents/tools.google";
import { SOCIAL_METRICS_TOOLS } from "@/lib/agents/tools.social";
import { OPERATIONS_TOOLS } from "@/lib/agents/tools.operations";
import { SKILL_TOOLS } from "@/lib/agents/tools.skills";
import { RESEARCH_TOOLS } from "@/lib/agents/tools.research";
import { OUTREACH_TOOLS } from "@/lib/agents/tools.outreach";
import { VIDEO_TOOLS } from "@/lib/agents/tools.video";
import { SANDBOX_TOOLS } from "@/lib/agents/tools.sandbox";
import { GAA_TOOLS } from "@/lib/agents/tools.gaa";
import { MAP_TOOLS } from "@/lib/adonisMap/tools";

// `ToolArtifact`/`ToolResult`/`ToolContext` are defined once, in
// `@/lib/agents/toolKit`. Re-exported here so existing imports of these three
// names from this module keep working.
export type { ToolArtifact, ToolResult, ToolContext };

/**
 * The tool registry: THE one list of every Adonis tool definition, and the
 * whole tool surface derived from it by `toolRegistry`
 * (lib/agents/toolDefinition.ts): the model's tool list, dispatch, the
 * write-approval gate, the chat-only rule, the scheduling-mode slice, the
 * chat's step labels and the tool-access categories.
 *
 * A tool is added by defining it next to its implementation (a
 * lib/agents/tools.*.ts domain file) and adding it here. The order of this list
 * is the order the model is offered the tools; the golden registry test pins it.
 */
export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  GENERAL_TOOLS.business_overview,
  MESSAGE_TOOLS.list_recent_messages,
  MESSAGE_TOOLS.search_messages,
  MONEY_TOOLS.list_invoices,
  MONEY_TOOLS.bundle_invoices,
  MONEY_TOOLS.upload_invoices_to_drive,
  MONEY_TOOLS.financial_summary,
  APPOINTMENT_TOOLS.list_appointments,
  CLIENT_TOOLS.get_client,
  CLIENT_TOOLS.find_gift_vouchers,
  COACHING_TOOLS.get_client_nutrition,
  APPOINTMENT_TOOLS.create_calendar_event,
  CLIENT_TOOLS.create_client,
  APPOINTMENT_TOOLS.create_appointment,
  MONEY_TOOLS.log_payment,
  MONEY_TOOLS.list_client_receipts,
  MONEY_TOOLS.email_receipt,
  MESSAGE_TOOLS.send_client_email,
  COACHING_TOOLS.add_food,
  COACHING_TOOLS.create_nutrition_plan,
  COACHING_TOOLS.add_exercise,
  COACHING_TOOLS.create_workout_program,
  COACHING_TOOLS.assign_nutrition_plan,
  COACHING_TOOLS.assign_workout_program,
  COACHING_TOOLS.set_client_program_position,
  COACHING_TOOLS.update_workout_program,
  COACHING_TOOLS.list_workout_programs,
  COACHING_TOOLS.get_workout_program,
  COACHING_TOOLS.add_workout_program_days,
  COACHING_TOOLS.unassign_workout_program,
  COACHING_TOOLS.unassign_nutrition_plan,
  COACHING_TOOLS.list_circuits,
  COACHING_TOOLS.manage_circuit,
  CLIENT_TOOLS.create_lead,
  MEMBERSHIP_TOOLS.assign_membership,
  CLASS_TOOLS.list_classes,
  CLASS_TOOLS.create_class,
  CLASS_TOOLS.book_client_into_class,
  CLIENT_TOOLS.update_client,
  APPOINTMENT_TOOLS.cancel_appointment,
  APPOINTMENT_TOOLS.reschedule_appointment,
  CLASS_TOOLS.cancel_class,
  CLASS_TOOLS.cancel_booking,
  MEMBERSHIP_TOOLS.cancel_membership,
  MEMBERSHIP_TOOLS.assign_package,
  GENERAL_TOOLS.create_form,

  // ── Sales agent (Task 7): leads pipeline ────────────────────────────────
  ...SALES_TOOLS,

  // ── Marketing agent (Marketing Task 1): blog + carousel drafting ────────
  ...MARKETING_TOOLS,

  // ── Marketing agent (Campaign Engine Slice 1, Task 3): the campaign-kit
  // build loop — plan, persist, draft each asset one at a time, approve,
  // launch. ──
  ...CAMPAIGN_TOOLS,

  // ── Social posts from the chat: create a designed post in Content Studio,
  // list what's there, export finished ones as a download. ──
  ...POSTS_TOOLS,

  // ── Scheduling: book posts and email sends for a time, see the schedule. ──
  ...SCHEDULE_TOOLS,
  ...WEBSITE_TOOLS,

  // ── Files the operator attached in the chat: read a spreadsheet or text file,
  //    or copy a program spreadsheet into a create_workout_program card. ──
  ...FILES_TOOLS,

  // ── Ads manager: Facebook/Instagram ads on the business's own ad account. ──
  ...ADS_TOOLS,
  ...OFFERS_TOOLS,
  ...THERAPY_TOOLS,
  ...GOOGLE_TOOLS,
  ...SOCIAL_METRICS_TOOLS,

  // ── Operations agent (Operations Task 1): no-show + lapsed-member tools ──
  ...OPERATIONS_TOOLS,

  // ── Skills: read one the operator switched on for this agent. Read-only,
  // so no approval gate; see lib/agents/tools.skills.ts. ──
  ...SKILL_TOOLS,

  // ── Live web research and local competitor intelligence. Read-only; all
  // external content is fenced via fenceUntrusted. ──
  ...RESEARCH_TOOLS,

  // ── Business map: four read tools over people, bookings, classes, memberships,
  // packages, orders and messages. Offered only where adonis_map is on
  // (lib/agents/chatAgent.ts); read-only, so never in WRITE_TOOLS. ──
  ...MAP_TOOLS,

  // ── Corporate outreach: list campaigns, discover & enrich local businesses
  // (WRITE-gated), and draft 1-to-1 email sequences (draft-only; never queues
  // or sends). ──
  ...OUTREACH_TOOLS,

  // ── Content Studio Video Editor: browse projects & studio B-roll folders,
  // create projects, apply AI edits, re-transcribe/re-plan, and render MP4s. ──
  ...VIDEO_TOOLS,

  // ── Adonis Sandbox Studio (isolated E2B microVM): terminal, filesystem,
  // Node/TypeScript, Python, FFmpeg, Playwright Chromium, HyperFrames, and
  // Remotion. Offered only when E2B_API_KEY is set and adonis_sandbox is on. ──
  ...SANDBOX_TOOLS,

  // ── GAA Club tools: squads, fixtures, player RSVPs, bulk squad coaching
  // assignments, and 1–15 matchday team sheets. Offered only when the tenant's
  // `gaa` module is on (gated in chatAgent.ts). ──
  ...GAA_TOOLS,
];

const registry = toolRegistry(TOOL_DEFINITIONS);

export const TOOLS: Anthropic.Tool[] = registry.tools;
/** The write-approval gate's tool set. */
export const WRITE_TOOLS: ReadonlySet<string> = registry.writeTools;
export const isWriteTool = registry.isWrite;
/** A proposed write's input as it is stored for approval: the tool's freeze step, else unchanged. */
export const freezeToolInput = registry.freeze;
/** One-line, human-readable description of a pending write, for the Approve card. */
export const summarizeToolAction = registry.summarize;
export const executeTool = registry.execute;
/** Why /api/assistant/execute refuses a write (approve it from the chat), or null. */
export const outsideChatRefusal = registry.outsideChatRefusal;
/** The tools offered for the account's scheduling mode and Google Drive connection. */
export const conciergeToolSlice = registry.slice;
/** Step label per tool, for the chat's steps panel. */
export const TOOL_STEP_LABELS = registry.stepLabels;
/** Every tool grouped under its category heading, in heading order (the tool-access toggles on /agents/[key]). */
export const TOOL_CATEGORIES = registry.categories;
/** An agent's tool names grouped by category; a name with no definition goes last under "Other". */
export const groupToolsByCategory = registry.groupByCategory;

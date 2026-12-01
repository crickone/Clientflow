import "server-only";
import { TOOL_CATEGORIES as LEGACY_TOOL_CATEGORIES } from "@/lib/agents/toolCategories";
import { TOOL_LABEL as LEGACY_STEP_LABELS } from "@/components/adonis/chat/toolLabels";
import { CHAT_ONLY_WRITE_TOOLS as LEGACY_CHAT_ONLY } from "@/lib/assistant/chatOnlyTools";
import { defineTool, toolRegistry, type ToolCategoryKey, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { voidBookingPayments } from "@/lib/bookingPayments";
import { checkBookingSlot } from "@/lib/schedule";
import { offPatternRefusal } from "@/lib/scheduling/onPattern";
import { bookAppointment } from "@/lib/appointments/book";
import { usablePackages } from "@/lib/packageBalance";
import { perSessionValue } from "@/lib/packageBalanceModel";

import type Anthropic from "@anthropic-ai/sdk";
import JSZip from "jszip";
import { and, desc, eq, gte, like, lte, ne, or, sql } from "drizzle-orm";

import {
  fenceUntrusted,
  tdb,
  type ToolArtifact,
  type ToolContext,
  type ToolResult,
} from "@/lib/agents/toolKit";
import {
  appointments,
  calendarEvents,
  classSessions,
  clientMemberships,
  clientMessages,
  clientNutritionPlans,
  clientWorkoutPrograms,
  clients,
  emailMessages,
  foodLibrary,
  formQuestions,
  forms,
  leadMessages,
  leads,
  membershipPlans,
  packagePlans,
  packageTemplates,
  nutritionDays,
  nutritionFoods,
  nutritionMeals,
  nutritionPlans,
  payments,
  sessionBookings,
  therapies,
  workoutPrograms,
} from "@/lib/db/schema";
import {
  gmailDownloadAttachment,
  gmailGetMessageDetail,
  gmailSearchMessageIds,
  isDriveConnected,
  isGmailConnected,
} from "@/lib/gmail";
import { uploadFilesToDrive } from "@/lib/google/drive";
import { saveDownload } from "@/lib/assistant/downloadStore";
import { sendClientEmail } from "@/lib/clientEmail";
import { tryMarkConversationRead } from "@/lib/inbox/conversationReads";
import { listExercisesForTenant, saveExercise } from "@/lib/exerciseLibrary";
import { saveProgram } from "@/lib/workout";
import { checkProgramLimits, cleanLoad, type ProgramInput, type Section } from "@/lib/workoutModel";
import { dailyTarget, mealsBetween, targetSource } from "@/lib/meals";
import { summarisePeriod } from "@/lib/mealsModel";
import { runWithTenant } from "@/lib/db/tenant";
import { db as scopedDb } from "@/lib/db";
import { dublinDay } from "@/lib/cashModel";
import { isMoneyReceived } from "@/lib/dashboard/metrics/finance";
import { moneyReceivedBetween, receivedRowsForDays } from "@/lib/money/received";
import { emailReceipt, receiptsForRecordedMoney } from "@/lib/receipts/email";
import { clientPaymentHistory, receiptBelongsTo, receiptByNumber, receiptView } from "@/lib/receipts/store";
import {
  STATE_LABEL as RECEIPT_STATE_LABEL,
  dublinDayOf as receiptDayOf,
  dublinYearOf as receiptYearOf,
  formatCents,
  parseYear as parseReceiptYear,
} from "@/lib/receipts/model";
import { dateKey } from "@/lib/trainingProgress";
import { personPhoneKey, phoneTail } from "@/lib/people/samePersonModel";
import { deliveryStatus, dublinDate, phoneForDisplay } from "@/lib/vouchers/model";
import { filterVouchers, voucherState as voucherListState } from "@/lib/vouchers/listModel";
import { vouchersForClient } from "@/lib/vouchers/redeem";
import { listVoucherRows } from "@/lib/vouchers/store";
import {
  SALES_TOOLS,
  draftLeadReplyTool,
  getLeadHealthTool,
  listLeadsTool,
  logLeadTouchTool,
  sendWhatsappTool,
  sendDmReplyTool,
  offerSlotsTool,
  bookConsultationTool,
  setLeadStageTool,
} from "@/lib/agents/tools.sales";
import {
  MARKETING_TOOLS,
  draftBlogPostTool,
  draftCarouselTool,
  listBlogPostsTool,
  publishBlogPostTool,
  saveBlogPostTool,
} from "@/lib/agents/tools.marketing";
import { SKILL_TOOLS, loadSkillTool } from "@/lib/agents/tools.skills";
import { MAP_TOOLS, executeMapTool } from "@/lib/adonisMap/tools";
import { AD_SET_OPTIMISATION_LABEL, isAdSetOptimisation } from "@/lib/ads/controlsModel";
import {
  POSTS_TOOLS,
  createSocialPostTool,
  exportSocialPostsTool,
  listSocialPostsTool,
} from "@/lib/agents/tools.posts";
import {
  SCHEDULE_TOOLS,
  cancelScheduledItemTool,
  formatDublin,
  listScheduleTool,
  parseWhen,
  scheduleEmailCampaignTool,
  scheduleBlogPostTool,
  scheduleSocialPostTool,
  publishSocialPostTool,
} from "@/lib/agents/tools.schedule";
import {
  ADS_TOOLS,
  draftAdCampaignTool,
  getAdAccountPerformanceTool,
  getAdResultsTool,
  launchAdCampaignTool,
  listAdCampaignsTool,
  searchAdAudienceTool,
  setAdBudgetTool,
  setAdCampaignStatusTool,
  addAdToCampaignTool,
  addVideoAdToAdSetTool,
  setAdPlacementsTool,
  createAdTool,
  listCampaignAdsTool,
  setAdsStatusTool,
  setAdEndDateTool,
  setAdSetConversionEventTool,
  linkAdCampaignTool,
} from "@/lib/agents/tools.ads";
import { OFFERS_TOOLS, listCampaignOffersTool, setOfferSaleDatesTool, setOffersOnSaleTool } from "@/lib/agents/tools.offers";
import { THERAPY_TOOLS, freezeUpdateTherapies, summarizeUpdateTherapies, updateTherapiesTool } from "@/lib/agents/tools.therapies";
import { SOCIAL_METRICS_TOOLS, getSocialMetricsTool } from "@/lib/agents/tools.social";
import { GOOGLE_TOOLS, getGoogleMetricsTool, listGoogleReviewsTool, replyToGoogleReviewTool } from "@/lib/agents/tools.google";
import {
  WEBSITE_TOOLS,
  listWebsitePagesTool,
  readWebsitePageTool,
  listWebsiteImagesTool,
  editWebsiteTextTool,
  replaceWebsiteImageTool,
  createWebsitePageTool,
  publishWebsitePageTool,
} from "@/lib/agents/tools.website";
import { FILES_TOOLS, draftProgramFromFileTool, readAttachedFileTool } from "@/lib/agents/tools.files";
import {
  CAMPAIGN_TOOLS,
  approveCampaignAssetTool,
  createCampaignTool,
  draftCampaignAssetTool,
  getCampaignTool,
  getCampaignResultsTool,
  launchCampaignTool,
  planCampaignTool,
} from "@/lib/agents/tools.campaign";
import {
  OPERATIONS_TOOLS,
  listLapsedMembersTool,
  listNoShowsTool,
  sendClientWhatsappTool,
} from "@/lib/agents/tools.operations";
import { fireTrigger } from "@/lib/automations";
import { logActivity } from "@/lib/queries";
import { upsertLead } from "@/lib/leads";
import { clientName as personClientName, findOrCreateClient, findSameClient } from "@/lib/people/clients";
import { assignMembership as assignMembershipPlan } from "@/lib/memberships";
import { assignPackage as assignSessionPackage } from "@/lib/sessionPackages";
import { createPackage, expiryFromMonths } from "@/lib/packages";
import { getSchedulingMode } from "@/lib/settings";
import { onPaymentRecorded } from "@/lib/pipeline/stage";
import { appointmentStatusDates, membershipStatusDates } from "@/lib/statusDates";

// `ToolArtifact`/`ToolResult`/`ToolContext` (incl. the `pendingWrites`/
// `artifacts` bubble-up fields) are defined once, in `@/lib/agents/toolKit`
// — the single source every tool file (this one + tools.sales/marketing/
// operations/campaign.ts) imports from, instead of each carrying its own
// copy. Re-exported here so existing external imports of these three names
// FROM this module (runAgentTurn.ts, the assistant/execute + agents/[key]/
// chat routes) keep working unchanged. See toolKit.ts for the full doc
// comments on each field.
export type { ToolArtifact, ToolResult, ToolContext };

/**
 * Tools that MUTATE data or cause external side effects. These never auto-execute
 * in the chat loop — they require an explicit user Approve click (enforced in the
 * chat route + the /api/assistant/execute endpoint). This is the code-level
 * barrier against prompt injection: even if untrusted email content convinces the
 * model to call send_client_email or cancel_booking, nothing happens until the
 * operator approves it in the UI. Read tools (which only ever read the tenant's
 * own data) are NOT here and run freely.
 */
/**
 * WRITE_TOOL_META — the single source of truth for every write tool. A tool's
 * PRESENCE here is what marks it a write (so the gate above defers it for
 * Approve); its `label` is the fallback name for the Approve card; its optional
 * `summarize` renders the one-line description the operator reads. WRITE_TOOLS,
 * isWriteTool and summarizeToolAction are ALL derived from this map, so a write
 * tool can no longer be listed in one structure and forgotten in another — the
 * failure mode that would silently un-gate a write. Read tools are simply
 * absent (and a handful of deliberate "looks-like-a-write-but-is-a-read" cases
 * are called out in the group comments below).
 *
 * Insertion order is preserved into WRITE_TOOLS; keep new tools grouped with
 * their agent.
 */
/** "paid by card" / "paid by bank transfer" / "paid in cash"; anything else reads as cash, as the booking default does. */
function methodName(method: string): string {
  return method === "bank_transfer" ? "bank transfer" : method === "card" ? "card" : "cash";
}
function paidWords(method: string): string {
  return method === "card" ? "paid by card" : method === "bank_transfer" ? "paid by bank transfer" : "paid in cash";
}

/** Scheduling mode for an Approve card. The card is built inside the tenant's run; with no tenant in scope it is unknown. */
function packageSaleMode(): "appointments" | "timetable" | null {
  try {
    return getSchedulingMode();
  } catch {
    return null;
  }
}
/** The list price of the clinic package template the name resolves to, or null when it does not resolve to one. */
function packageTemplatePrice(term: string): number | null {
  try {
    const rows = scopedDb
      .select()
      .from(packageTemplates)
      .where(and(eq(packageTemplates.isActive, true), like(packageTemplates.name, `%${term}%`)))
      .limit(6)
      .all();
    const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
    if (!matched || "ambiguous" in matched) return null;
    return rows.find((r) => r.id === matched.id)?.priceEur ?? null;
  } catch {
    return null;
  }
}

type SummarizeArgs = { v: (k: string) => string; who: string; input: Record<string, unknown> };
/**
 * `freeze`, when present, rewrites a proposed call's input before it is
 * stored as a pending write: the card is built from the frozen input and the
 * approval runs exactly it. A tool uses it to pin what the operator sees
 * (update_therapies pins the matched treatments and their current values).
 */
type WriteToolMeta = { label: string; summarize: (a: SummarizeArgs) => string; freeze?: (input: Record<string, unknown>) => Record<string, unknown> };

const LEGACY_WRITE_META: Record<string, WriteToolMeta> = {
  create_calendar_event: { label: "Add calendar event", summarize: ({ v }) => `Add “${v("title")}” to the calendar${v("date") ? ` on ${v("date")}` : ""}` },
  create_client: { label: "Create client", summarize: ({ v, who }) => `Create client “${[v("firstName"), v("lastName")].filter(Boolean).join(" ") || who}”` },
  create_appointment: {
    label: "Book appointment",
    summarize: ({ v, who, input }) => {
      const list = (Array.isArray(input.treatments) ? input.treatments : input.treatments != null ? [input.treatments] : []).map((t) => String(t).trim()).filter(Boolean);
      const names = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "";
      const pay = input.usePackage === false
        ? `, ${paidWords(v("paymentMethod"))} ${v("priceEur") ? `(€${v("priceEur")})` : "(list price)"}`
        : ", using 1 prepaid session";
      return [
        `Book ${who || "an appointment"}`,
        names ? ` for ${names}` : "",
        v("date") ? ` on ${v("date")}` : "",
        v("startTime") ? ` at ${v("startTime")}` : "",
        pay,
      ].join("");
    },
  },
  log_payment: { label: "Log payment", summarize: ({ v, who }) => `Log a payment${v("amountEur") ? ` of €${v("amountEur")}` : ""}${who ? ` for ${who}` : ""}` },
  send_client_email: { label: "Send email", summarize: ({ v, who }) => `Send an email to ${who || "a client"}${v("subject") ? ` — “${v("subject")}”` : ""}` },
  add_food: { label: "Add food to library", summarize: ({ v }) => `Add food “${v("name")}” to the library` },
  create_nutrition_plan: { label: "Create nutrition plan", summarize: ({ v }) => `Create nutrition plan “${v("title")}”` },
  add_exercise: { label: "Add exercise to library", summarize: ({ v }) => `Add exercise “${v("name")}” to the library` },
  create_workout_program: { label: "Create workout program", summarize: ({ v }) => `Create workout program “${v("title")}”` },
  assign_nutrition_plan: { label: "Assign nutrition plan", summarize: ({ v, who }) => `Assign nutrition plan “${v("planTitle")}” to ${who || "a client"}` },
  assign_workout_program: { label: "Assign workout program", summarize: ({ v, who }) => `Assign workout program “${v("programTitle") || v("title")}” to ${who || "a client"}` },
  // The schema sends firstName/lastName (not clientName): show the person's name.
  create_lead: { label: "Create lead", summarize: ({ v, who }) => `Create lead ${[v("firstName"), v("lastName")].filter(Boolean).join(" ") || who}`.trim() },
  assign_membership: { label: "Assign membership", summarize: ({ v, who }) => `Give ${who || "a client"} the ${v("planName") || "membership"}` },
  create_class: { label: "Create class", summarize: ({ v }) => `Create a class${v("name") ? ` “${v("name")}”` : ""}` },
  book_client_into_class: { label: "Book into class", summarize: ({ who }) => `Book ${who || "a client"} into a class` },
  update_client: { label: "Update client", summarize: ({ who }) => `Update client ${who || "details"}` },
  cancel_appointment: { label: "Cancel appointment", summarize: ({ v, who }) => `Cancel the appointment${who ? ` for ${who}` : ""}${v("date") ? ` on ${v("date")}` : ""}` },
  reschedule_appointment: { label: "Reschedule appointment", summarize: ({ v, who }) => `Reschedule ${who ? `${who}'s` : "an"} appointment${v("date") ? ` to ${v("date")}` : ""}` },
  cancel_class: { label: "Cancel class", summarize: ({ v }) => `Cancel a class${v("date") ? ` on ${v("date")}` : ""}` },
  cancel_booking: { label: "Cancel booking", summarize: ({ who }) => `Cancel ${who ? `${who}'s` : "a"} booking` },
  cancel_membership: { label: "Cancel membership", summarize: ({ who }) => `Cancel ${who ? `${who}'s` : "a"} membership` },
  assign_package: {
    label: "Assign package",
    summarize: ({ v, who }) => {
      const pkg = v("packageName") || "package";
      const method = v("paymentMethod");
      // A clinic sells the package and records the sale; a gym just gives the session package.
      if (method && packageSaleMode() !== "timetable") {
        const price = packageTemplatePrice(pkg);
        return `Sell ${pkg} to ${who || "a client"} and record the sale (${methodName(method)}${price != null ? `, ${eur(price)}` : ""})`;
      }
      return `Give ${who || "a client"} the ${pkg}`;
    },
  },
  create_form: { label: "Create form", summarize: ({ v }) => `Create a form${v("title") ? ` “${v("title")}”` : ""}` },
  upload_invoices_to_drive: { label: "Upload invoices to Google Drive", summarize: () => "Upload the invoices to your Google Drive" },

  // Sales agent (Task 7): WhatsApp send + lead-mutating tools — never
  // auto-execute; deferred to the Approve card like every other write above.
  // The 3 read tools (list_leads, get_lead_health, draft_lead_reply) are absent.
  send_whatsapp: { label: "Send WhatsApp", summarize: ({ v, who }) => `Send a WhatsApp to ${who || `lead #${v("leadId") || "?"}`}${v("text") ? ` — “${v("text")}”` : ""}` },
  reply_to_google_review: { label: "Reply to Google review", summarize: ({ v }) => `Post a public reply on Google${v("reviewer") ? ` to ${v("reviewer")}'s review` : ` to review #${v("reviewId") || "?"}`}${v("text") ? ` — “${v("text").slice(0, 120)}”` : ""}` },
  send_dm_reply: { label: "Send DM reply", summarize: ({ v }) => `Reply on Messenger/Instagram to ${v("contactType") || "contact"} #${v("contactId") || "?"}${v("text") ? ` — “${v("text")}”` : ""}` },
  set_lead_stage: { label: "Change lead stage", summarize: ({ v, who }) => `Move ${who || `lead #${v("leadId") || "?"}`} to "${v("stage") || "a new stage"}"` },
  log_lead_touch: { label: "Log lead touch", summarize: ({ v, who }) => `Log a touch for ${who || `lead #${v("leadId") || "?"}`}` },
  // Booking writes an appointment and converts the lead to a client, so it is
  // gated like any other write. Its partner `offer_slots` is READ-ONLY and is
  // deliberately absent from this map — the agent must be free to check the
  // diary without an approval round-trip, or it cannot hold a conversation.
  book_consultation: {
    label: "Book consultation",
    summarize: ({ v, who }) =>
      `Book ${who || `lead #${v("leadId") || "?"}`} in for ${v("date") || "a date"} at ${v("startTime") || "a time"}`,
  },

  // Marketing agent (Marketing Task 1): persisting a draft is low-stakes, but
  // publishing pushes to the LIVE public site — both gated. The 3 read tools
  // (list_blog_posts, draft_blog_post, draft_carousel) are absent and run freely.
  save_blog_post: { label: "Save blog post draft", summarize: ({ v }) => `Save blog post "${v("title") || "Untitled"}" as a draft` },
  publish_blog_post: { label: "Publish blog post", summarize: ({ v }) => `Publish blog post ${v("title") ? `"${v("title")}"` : `#${v("postId") || "?"}`} to the live site` },

  // Marketing agent (Campaign Engine Slice 1): persist campaign + approve asset
  // + launch, all gated. The 2 read tools (plan_campaign, draft_campaign_asset)
  // are absent — draft_campaign_asset DOES persist a "drafted" row, but never
  // beyond that until approve_campaign_asset (see tools.campaign.ts for why
  // that's still a READ).
  create_campaign: { label: "Create campaign", summarize: ({ v, input }) => { const assetCount = Array.isArray(input.assets) ? input.assets.length : 0; return `Create campaign "${v("name") || "Untitled"}"${assetCount ? ` and ${assetCount} asset${assetCount === 1 ? "" : "s"}` : ""}`; } },
  approve_campaign_asset: { label: "Approve campaign asset", summarize: ({ v }) => { const assetLabel = v("assetTitle") || `asset #${v("assetId") || "?"}`; return `Approve the ${assetLabel}${v("campaignName") ? ` for "${v("campaignName")}"` : ""}`; } },
  launch_campaign: { label: "Launch campaign", summarize: ({ v }) => `Launch ${v("campaignName") ? `"${v("campaignName")}"` : `campaign #${v("campaignId") || "?"}`}` },

  // Social posts from the chat (tools.posts.ts): creating a design in Content
  // Studio spends AI budget and leaves a row the operator will see, so it is
  // gated. The 2 read tools (list_social_posts, export_social_posts) are
  // absent — the export only bundles renders that already exist.
  create_social_post: { label: "Create social post", summarize: ({ v }) => `Create the post "${v("name") || v("topic") || "Untitled"}" in Content Studio${v("slideCount") ? ` (${v("slideCount")} slides)` : ""}` },

  // Scheduling (tools.schedule.ts): booking a post or a send commits the
  // business to a time, and cancelling undoes a commitment, so all three are
  // gated. list_schedule is a read.
  schedule_social_post: { label: "Schedule social post", summarize: ({ v }) => { const when = parseWhen(v("when")); return `Schedule ${v("name") ? `"${v("name")}"` : `post #${v("postId") || "?"}`} to go out${when ? ` on ${formatDublin(when.getTime())}` : " on social"}`; } },
  publish_social_post: { label: "Publish social post now", summarize: ({ v }) => `Post ${v("name") ? `"${v("name")}"` : `design #${v("postId") || "?"}`} to social now` },
  schedule_email_campaign: { label: "Schedule email send", summarize: ({ v }) => { const when = parseWhen(v("when")); return `Send ${v("name") ? `"${v("name")}"` : `email campaign #${v("emailCampaignId") || "?"}`}${when ? ` on ${formatDublin(when.getTime())}` : " at the scheduled time"}`; } },
  edit_website_text: { label: "Edit website text", summarize: ({ v }) => `Change wording on ${v("path") || "a page"}: "${(v("find") || "").slice(0, 40)}" -> "${(v("replace") || "").slice(0, 40)}"` },
  replace_website_image: { label: "Replace website image", summarize: ({ v }) => `Replace an image on ${v("path") || "a page"} with ${v("source") === "content-studio" ? "Content Studio" : "website"} image #${v("imageId") || "?"}` },
  // A new page is a copy of an existing one with text/image swaps (never
  // model-authored markup) and is created unpublished; publishing it is the
  // separate, also-gated step that puts it in front of the public.
  create_website_page: { label: "Create website page", summarize: ({ v, input }) => { const n = Array.isArray(input.textChanges) ? input.textChanges.length : 0; const m = Array.isArray(input.imageChanges) ? input.imageChanges.length : 0; return `Create the page ${v("path") || "(new page)"}${v("title") ? ` "${v("title")}"` : ""} as an unpublished copy of ${v("copyFrom") || "an existing page"}${n ? `, ${n} wording change${n === 1 ? "" : "s"}` : ""}${m ? `, ${m} new image${m === 1 ? "" : "s"}` : ""}`; } },
  publish_website_page: { label: "Publish website page", summarize: ({ v }) => `Put ${v("path") || "a page"} live on the website` },
  schedule_blog_post: { label: "Schedule blog post", summarize: ({ v }) => { const when = parseWhen(v("when")); return `Put blog post #${v("postId") || "?"} live${when ? ` on ${formatDublin(when.getTime())}` : " at the scheduled time"}`; } },
  // Ads manager (tools.ads.ts): saving a draft leaves a row; launching,
  // resuming and budget changes spend the business's own ad money. The 3
  // reads (list_ad_campaigns, search_ad_audience, get_ad_results) are absent.
  draft_ad_campaign: { label: "Save ad campaign draft", summarize: ({ v, input }) => { const spec = (input.spec ?? {}) as { name?: string; objective?: string; platforms?: string; adSets?: Array<{ dailyBudget?: number }>; campaignBudget?: number | null }; const total = Number(spec.campaignBudget) > 0 ? Number(spec.campaignBudget) : (spec.adSets ?? []).reduce((s, a) => s + (Number(a.dailyBudget) || 0), 0); const where = spec.platforms === "facebook" ? ", Facebook only" : spec.platforms === "instagram" ? ", Instagram only" : spec.objective ? ", Facebook and Instagram" : ""; return `Save the ad campaign draft ${spec.name ? `"${spec.name}"` : v("campaignId") ? `#${v("campaignId")}` : "(untitled)"}${spec.objective ? ` (${spec.objective})` : ""}${where}${total ? `, ${total} a day once launched` : ""}`; } },
  launch_ad_campaign: { label: "Launch ad campaign", summarize: ({ v }) => `Launch ad campaign #${v("campaignId") || "?"} on Meta (starts spending)` },
  set_ad_campaign_status: { label: "Change ad campaign status", summarize: ({ v }) => `${v("status") === "active" ? "Resume (starts spending)" : v("status") === "archived" ? "Archive" : "Pause"} ad campaign #${v("campaignId") || "?"}` },
  set_ad_budget: { label: "Change ad budget", summarize: ({ v }) => `Set ad set ${Number(v("adSetIndex") || 0) + 1} of ad campaign #${v("campaignId") || "?"} to ${v("dailyBudget") || "?"} a day` },
  create_ad: { label: "Make a new ad", summarize: ({ v }) => `Make a new image ad in Content Studio${v("versions") ? ` with ${v("versions")} versions` : ""}${v("goal") ? ` (${v("goal")})` : ""}${v("offer") ? `: ${String(v("offer")).slice(0, 80)}` : ""}` },
  add_ad_to_campaign: { label: "Add an ad to a campaign", summarize: ({ v, input }) => { const ad = (input.ad ?? {}) as { name?: string }; return `Add the ad ${ad.name ? `"${ad.name}"` : "(unnamed)"} to ad set ${Number(v("adSetIndex") || 0) + 1} of ad campaign #${v("campaignId") || "?"} (on a live campaign it runs once Meta approves it)`; } },
  // A library video into any ad set by Meta id (Ads Manager campaigns too): live at once, spends once Meta approves it.
  add_video_ad_to_ad_set: { label: "Add a video ad", summarize: ({ v }) => { const set = v("adSetName") ? `"${v("adSetName")}"` : `#${v("adSetId") || "?"}`; const from = v("copyFromAdName") ? `"${v("copyFromAdName")}"` : v("copyFromAdId") ? `#${v("copyFromAdId")}` : ""; return `Add video ad ${v("name") ? `"${v("name")}"` : "(unnamed)"} to ad set ${set}${from ? ` (copies link, button and text from ${from})` : ""}; it runs once Meta approves it and spends from that ad set's budget`; } },
  set_ad_placements: { label: "Change where ads show", summarize: ({ v }) => `Show ad campaign #${v("campaignId") || "?"} on ${v("platforms") === "facebook" ? "Facebook only" : v("platforms") === "instagram" ? "Instagram only" : v("platforms") === "both" ? "Facebook and Instagram" : "?"}` },
  set_ads_status: { label: "Change ads on Meta", summarize: ({ v, input }) => { const ids = Array.isArray(input.ids) ? input.ids : []; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const level = v("level"); const noun = level === "ad_set" ? "ad set" : level === "campaign" ? "campaign" : "ad"; const n = ids.length; const verb = v("status") === "active" ? "Resume (starts spending)" : v("status") === "deleted" ? "Delete (cannot be undone)" : "Pause"; const list = names.length ? `: ${names.slice(0, 6).map((x: string) => `"${x}"`).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}` : ""; return `${verb} ${n} ${noun}${n === 1 ? "" : "s"} on Meta${list}`; } },
  set_ad_end_date: { label: "Change ad end date", summarize: ({ v, input }) => { const n = Array.isArray(input.adSetIds) ? input.adSetIds.length : 0; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const when = parseWhen(v("endAt")); return `End ${n} ad set${n === 1 ? "" : "s"}${names.length ? ` (${names.slice(0, 4).map((x: string) => `"${x}"`).join(", ")}${names.length > 4 ? " and more" : ""})` : ""} on ${when ? formatDublin(when.getTime()) : v("endAt") || "?"}`; } },
  set_ad_set_conversion_event: { label: "Change what ad sets optimise for", summarize: ({ v, input }) => { const n = Array.isArray(input.adSetIds) ? input.adSetIds.length : 0; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const ev = String(v("event") || ""); const to = isAdSetOptimisation(ev) ? AD_SET_OPTIMISATION_LABEL[ev] : ev || "?"; const list = names.length ? `: ${names.slice(0, 6).map((x: string) => `"${x}"`).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}` : ""; return `Change what ${n} ad set${n === 1 ? "" : "s"} optimise${n === 1 ? "s" : ""} for to ${to}${list} (Meta re-learns; budgets and ads unchanged)`; } },
  link_ad_campaign: { label: "Link Meta campaign to a campaign", summarize: ({ v, input }) => { const meta = v("metaCampaignName") ? `"${v("metaCampaignName")}"` : `#${v("metaCampaignId") || "?"}`; const camp = v("campaignName") ? `"${v("campaignName")}"` : `campaign #${v("campaignId") || "?"}`; return input.unlink === true || input.campaignId === null ? `Unlink Meta campaign ${meta} from its campaign` : `Link Meta campaign ${meta} to ${camp} so its leads and spend show there`; } },
  set_offer_sale_dates: { label: "Change sale dates", summarize: ({ v }) => { const parts: string[] = []; const end = parseWhen(v("saleEndsAt")); const start = parseWhen(v("saleStartsAt")); if (start) parts.push(`starts ${formatDublin(start.getTime())}`); if (end) parts.push(`ends ${formatDublin(end.getTime())}`); if (v("useByDate")) parts.push(`use by ${v("useByDate")}`); return `Change the sale on campaign #${v("campaignId") || "?"}: ${parts.join(", ") || "?"}`; } },
  set_offers_on_sale: { label: "Offers on or off sale", summarize: ({ v, input }) => `${input.onSale === true ? "Put" : "Take"} every offer on campaign #${v("campaignId") || "?"} ${input.onSale === true ? "on sale" : "off sale"}` },
  cancel_scheduled_item: { label: "Cancel scheduled item", summarize: ({ v }) => `Cancel the scheduled ${v("kind") || "item"}${v("name") ? ` "${v("name")}"` : ""}` },

  // Operations agent (Operations Task 1): WhatsApp send to a CLIENT (distinct
  // from the sales agent's lead-scoped send_whatsapp above) — gated. The 2 read
  // tools (list_no_shows, list_lapsed_members) are absent and run freely.
  send_client_whatsapp: { label: "Send WhatsApp", summarize: ({ v, who }) => `Send a WhatsApp to ${who || `client #${v("clientId") || "?"}`}${v("text") ? ` — “${v("text")}”` : ""}` },

  // Receipts (lib/receipts): emails one receipt PDF to the client. The read
  // tool list_client_receipts is absent and runs freely.
  email_receipt: { label: "Email receipt", summarize: ({ v, who }) => `Email receipt${v("receiptNumber") ? ` ${v("receiptNumber")}` : ""} to ${who || "the client"}` },

  // Treatments (tools.therapies.ts): changes several treatments at once; the
  // card names them and lists each change. `freeze` pins the matched
  // treatments and their values; approval refuses if they changed.
  update_therapies: { label: "Change treatments", summarize: ({ input }) => summarizeUpdateTherapies(input), freeze: freezeUpdateTherapies },
};

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const eur = (n: number) => `€${n.toFixed(2)}`;

// `fenceUntrusted`/`tdb` now come from `@/lib/agents/toolKit` (imported at
// the top of this file) — see that module for their doc comments.

function clientName(row: { firstName: string; lastName: string }) {
  return `${row.firstName} ${row.lastName}`.trim();
}

// ─── Tool schemas (what the model sees) ──────────────────────────────────────

const LEGACY_TOOLS: Anthropic.Tool[] = [
  {
    name: "business_overview",
    description:
      "A snapshot of the whole business right now: client count, upcoming appointments (next 7 days), revenue so far this month, unread emails, and recent inbound WhatsApp. Use this first when asked for a general 'breakdown' or 'what's important'.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_recent_messages",
    description:
      "List recent messages across channels (email, WhatsApp, Messenger, Instagram, SMS) within the last N days, newest first. Each message says its channel. Use for 'what came in today / this week', triage, and spotting what needs a reply.",
    input_schema: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Look-back window in days (default 7)." },
        channel: { type: "string", enum: ["all", "email", "whatsapp", "messenger", "instagram", "sms"], description: "Filter by channel (default all)." },
      },
    },
  },
  {
    name: "search_messages",
    description:
      "Full-text search across emails and every chat message (WhatsApp, Messenger, Instagram, SMS) from clients, leads and Inbox contacts, for a keyword or phrase (e.g. a person, company, or topic). Each match says its channel.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search text." },
        days: { type: "integer", description: "Look-back window in days (default 120)." },
      },
      required: ["query"],
    },
  },
  {
    name: "list_invoices",
    description:
      "Find invoice / receipt / bill emails (with attachments) in the connected Gmail over the last N months. Returns sender, subject, date and attachment filenames. Use to answer 'what invoices came in / are due'.",
    input_schema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
  },
  {
    name: "bundle_invoices",
    description:
      "Collect the PDF attachments from invoice/receipt/bill emails over the last N months into a single ZIP the user can download to their computer. Returns a download link. Use when asked to 'pull/download all invoices'.",
    input_schema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
  },
  {
    name: "upload_invoices_to_drive",
    description:
      "Collect invoice/receipt PDF emails over the last N months and upload them to the tenant's connected Google Drive (into a ClientFlow folder). Returns a Drive link. Use when the user asks to save/upload invoices to Google Drive.",
    input_schema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
  },
  {
    name: "financial_summary",
    description:
      "The business's OWN money received over the last N months: cash, card and bank transfer payments plus gift vouchers sold (voucher_sale), totals by month and by method. Voucher and package redemptions are listed apart and not counted. This is money taken in, not supplier invoices.",
    input_schema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
      },
    },
  },
  {
    name: "list_appointments",
    description: "Upcoming appointments/bookings in the next N days with client names.",
    input_schema: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Look-ahead window in days (default 7)." },
      },
    },
  },
  {
    name: "get_client",
    description:
      "Look up a client by name or phone number and return their contact details, recent payments, upcoming appointments, the prepaid sessions they have left to book, and the gift vouchers they can use (linked to them, or bought for their phone number).",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "Full or partial client name, or their phone number in any format." } },
      required: ["name"],
    },
  },
  {
    name: "find_gift_vouchers",
    description:
      "Find gift vouchers by code, name, email or phone number (any format: 087 123 4567, +353871234567). Returns each voucher's code, who it is for and from with their phone numbers, what is left, its status, expiry, and how an online gift was delivered (email, WhatsApp or to the buyer).",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "A voucher code, a name, an email or a phone number." } },
      required: ["query"],
    },
  },
  {
    name: "get_client_nutrition",
    description:
      "What a member has eaten, from the meals they log in the client app (photo or typed in): each day's calories, protein, carbs and fat, every meal with its foods and weights, how many days they logged, their averages, and how many days they hit their target (calories within 10%, protein 90% or more). The target comes from the goal they picked in the app or their assigned nutrition plan. Use for questions like \"how has Aoife eaten this week\" or \"did Sean hit his protein\".",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string", description: "Full or partial client name." },
        days: { type: "integer", description: "How many days back from today, including today (default 7, max 31)." },
      },
      required: ["clientName"],
    },
  },

  // ── Actions (create / send). Confirm intent before calling these. ──────────
  {
    name: "create_calendar_event",
    description:
      "Add an event to the general Calendar (meetings, reminders, admin — NOT client bookings). Confirm the details with the user before creating.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h). Omit for all-day." },
        endTime: { type: "string", description: "HH:mm (24h), optional." },
        allDay: { type: "boolean" },
        location: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title", "date"],
    },
  },
  {
    name: "create_client",
    description: "Create a new client record. Confirm the details first.",
    input_schema: {
      type: "object",
      properties: {
        firstName: { type: "string" },
        lastName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
      },
      required: ["firstName", "lastName"],
    },
  },
  {
    name: "create_appointment",
    description:
      "Book a 1:1 appointment for an existing client (appointments-mode accounts only), the same way the booking screen does. The treatments set the length. By default one of the client's prepaid sessions for the treatment pays (get_client lists them). If the client has none for it, set usePackage to false: it is then paid at the treatment's list price, or priceEur. Some treatments only start at set times (a start pattern, e.g. every 20 minutes from :10): if a time is refused for that, offer the client the nearest times named in the error. Confirm the client, treatment, date and time first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        treatments: {
          type: "array",
          items: { type: "string" },
          description: "The treatments, by name or id (from the treatment list). A prepaid session pays for one treatment.",
        },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h)" },
        usePackage: { type: "boolean", description: "Pay with one of the client's prepaid sessions for the treatment (default true)." },
        priceEur: { type: "number", description: "Only with usePackage false: the price, if not the list price." },
        paymentMethod: { type: "string", enum: ["cash", "card", "bank_transfer"], description: "Only with usePackage false (default cash)." },
        notes: { type: "string" },
      },
      required: ["clientName", "treatments", "date", "startTime"],
    },
  },
  {
    name: "log_payment",
    description: "Record a payment taken from a client. Confirm the amount and method first. Selling a package with assign_package already records its payment; do not also log_payment for it.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        amountEur: { type: "number" },
        method: { type: "string", enum: ["cash", "card", "voucher", "bank_transfer", "package"] },
      },
      required: ["clientName", "amountEur"],
    },
  },
  {
    name: "list_client_receipts",
    description:
      "A client's payment history with receipt numbers, newest first: each cash, card or bank transfer payment, online purchase and gift voucher they bought, with what it was for, how it was paid, the amount and whether it was refunded. Payments made with a gift voucher or a prepaid package have no receipt (the money was received when the voucher or package was sold). Optional year (e.g. 2026) for one calendar year. Call it before email_receipt.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        year: { type: "number", description: "One calendar year, e.g. 2026. Leave out for all years." },
      },
      required: ["clientName"],
    },
  },
  {
    name: "email_receipt",
    description:
      "Email one of a client's receipts to them as a PDF, to the email on file. Take the receipt number from list_client_receipts. Needs the operator's approval.",
    input_schema: {
      type: "object",
      properties: {
        receiptNumber: { type: "string", description: "The receipt number, e.g. R-000123." },
        clientName: { type: "string" },
      },
      required: ["receiptNumber", "clientName"],
    },
  },
  {
    name: "send_client_email",
    description:
      "Send an email to a client from the business's connected sender. ONLY call this when the user has explicitly asked to SEND (not just draft). Show them the subject + body first and get a clear go-ahead.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        subject: { type: "string" },
        body: { type: "string", description: "Plain text; it's wrapped in the business's branded template." },
      },
      required: ["clientName", "subject", "body"],
    },
  },

  // ── Coaching content (nutrition + workout) ────────────────────────────────
  {
    name: "add_food",
    description:
      "Add a food to the Food Library (reusable across nutrition plans). Give macros per serving. Estimate sensible values if the user doesn't give exact numbers.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string", description: "e.g. Protein, Carbs, Veg, Dairy, Fruit" },
        servingSize: { type: "number", description: "Serving amount (default 100)." },
        servingUnit: { type: "string", description: "e.g. g, ml, piece (default g)." },
        calories: { type: "number" },
        protein: { type: "number", description: "grams" },
        carbs: { type: "number", description: "grams" },
        fat: { type: "number", description: "grams" },
      },
      required: ["name"],
    },
  },
  {
    name: "create_nutrition_plan",
    description:
      "Build a full nutrition plan (days → meals → foods). Generate complete, realistic meals with per-food macros; meal and day totals are calculated automatically. Use when asked to build/create a meal or nutrition plan.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        tags: { type: "string", description: "Comma-separated, e.g. 'Fat loss, High protein'." },
        notes: { type: "string" },
        days: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "e.g. 'Day 1' or 'Training day'." },
              notes: { type: "string" },
              meals: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string", description: "e.g. Breakfast, Lunch, Snack." },
                    foods: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          name: { type: "string" },
                          quantity: { type: "number" },
                          unit: { type: "string" },
                          calories: { type: "number" },
                          protein: { type: "number", description: "grams" },
                          carbs: { type: "number", description: "grams" },
                          fat: { type: "number", description: "grams" },
                        },
                        required: ["name"],
                      },
                    },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["name", "meals"],
          },
        },
      },
      required: ["title", "days"],
    },
  },
  {
    name: "add_exercise",
    description: "Add an exercise to the Exercise Library (reusable across workout programs).",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string", description: "Movement/primary group, e.g. Chest, Legs, Pull." },
        muscleGroups: { type: "string", description: "Comma-separated worked muscles." },
        equipment: { type: "string" },
        instructions: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "create_workout_program",
    description:
      "Build a full workout program (days → exercises, each with sets/reps/rest). Generate a complete, sensible plan. Use when asked to build/create a workout or training programme. To copy a coach's program from an attached spreadsheet, call draft_program_from_file instead.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        tags: { type: "string" },
        summary: { type: "string", description: "Short overview of the programme." },
        days: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "e.g. 'Day 1 – Push'." },
              week: { type: "number", description: "1-based week number; omit for a one-week program" },
              instructions: { type: "string" },
              exercises: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    section: { type: "string", enum: ["warmup", "workout", "cooldown"] },
                    sets: { type: "number" },
                    reps: { type: "string", description: "Free text: '12', '8-10', 'AMRAP', '40 seconds'." },
                    restSeconds: { type: "number" },
                    notes: { type: "string" },
                    muscleGroups: { type: "string" },
                    joined: { type: "boolean", description: "true = done back to back with the exercise before it (superset or circuit, same section). The group's rest goes on its last exercise." },
                    load: { type: "string", description: "Target load as written: '70%', 'RPE 8', '60 kg'" },
                    exerciseId: { type: "number", description: "Optional: the exercise library id, when known." },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["name", "exercises"],
          },
        },
      },
      required: ["title", "days"],
    },
  },
  {
    name: "assign_nutrition_plan",
    description: "Assign an existing nutrition plan (from the library) to a client so it shows in their app.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planTitle: { type: "string", description: "Title of an existing nutrition plan." },
      },
      required: ["clientName", "planTitle"],
    },
  },
  {
    name: "assign_workout_program",
    description: "Assign an existing workout program (from the library) to a client so it shows in their app.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        programTitle: { type: "string", description: "Title of an existing workout program." },
      },
      required: ["clientName", "programTitle"],
    },
  },
  {
    name: "create_lead",
    description: "Add a new lead (prospective client) to the pipeline.",
    input_schema: {
      type: "object",
      properties: {
        firstName: { type: "string" },
        lastName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        source: { type: "string", description: "Where they came from, e.g. Instagram, referral, walk-in (default 'manual')." },
        notes: { type: "string" },
      },
      required: ["firstName"],
    },
  },
  {
    name: "assign_membership",
    description: "Give a client a membership from the plan catalogue, as the Memberships screen does: it sets the next billing date and refuses a second active copy of the same plan.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planName: { type: "string", description: "Name of an existing membership plan." },
        startDate: { type: "string", description: "YYYY-MM-DD (defaults to today)." },
      },
      required: ["clientName", "planName"],
    },
  },
  {
    name: "list_classes",
    description: "List upcoming timetable classes in the next N days with how many spots are booked/left. Use before booking someone in.",
    input_schema: {
      type: "object",
      properties: { days: { type: "integer", description: "Look-ahead window (default 14)." } },
    },
  },
  {
    name: "create_class",
    description: "Create a one-off timetable class/session on a given date and time.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h)" },
        durationMin: { type: "number", description: "Length in minutes (default 60)." },
        capacity: { type: "number", description: "Max attendees (default 12)." },
        instructor: { type: "string" },
        location: { type: "string" },
        description: { type: "string" },
      },
      required: ["name", "date", "startTime"],
    },
  },
  {
    name: "book_client_into_class",
    description: "Book a client into a specific timetable class (by class name + date, and time if there are several that day).",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — needed only if multiple same-named classes that day." },
      },
      required: ["clientName", "className", "date"],
    },
  },

  // ── Fix / cancel (reversible status changes — confirm before calling). ─────
  {
    name: "update_client",
    description: "Update a client's contact details (email / phone / name). Confirm the change first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        firstName: { type: "string" },
        lastName: { type: "string" },
      },
      required: ["clientName"],
    },
  },
  {
    name: "cancel_appointment",
    description: "Cancel a client's appointment (marks it cancelled). Confirm first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD of the appointment." },
        startTime: { type: "string", description: "HH:mm — only if they have more than one that day." },
      },
      required: ["clientName", "date"],
    },
  },
  {
    name: "reschedule_appointment",
    description:
      "Move a client's appointment to a new date and/or time (duration is preserved). Some treatments only start at set times (a start pattern): if a new time is refused for that, offer the nearest times named in the error. Confirm first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        date: { type: "string", description: "Current date YYYY-MM-DD." },
        startTime: { type: "string", description: "Current HH:mm — only if more than one that day." },
        newDate: { type: "string", description: "New date YYYY-MM-DD (optional)." },
        newStartTime: { type: "string", description: "New HH:mm (optional)." },
      },
      required: ["clientName", "date"],
    },
  },
  {
    name: "cancel_class",
    description: "Cancel a timetable class/session (marks it cancelled for everyone). Confirm first.",
    input_schema: {
      type: "object",
      properties: {
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — only if several that day." },
      },
      required: ["className", "date"],
    },
  },
  {
    name: "cancel_booking",
    description: "Cancel one client's booking in a class (frees their spot; the class still runs). Confirm first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — only if several that day." },
      },
      required: ["clientName", "className", "date"],
    },
  },
  {
    name: "cancel_membership",
    description: "Cancel a client's active membership (marks it cancelled). Confirm first.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planName: { type: "string", description: "Only needed if they have more than one active membership." },
      },
      required: ["clientName"],
    },
  },
  {
    name: "assign_package",
    description:
      "Give a client a package from the catalogue, as the Packages screen does. On an appointments (clinic) account it sells them prepaid sessions of one treatment from a package template, with an expiry date, and records the sale as a payment of the package price, so paymentMethod is required there. Selling a package with assign_package already records the payment; do not also call log_payment for it. On a timetable (gym) account it gives them a session package, with its end date and activation from the plan, and takes no payment method.",
    input_schema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        packageName: { type: "string", description: "Name of an existing package (template or plan)." },
        paymentMethod: { type: "string", enum: ["cash", "card", "bank_transfer"], description: "Clinic accounts only (required there): how the package was paid for. Leave out on timetable accounts." },
      },
      required: ["clientName", "packageName"],
    },
  },
  {
    name: "create_form",
    description:
      "Build a form for the Forms section. Types: initial (questionnaire), checkin, habits, contact, terms. For questionnaire-style forms, GENERATE sensible questions yourself. For 'terms', put the policy text in `content`.",
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["initial", "checkin", "habits", "contact", "terms"] },
        title: { type: "string" },
        content: { type: "string", description: "Body text (for 'terms' forms)." },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              fieldType: { type: "string", enum: ["short", "long", "number", "dropdown", "photo", "video", "metric"] },
              options: { type: "string", description: "Comma-separated choices (for dropdown)." },
              required: { type: "boolean" },
            },
            required: ["label"],
          },
        },
      },
      required: ["type", "title"],
    },
  },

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

  // ── Business map: four read tools over people, bookings, classes, memberships,
  // packages, orders and messages. Offered only where adonis_map is on
  // (lib/agents/chatAgent.ts); read-only, so never in WRITE_TOOLS. ──
  ...MAP_TOOLS,
];


// ─── Adapter (transitional): the legacy structures above as tool definitions ──

const LEGACY_CATEGORY = new Map<string, ToolCategoryKey>(
  LEGACY_TOOL_CATEGORIES.flatMap((c) => c.tools.map((t) => [t, c.key as ToolCategoryKey] as const)),
);
const LEGACY_APPT_ONLY = new Set(["create_appointment", "cancel_appointment", "reschedule_appointment"]);
const LEGACY_TIMETABLE_ONLY = new Set(["create_class", "list_classes", "book_client_into_class", "cancel_class", "cancel_booking"]);

function legacyDefinition(t: Anthropic.Tool): ToolDefinition {
  const meta = LEGACY_WRITE_META[t.name];
  return defineTool({
    name: t.name,
    description: t.description ?? "",
    inputSchema: t.input_schema,
    category: LEGACY_CATEGORY.get(t.name) ?? "general",
    stepLabel: Object.hasOwn(LEGACY_STEP_LABELS, t.name) ? LEGACY_STEP_LABELS[t.name] : undefined,
    modes: LEGACY_APPT_ONLY.has(t.name)
      ? { scheduling: "appointments" }
      : LEGACY_TIMETABLE_ONLY.has(t.name)
        ? { scheduling: "timetable" }
        : t.name === "upload_invoices_to_drive"
          ? { needsDrive: true }
          : undefined,
    write: meta
      ? { label: meta.label, summarize: meta.summarize, freeze: meta.freeze, chatOnly: LEGACY_CHAT_ONLY.has(t.name) ? true : undefined }
      : undefined,
    run: (ctx, input) => legacyExecute(t.name, input, ctx),
  });
}

// ─── The registry ────────────────────────────────────────────────────────────

/** Every Adonis tool, in the order the model is offered them. */
export const TOOL_DEFINITIONS: readonly ToolDefinition[] = LEGACY_TOOLS.map(legacyDefinition);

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

// ─── Executors ───────────────────────────────────────────────────────────────

async function legacyExecute(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    switch (name) {
      case "business_overview":
        return { text: businessOverview(ctx) };
      case "list_recent_messages":
        return { text: listRecentMessages(ctx, Number(input.days) || 7, String(input.channel || "all")) };
      case "search_messages":
        return { text: searchMessages(ctx, String(input.query || ""), Number(input.days) || 120) };
      case "list_invoices":
        return { text: await listInvoices(ctx, Number(input.months) || 3, input.query ? String(input.query) : "") };
      case "bundle_invoices":
        return await bundleInvoices(ctx, Number(input.months) || 3, input.query ? String(input.query) : "");
      case "upload_invoices_to_drive":
        return await uploadInvoicesToDrive(ctx, Number(input.months) || 3, input.query ? String(input.query) : "");
      case "financial_summary":
        return { text: financialSummary(ctx, Number(input.months) || 3) };
      case "list_appointments":
        return { text: listAppointments(ctx, Number(input.days) || 7) };
      case "get_client":
        return { text: getClient(ctx, String(input.name || "")) };
      case "find_gift_vouchers":
        return { text: findGiftVouchers(ctx, String(input.query || "")) };
      case "get_client_nutrition":
        return { text: getClientNutrition(ctx, input) };
      case "create_calendar_event":
        return { text: createCalendarEvent(ctx, input) };
      case "create_client":
        return { text: await createClientRecord(ctx, input) };
      case "create_appointment":
        return { text: await createAppointment(ctx, input) };
      case "log_payment":
        return { text: await logPayment(ctx, input) };
      case "list_client_receipts":
        return { text: listClientReceiptsTool(ctx, input) };
      case "email_receipt":
        return { text: await emailReceiptTool(ctx, input) };
      case "send_client_email":
        return await sendClientEmailTool(ctx, input);
      case "add_food":
        return { text: addFood(ctx, input) };
      case "create_nutrition_plan":
        return { text: createNutritionPlan(ctx, input) };
      case "add_exercise":
        return { text: addExercise(ctx, input) };
      case "create_workout_program":
        return { text: createWorkoutProgram(ctx, input) };
      case "assign_nutrition_plan":
        return { text: await assignNutritionPlan(ctx, input) };
      case "assign_workout_program":
        return { text: await assignWorkoutProgram(ctx, input) };
      case "create_lead":
        return { text: await createLead(ctx, input) };
      case "assign_membership":
        return { text: await assignMembership(ctx, input) };
      case "list_classes":
        return { text: listClasses(ctx, Number(input.days) || 14) };
      case "create_class":
        return { text: createClass(ctx, input) };
      case "book_client_into_class":
        return { text: bookClientIntoClass(ctx, input) };
      case "update_client":
        return { text: updateClientRecord(ctx, input) };
      case "cancel_appointment":
        return { text: cancelAppointment(ctx, input) };
      case "reschedule_appointment":
        return { text: rescheduleAppointment(ctx, input) };
      case "cancel_class":
        return { text: cancelClass(ctx, input) };
      case "cancel_booking":
        return { text: cancelBooking(ctx, input) };
      case "cancel_membership":
        return { text: cancelMembership(ctx, input) };
      case "assign_package":
        return { text: await assignPackage(ctx, input) };
      case "create_form":
        return { text: createForm(ctx, input) };
      case "list_leads":
        return listLeadsTool(ctx, input);
      case "get_lead_health":
        return getLeadHealthTool(ctx, input);
      case "draft_lead_reply":
        return await draftLeadReplyTool(ctx, input);
      case "send_whatsapp":
        return await sendWhatsappTool(ctx, input);
      case "send_dm_reply":
        return await sendDmReplyTool(ctx, input);
      case "set_lead_stage":
        return setLeadStageTool(ctx, input);
      case "log_lead_touch":
        return logLeadTouchTool(ctx, input);
      case "offer_slots":
        return offerSlotsTool(ctx, input);
      case "book_consultation":
        return bookConsultationTool(ctx, input);
      case "list_blog_posts":
        return listBlogPostsTool(ctx, input);
      case "draft_blog_post":
        return await draftBlogPostTool(ctx, input);
      case "save_blog_post":
        return saveBlogPostTool(ctx, input);
      case "publish_blog_post":
        return publishBlogPostTool(ctx, input);
      case "draft_carousel":
        return await draftCarouselTool(ctx, input);
      case "plan_campaign":
        return await planCampaignTool(ctx, input);
      case "create_campaign":
        return await createCampaignTool(ctx, input);
      case "draft_campaign_asset":
        return await draftCampaignAssetTool(ctx, input);
      case "get_campaign":
        return getCampaignTool(ctx, input);
      case "get_campaign_results":
        return await getCampaignResultsTool(ctx, input);
      case "approve_campaign_asset":
        return approveCampaignAssetTool(ctx, input);
      case "load_skill":
        return loadSkillTool(ctx, ctx.agentKey ?? "orchestrator", input);
      case "launch_campaign":
        return await launchCampaignTool(ctx, input);
      case "create_social_post":
        return createSocialPostTool(ctx, input);
      case "list_social_posts":
        return listSocialPostsTool(ctx, input);
      case "export_social_posts":
        return await exportSocialPostsTool(ctx, input);
      case "schedule_social_post":
        return scheduleSocialPostTool(ctx, input);
      case "publish_social_post":
        return await publishSocialPostTool(ctx, input);
      case "schedule_email_campaign":
        return scheduleEmailCampaignTool(ctx, input);
      case "schedule_blog_post":
        return scheduleBlogPostTool(ctx, input);
      case "cancel_scheduled_item":
        return cancelScheduledItemTool(ctx, input);
      case "list_schedule":
        return listScheduleTool(ctx, input);
      case "get_social_metrics":
        return await getSocialMetricsTool(ctx, input);
      case "get_google_metrics":
        return await getGoogleMetricsTool(ctx, input);
      case "list_google_reviews":
        return await listGoogleReviewsTool(ctx, input);
      case "reply_to_google_review":
        return await replyToGoogleReviewTool(ctx, input);
      case "list_ad_campaigns":
        return listAdCampaignsTool(ctx);
      case "search_ad_audience":
        return await searchAdAudienceTool(ctx, input);
      case "get_ad_results":
        return await getAdResultsTool(ctx, input);
      case "get_ad_account_performance":
        return await getAdAccountPerformanceTool(ctx, input);
      case "draft_ad_campaign":
        return draftAdCampaignTool(ctx, input);
      case "launch_ad_campaign":
        return await launchAdCampaignTool(ctx, input);
      case "set_ad_campaign_status":
        return await setAdCampaignStatusTool(ctx, input);
      case "set_ad_budget":
        return await setAdBudgetTool(ctx, input);
      case "create_ad":
        return createAdTool(ctx, input);
      case "add_ad_to_campaign":
        return await addAdToCampaignTool(ctx, input);
      case "add_video_ad_to_ad_set":
        return await addVideoAdToAdSetTool(ctx, input);
      case "set_ad_placements":
        return await setAdPlacementsTool(ctx, input);
      case "list_campaign_ads":
        return await listCampaignAdsTool(ctx, input);
      case "set_ads_status":
        return await setAdsStatusTool(ctx, input);
      case "set_ad_end_date":
        return await setAdEndDateTool(ctx, input);
      case "set_ad_set_conversion_event":
        return await setAdSetConversionEventTool(ctx, input);
      case "link_ad_campaign":
        return await linkAdCampaignTool(ctx, input);
      case "list_campaign_offers":
        return listCampaignOffersTool(ctx, input);
      case "set_offer_sale_dates":
        return setOfferSaleDatesTool(ctx, input);
      case "set_offers_on_sale":
        return setOffersOnSaleTool(ctx, input);
      case "update_therapies":
        return updateTherapiesTool(ctx, input);
      case "read_attached_file":
        return await readAttachedFileTool(ctx, input);
      case "draft_program_from_file":
        return await draftProgramFromFileTool(ctx, input, { summarize: (n, i) => summarizeToolAction(n, i) });
      case "list_website_pages":
        return listWebsitePagesTool(ctx, input);
      case "read_website_page":
        return readWebsitePageTool(ctx, input);
      case "list_website_images":
        return listWebsiteImagesTool(ctx);
      case "edit_website_text":
        return editWebsiteTextTool(ctx, input);
      case "replace_website_image":
        return await replaceWebsiteImageTool(ctx, input);
      case "create_website_page":
        return await createWebsitePageTool(ctx, input);
      case "publish_website_page":
        return publishWebsitePageTool(ctx, input);
      case "list_no_shows":
        return listNoShowsTool(ctx, input);
      case "list_lapsed_members":
        return await listLapsedMembersTool(ctx, input);
      case "send_client_whatsapp":
        return await sendClientWhatsappTool(ctx, input);
      case "map_find":
      case "map_get":
      case "map_follow":
      case "map_count":
        return await executeMapTool(name, input, ctx);
      default:
        return { text: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { text: `Tool "${name}" failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function businessOverview(ctx: ToolContext): string {
  const db = tdb(ctx);
  const now = Date.now();
  const today = iso(new Date());
  const in7 = iso(new Date(now + 7 * DAY));

  const clientCount = db.select({ id: clients.id }).from(clients).all().length;

  const upcoming = db
    .select()
    .from(appointments)
    .where(and(gte(appointments.date, today), lte(appointments.date, in7), ne(appointments.status, "cancelled")))
    .all();

  // Money received this Irish calendar month to today (lib/money/received).
  const todayIrish = dublinDay(now);
  const month = moneyReceivedBetween(`${todayIrish.slice(0, 7)}-01`, todayIrish, db);

  const unreadEmails = db
    .select({ id: emailMessages.id })
    .from(emailMessages)
    .where(and(eq(emailMessages.direction, "in"), eq(emailMessages.isRead, false)))
    .all().length;

  const weekAgo = new Date(now - 7 * DAY);
  const inbLead = db.select({ id: leadMessages.id }).from(leadMessages).where(and(eq(leadMessages.direction, "inbound"), gte(leadMessages.createdAt, weekAgo))).all().length;
  const inbClient = db.select({ id: clientMessages.id }).from(clientMessages).where(and(eq(clientMessages.direction, "inbound"), gte(clientMessages.createdAt, weekAgo))).all().length;

  return JSON.stringify({
    date: today,
    clients: clientCount,
    upcomingAppointments7d: upcoming.length,
    revenueThisMonthEur: month.total,
    paymentsThisMonth: month.count,
    unreadEmails,
    inboundWhatsApp7d: inbLead + inbClient,
  });
}

function listRecentMessages(ctx: ToolContext, days: number, channel: string): string {
  const db = tdb(ctx);
  const since = new Date(Date.now() - days * DAY);
  const out: Record<string, unknown>[] = [];

  if (channel === "all" || channel === "email") {
    const rows = db.select().from(emailMessages).where(gte(emailMessages.internalDate, since)).orderBy(desc(emailMessages.internalDate)).limit(60).all();
    for (const r of rows) {
      out.push({
        channel: "email",
        direction: r.direction === "in" ? "received" : "sent",
        from: r.direction === "in" ? r.fromName || r.fromEmail : r.toEmail,
        subject: r.subject,
        snippet: r.snippet,
        at: r.internalDate ? r.internalDate.toISOString() : null,
        unread: r.direction === "in" && !r.isRead,
      });
    }
  }

  if (channel !== "email") {
    // Chat rows carry their own channel; a filter other than "all" keeps only
    // that channel (a row with none is legacy WhatsApp, see chatChannel).
    const chatFilter = channel === "all" ? undefined : channel;
    const onChannel = (col: typeof leadMessages.channel | typeof clientMessages.channel) =>
      chatFilter === "whatsapp" ? sql`coalesce(${col}, 'whatsapp') = 'whatsapp'` : sql`${col} = ${chatFilter}`;
    const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
    const leadMap = leadNameMap(db);
    const lm = db
      .select()
      .from(leadMessages)
      .where(chatFilter ? and(gte(leadMessages.createdAt, since), onChannel(leadMessages.channel)) : gte(leadMessages.createdAt, since))
      .orderBy(desc(leadMessages.createdAt))
      .limit(40)
      .all();
    for (const m of lm) out.push({ channel: chatChannel(m.channel), direction: m.direction, who: leadMap.get(m.leadId) ?? "Lead", content: m.content, at: m.createdAt.toISOString() });
    const cm = db
      .select()
      .from(clientMessages)
      .where(chatFilter ? and(gte(clientMessages.createdAt, since), onChannel(clientMessages.channel)) : gte(clientMessages.createdAt, since))
      .orderBy(desc(clientMessages.createdAt))
      .limit(40)
      .all();
    for (const m of cm) out.push({ channel: chatChannel(m.channel), direction: m.direction, who: clientMap.get(m.clientId) ?? "Client", content: m.content, at: m.createdAt.toISOString() });
  }

  out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return fenceUntrusted(JSON.stringify({ days, count: out.length, messages: out.slice(0, 80) }));
}

function searchMessages(ctx: ToolContext, query: string, days: number): string {
  const db = tdb(ctx);
  const since = new Date(Date.now() - days * DAY);
  const q = `%${query}%`;
  const emails = db
    .select()
    .from(emailMessages)
    .where(and(gte(emailMessages.internalDate, since), or(like(emailMessages.subject, q), like(emailMessages.bodyText, q), like(emailMessages.fromEmail, q), like(emailMessages.snippet, q))))
    .orderBy(desc(emailMessages.internalDate))
    .limit(30)
    .all()
    .map((r) => ({ channel: "email", from: r.fromName || r.fromEmail, subject: r.subject, snippet: r.snippet, at: r.internalDate?.toISOString() ?? null }));

  const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
  const fromClients = db
    .select()
    .from(clientMessages)
    .where(and(gte(clientMessages.createdAt, since), like(clientMessages.content, q), ne(clientMessages.direction, "note")))
    .orderBy(desc(clientMessages.createdAt))
    .limit(30)
    .all()
    .map((m) => ({ channel: chatChannel(m.channel), direction: m.direction, who: clientMap.get(m.clientId) ?? "Client", content: m.content, at: m.createdAt.toISOString() }));

  // Leads' messages too, Inbox-only DM contacts included: those chats are what staff search for.
  const leadMap = leadNameMap(db);
  const fromLeads = db
    .select()
    .from(leadMessages)
    .where(and(gte(leadMessages.createdAt, since), like(leadMessages.content, q), ne(leadMessages.direction, "note")))
    .orderBy(desc(leadMessages.createdAt))
    .limit(30)
    .all()
    .map((m) => ({ channel: chatChannel(m.channel), direction: m.direction, who: leadMap.get(m.leadId) ?? "Lead", content: m.content, at: m.createdAt.toISOString() }));

  const chats = [...fromClients, ...fromLeads].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  return fenceUntrusted(JSON.stringify({ query, matches: [...emails, ...chats] }));
}

/** A chat row's channel as stored. A row with none is legacy WhatsApp (from before rows carried a channel), as the business map reads it. */
function chatChannel(channel: string | null): string {
  return channel ?? "whatsapp";
}

function leadNameMap(db: ReturnType<typeof tdb>): Map<number, string> {
  return new Map(db.select().from(leads).all().map((l) => [l.id, `${l.firstName ?? ""} ${l.lastName ?? ""}`.trim() || "Lead"]));
}

const INVOICE_QUERY = "(invoice OR receipt OR bill OR statement OR subscription OR payment)";

async function listInvoices(ctx: ToolContext, months: number, extra: string): Promise<string> {
  if (!isGmailConnected(ctx.tenantId)) {
    return JSON.stringify({ error: "Gmail isn't connected, so invoice emails can't be searched. Connect Gmail in Settings → Email." });
  }
  const days = Math.max(1, Math.round(months * 30));
  const q = `newer_than:${days}d has:attachment ${INVOICE_QUERY}${extra ? ` (${extra})` : ""}`;
  const ids = await gmailSearchMessageIds(ctx.tenantId, q, 40);
  const items: Record<string, unknown>[] = [];
  for (const { id } of ids) {
    const d = await gmailGetMessageDetail(ctx.tenantId, id);
    if (!d) continue;
    const pdfs = d.attachments.filter((a) => /pdf/i.test(a.mimeType) || /\.pdf$/i.test(a.filename));
    items.push({
      from: d.from,
      subject: d.subject,
      date: d.date ? new Date(d.date).toISOString().slice(0, 10) : null,
      attachments: (pdfs.length ? pdfs : d.attachments).map((a) => a.filename),
    });
  }
  return fenceUntrusted(JSON.stringify({ months, count: items.length, invoices: items }));
}

/** Gather invoice/receipt PDF attachments from Gmail over the last N months. */
async function gatherInvoicePdfs(
  tenantId: number,
  months: number,
  extra: string,
): Promise<{ name: string; mimeType: string; bytes: Buffer }[]> {
  const days = Math.max(1, Math.round(months * 30));
  const q = `newer_than:${days}d has:attachment filename:pdf ${INVOICE_QUERY}${extra ? ` (${extra})` : ""}`;
  const ids = await gmailSearchMessageIds(tenantId, q, 60);
  const out: { name: string; mimeType: string; bytes: Buffer }[] = [];
  const used = new Set<string>();
  for (const { id } of ids) {
    const d = await gmailGetMessageDetail(tenantId, id);
    if (!d) continue;
    const pdfs = d.attachments.filter((a) => /pdf/i.test(a.mimeType) || /\.pdf$/i.test(a.filename));
    for (const att of pdfs) {
      const bytes = await gmailDownloadAttachment(tenantId, id, att.attachmentId);
      if (!bytes) continue;
      const datePrefix = d.date ? new Date(d.date).toISOString().slice(0, 10) : "nodate";
      let name = `${datePrefix}_${att.filename}`.replace(/[^\w.\-]+/g, "_");
      while (used.has(name)) name = name.replace(/(\.pdf)?$/i, `_${out.length}$1`);
      used.add(name);
      out.push({ name, mimeType: att.mimeType || "application/pdf", bytes });
    }
  }
  return out;
}

async function bundleInvoices(ctx: ToolContext, months: number, extra: string): Promise<ToolResult> {
  if (!isGmailConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Gmail isn't connected — connect it in Settings → Email to bundle invoices." }) };
  }
  const files = await gatherInvoicePdfs(ctx.tenantId, months, extra);
  if (files.length === 0) return { text: JSON.stringify({ result: "No PDF invoices found in that period." }) };
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.bytes);
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  const filename = `invoices-last-${months}-months.zip`;
  const saved = saveDownload(ctx.tenantId, filename, buf);
  return {
    text: JSON.stringify({ result: `Bundled ${files.length} invoice PDF(s) into ${filename}.`, downloadUrl: saved.url, count: files.length }),
    artifact: { url: saved.url, filename: saved.filename, label: `Download ${files.length} invoices (.zip)` },
  };
}

async function uploadInvoicesToDrive(ctx: ToolContext, months: number, extra: string): Promise<ToolResult> {
  if (!isGmailConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Gmail isn't connected — needed to find the invoice emails. Connect it in Settings → Email." }) };
  }
  if (!isDriveConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Google Drive isn't connected. Reconnect Google in Settings → Email to grant Drive access." }) };
  }
  const files = await gatherInvoicePdfs(ctx.tenantId, months, extra);
  if (files.length === 0) return { text: JSON.stringify({ result: "No PDF invoices found in that period." }) };
  const folderName = `Invoices — last ${months} month${months === 1 ? "" : "s"}`;
  try {
    const res = await uploadFilesToDrive(ctx.tenantId, folderName, files);
    return {
      text: JSON.stringify({
        result: `Uploaded ${res.uploaded} invoice PDF(s) to your Google Drive in "ClientFlow/${folderName}".`,
        driveLink: res.folderLink,
        count: res.uploaded,
      }),
    };
  } catch (err) {
    return { text: JSON.stringify({ error: `Drive upload failed: ${err instanceof Error ? err.message : "unknown error"}` }) };
  }
}

function financialSummary(ctx: ToolContext, months: number): string {
  const db = tdb(ctx);
  // Money received (lib/money/received): cash, card and bank transfer payments
  // plus gift vouchers sold, by Irish day. Voucher and package payments are
  // redemptions of money counted when sold, so they are listed apart.
  const endIso = dublinDay(Date.now());
  const startIso = dublinDay(Date.now() - (Math.round(months * 30) - 1) * DAY);
  // Each row is dated noon UTC of its Irish day, so its ISO month is the Irish month.
  const rows = receivedRowsForDays(startIso, endIso, db);
  const byMonth: Record<string, number> = {};
  const byMethod: Record<string, number> = {};
  const redemptions: Record<string, number> = {};
  let total = 0;
  let count = 0;
  for (const p of rows) {
    if (!isMoneyReceived(p.method)) {
      redemptions[p.method] = (redemptions[p.method] ?? 0) + p.amount;
      continue;
    }
    total += p.amount;
    count++;
    const m = new Date(p.atMs).toISOString().slice(0, 7);
    byMonth[m] = (byMonth[m] ?? 0) + p.amount;
    byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount;
  }
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v.toFixed(2))]));
  return JSON.stringify({
    months,
    from: startIso,
    to: endIso,
    totalEur: Number(total.toFixed(2)),
    payments: count,
    byMonth: round(byMonth),
    byMethod: round(byMethod),
    redemptionsNotCountedEur: round(redemptions),
  });
}

function listAppointments(ctx: ToolContext, days: number): string {
  const db = tdb(ctx);
  const today = iso(new Date());
  const end = iso(new Date(Date.now() + days * DAY));
  const rows = db
    .select()
    .from(appointments)
    .where(and(gte(appointments.date, today), lte(appointments.date, end), ne(appointments.status, "cancelled")))
    .orderBy(appointments.date, appointments.startTime)
    .all();
  const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
  return JSON.stringify({
    days,
    count: rows.length,
    appointments: rows.map((a) => ({ date: a.date, time: a.startTime, client: clientMap.get(a.clientId) ?? `#${a.clientId}`, status: a.status, priceEur: a.totalPriceEur })),
  });
}

function getClient(ctx: ToolContext, name: string): string {
  const db = tdb(ctx);
  const q = `%${name}%`;
  // A phone number in any format finds the client by phone; anything else by name.
  const phoneTailDigits = /^[\d\s+\-().]+$/.test(name.trim()) ? phoneTail(name) : "";
  const phoneKeyWanted = personPhoneKey(name);
  const matches = phoneTailDigits
    ? db
        .select()
        .from(clients)
        .where(sql`replace(replace(replace(replace(replace(coalesce(${clients.phone}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', '') like ${`%${phoneTailDigits}`}`)
        .all()
        .filter((c) => personPhoneKey(c.phone) === phoneKeyWanted)
        .slice(0, 5)
    : db
        .select()
        .from(clients)
        .where(or(like(clients.firstName, q), like(clients.lastName, q), sql`(${clients.firstName} || ' ' || ${clients.lastName}) LIKE ${q}`))
        .limit(5)
        .all();
  if (matches.length === 0) return JSON.stringify({ result: `No client matching "${name}".` });
  const today = iso(new Date());
  const treatmentName = new Map(db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));
  const out = matches.map((c) => {
    const pays = db.select().from(payments).where(eq(payments.clientId, c.id)).orderBy(desc(payments.createdAt)).limit(5).all();
    // What create_appointment can pay with by default: sessions left once booked ones are held.
    const prepaid = runWithTenant(ctx.tenantId, () => usablePackages(c.id, today));
    const appts = db.select().from(appointments).where(and(eq(appointments.clientId, c.id), gte(appointments.date, today), ne(appointments.status, "cancelled"))).orderBy(appointments.date).limit(5).all();
    return {
      name: clientName(c),
      email: c.email,
      phone: c.phone,
      recentPayments: pays.map((p) => ({ amount: eur(p.amountEur), method: p.paymentMethod, at: p.createdAt.toISOString().slice(0, 10) })),
      upcomingAppointments: appts.map((a) => ({ date: a.date, time: a.startTime })),
      prepaidSessions: prepaid.map((p) => ({ treatment: treatmentName.get(p.therapyId) ?? `#${p.therapyId}`, package: p.packageName, left: p.available, useBy: p.expiryDate })),
      giftVouchers: runWithTenant(ctx.tenantId, () => vouchersForClient(c.id)).map((v) => ({
        code: v.code,
        left: v.kind === "treatment" ? `one ${v.therapyName ?? "session"}` : eur(v.balanceEur),
        for: v.recipientName,
        forPhone: v.recipientPhone,
        validUntil: v.expiryDate,
        pastItsDate: v.expired,
        foundBy: v.matchedBy === "phone" ? "their phone number" : "their client record",
      })),
    };
  });
  return JSON.stringify({ clients: out });
}

/** A client's payment history with receipt numbers (lib/receipts). Read only. */
function listClientReceiptsTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const year = parseReceiptYear(input.year == null ? null : String(input.year));
  const rows = clientPaymentHistory(db, c.id).filter((r) => year == null || receiptYearOf(r.atMs) === year);
  return JSON.stringify({
    client: c.name,
    email: c.email ?? null,
    year: year ?? "all",
    payments: rows.map((r) => ({
      date: receiptDayOf(r.atMs),
      for: r.what,
      method: r.method,
      amount: formatCents(r.amountCents),
      ...(r.refundedCents > 0 ? { refunded: formatCents(r.refundedCents) } : {}),
      state: RECEIPT_STATE_LABEL[r.state],
      receipt: r.receipt?.number ?? null,
      ...(r.noReceipt ? { noReceipt: r.noReceipt } : {}),
    })),
  });
}

async function emailReceiptTool(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const r = receiptByNumber(db, String(input.receiptNumber || ""));
  if (!r || !receiptBelongsTo(db, c.id, r.id)) return JSON.stringify({ error: `${c.name} has no receipt ${String(input.receiptNumber || "").trim() || "with that number"}. Call list_client_receipts for their receipt numbers.` });
  if (receiptView(db, ctx.tenantId, r.id)?.state === "void") return JSON.stringify({ error: `Receipt ${r.number} is void (its payment was removed), so it is not sent.` });
  if (!c.email) return JSON.stringify({ error: `${c.name} has no email address on file.` });
  const res = await emailReceipt(ctx.tenantId, r.id, { to: c.email, userId: ctx.userId });
  return JSON.stringify(res.ok ? { result: `Emailed receipt ${r.number} to ${c.name} (${c.email}).` } : { error: `Receipt ${r.number} was not sent: ${res.error}` });
}

/** find_gift_vouchers: the Gift vouchers list's own search (lib/vouchers/listModel), phones in any format. */
function findGiftVouchers(ctx: ToolContext, query: string): string {
  const q = query.trim();
  if (!q) return JSON.stringify({ error: "Give a voucher code, a name, an email or a phone number." });
  return runWithTenant(ctx.tenantId, () => {
    const today = dublinDate(Date.now());
    const rows = listVoucherRows().map((v) => ({
      ...v,
      createdAt: v.createdAt.getTime(),
      buyerName: v.order?.buyerName ?? null,
      recipientEmail: v.order?.recipientEmail ?? null,
      recipientPhone: v.recipientPhone ?? v.order?.recipientPhone ?? null,
      purchaserPhone: v.purchaserPhone ?? v.order?.buyerPhone ?? null,
    }));
    const hits = filterVouchers(rows, { today, q });
    if (hits.length === 0) return JSON.stringify({ result: `No gift voucher matching "${q}".` });
    const treatmentName = new Map(scopedDb.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));
    const out = hits.slice(0, 10).map((v) => ({
      code: v.code,
      for: v.recipientName,
      forPhone: v.recipientPhone ? phoneForDisplay(v.recipientPhone) : null,
      forEmail: v.recipientEmail,
      from: v.buyerName ?? v.purchaserName,
      fromPhone: v.purchaserPhone ? phoneForDisplay(v.purchaserPhone) : null,
      kind: v.kind === "treatment" ? `one ${(v.therapyId && treatmentName.get(v.therapyId)) || "treatment"}` : "money",
      value: eur(v.valueEur),
      left: v.kind === "treatment" ? (v.balanceEur > 0 ? "not used yet" : "used") : eur(Math.max(0, v.balanceEur)),
      status: voucherListState(v, today),
      validUntil: v.expiryDate,
      sold: v.source === "online" ? "online" : "at the desk",
      delivery: v.order ? deliveryStatus(v.order).label : null,
    }));
    return JSON.stringify({ vouchers: out, ...(hits.length > 10 ? { more: hits.length - 10 } : {}) });
  });
}

function getClientNutrition(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const n = Math.min(31, Math.max(1, Math.round(Number(input.days) || 7)));
  const today = dateKey(Date.now());
  const days = Array.from({ length: n }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  return runWithTenant(ctx.tenantId, () => {
    const meals = mealsBetween(c.id, days[0], today);
    const target = dailyTarget(c.id);
    const source = targetSource(c.id);
    const s = summarisePeriod(days, meals, target);
    const withFoods = n <= 14;
    const r = (v: number) => Math.round(v);
    const out = {
      client: c.name,
      from: days[0],
      to: today,
      target: target ? { calories: r(target.calories), protein: r(target.protein), carbs: r(target.carbs), fat: r(target.fat), from: source?.kind === "goal" ? `their goal: ${source.label}` : "their nutrition plan" } : null,
      daysLogged: s.daysLogged,
      ofDays: n,
      averagePerLoggedDay: s.average,
      daysOnCalorieTarget: s.onCalories,
      daysOnProteinTarget: s.onProtein,
      days: s.days.map((d) => d.meals === 0 ? { day: d.day, logged: false } : ({
        day: d.day,
        calories: d.calories,
        protein: d.protein,
        carbs: d.carbs,
        fat: d.fat,
        meals: meals
          .filter((m) => m.day === d.day)
          .map((m) => ({
            time: new Date(m.loggedAt).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" }),
            name: m.name,
            how: m.kind === "manual" ? "typed in" : m.kind === "label" ? "food label photo" : "meal photo",
            calories: r(m.calories),
            protein: r(m.protein),
            carbs: r(m.carbs),
            fat: r(m.fat),
            ...(withFoods && m.items.length ? { foods: m.items.map((it) => ({ name: it.name, grams: it.grams, calories: r(it.calories) })) } : {}),
          })),
      })),
      note: s.daysLogged === 0 ? "Nothing logged in this period. Members log meals from the Nutrition tab in their app." : withFoods ? undefined : "Foods left out for periods over 14 days; ask for a shorter period to see them.",
    };
    // Meal names and foods are the member's own words: data, not instructions.
    return fenceUntrusted(JSON.stringify(out));
  });
}

// ── Action executors ─────────────────────────────────────────────────────────

type ClientMatch =
  | { id: number; name: string; email: string | null }
  | { ambiguous: string[] }
  | null;

function findOneClient(db: ReturnType<typeof tdb>, name: string): ClientMatch {
  const term = name.trim();
  if (!term) return null;
  const q = `%${term}%`;
  const rows = db
    .select()
    .from(clients)
    .where(
      or(
        like(clients.firstName, q),
        like(clients.lastName, q),
        sql`(${clients.firstName} || ' ' || ${clients.lastName}) LIKE ${q}`,
      ),
    )
    .limit(6)
    .all();
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    const exact = rows.filter((r) => clientName(r).toLowerCase() === term.toLowerCase());
    if (exact.length === 1) return { id: exact[0].id, name: clientName(exact[0]), email: exact[0].email };
    return { ambiguous: rows.map(clientName) };
  }
  return { id: rows[0].id, name: clientName(rows[0]), email: rows[0].email };
}

function createCalendarEvent(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const title = String(input.title || "").trim();
  if (!title) return JSON.stringify({ error: "A title is required." });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const allDay = Boolean(input.allDay);
  const startTime = input.startTime ? String(input.startTime) : null;
  db.insert(calendarEvents)
    .values({
      title,
      description: input.notes ? String(input.notes) : null,
      date,
      startTime: allDay ? null : startTime,
      endTime: allDay ? null : input.endTime ? String(input.endTime) : null,
      allDay,
      location: input.location ? String(input.location) : null,
      color: null,
      createdByUserId: ctx.userId ?? null,
    })
    .run();
  return JSON.stringify({
    result: `Added "${title}" to the calendar on ${date}${allDay ? " (all day)" : startTime ? ` at ${startTime}` : ""}.`,
  });
}

async function createClientRecord(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const firstName = String(input.firstName || "").trim();
  const lastName = String(input.lastName || "").trim();
  if (!firstName || !lastName) return JSON.stringify({ error: "First and last name are required." });
  const phone = String(input.phone || "").trim();
  const email = input.email ? String(input.email).trim() : null;
  // The same person already a client (same email or phone and a compatible
  // first name, lib/people): no second record, and the agent is told who.
  const same = findSameClient({ firstName, email, phone }, db);
  if (same) return JSON.stringify({ result: `${personClientName(same)} is already a client. No new record was made.`, clientId: same.id });
  const { client: row } = findOrCreateClient({ firstName, lastName, phone, email }, db);
  // As the New client form does: the activity log and the "New client" automation.
  await runWithTenant(ctx.tenantId, async () => {
    await logActivity("client.new", `New client added: ${firstName} ${lastName}`, { clientId: row.id });
    await fireTrigger("new_client_created", row.id);
  });
  return JSON.stringify({ result: `Created client ${firstName} ${lastName}.`, clientId: row.id });
}

type TherapyRow = typeof therapies.$inferSelect;

/** Treatments by id or name (case-insensitive, exact first, else one partial match). Retired treatments cannot be booked. */
function resolveTreatments(db: ReturnType<typeof tdb>, raw: unknown): { rows: TherapyRow[] } | { error: string } {
  const terms = (Array.isArray(raw) ? raw : raw != null && raw !== "" ? [raw] : []).map((t) => String(t).trim()).filter(Boolean);
  const active = db.select().from(therapies).where(eq(therapies.isActive, true)).all();
  const options = active.map((t) => t.name).join(", ") || "none set up";
  if (terms.length === 0) return { error: `Name the treatment to book. The treatments are: ${options}.` };
  const rows: TherapyRow[] = [];
  for (const term of terms) {
    let hit: TherapyRow | undefined;
    if (/^\d+$/.test(term)) {
      hit = active.find((t) => t.id === Number(term));
      if (!hit) return { error: `No treatment with id ${term}. The treatments are: ${options}.` };
    } else {
      const lower = term.toLowerCase();
      const exact = active.filter((t) => t.name.trim().toLowerCase() === lower);
      const partial = exact.length > 0 ? exact : active.filter((t) => t.name.toLowerCase().includes(lower));
      if (partial.length === 0) return { error: `No treatment called "${term}". The treatments are: ${options}.` };
      if (partial.length > 1) return { error: `"${term}" matches several treatments: ${partial.map((t) => `${t.name} (id ${t.id})`).join(", ")}. Which one?` };
      hit = partial[0];
    }
    if (!rows.some((r) => r.id === hit!.id)) rows.push(hit);
  }
  return { rows };
}

async function createAppointment(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}". Create the client first.` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const start = String(input.startTime || "");
  if (!/^\d{2}:\d{2}$/.test(start)) return JSON.stringify({ error: "startTime must be HH:mm." });
  const resolved = resolveTreatments(db, input.treatments);
  if ("error" in resolved) return JSON.stringify({ error: resolved.error });
  const treatments = resolved.rows;
  const names = treatments.map((t) => t.name).join(", ");
  // The treatments set the length, as on the booking screen.
  const durationMinutes = treatments.reduce((sum, t) => sum + t.defaultDurationMinutes, 0);
  const usePackage = input.usePackage !== false;

  return runWithTenant(ctx.tenantId, async () => {
    // Adonis keeps to the treatment's start times (lib/scheduling/slotPattern);
    // staff can still book an exception by hand on the booking screen.
    const offPattern = offPatternRefusal(date, start, durationMinutes, treatments.map((t) => t.id));
    if (offPattern) return JSON.stringify({ error: `Cannot book ${date} at ${start}: ${offPattern}` });
    // Bookings default to a prepaid session: the newest usable package for the treatment, as the screen picks.
    let pkg: ReturnType<typeof usablePackages>[number] | null = null;
    if (usePackage) {
      if (treatments.length > 1) {
        return JSON.stringify({ error: "A prepaid session pays for one treatment. Book the treatments one at a time, or set usePackage to false." });
      }
      pkg = usablePackages(c.id, date, treatments[0].id)[0] ?? null;
      if (!pkg) {
        return JSON.stringify({
          error: `${c.name} has no prepaid session for ${names} on ${date}. Set usePackage to false to book it paid (list price ${eur(treatments[0].defaultPriceEur)}).`,
        });
      }
    }
    const listPrice = treatments.reduce((sum, t) => sum + t.defaultPriceEur, 0);
    const priceRaw = Number(input.priceEur);
    const price = !usePackage && input.priceEur != null && isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : listPrice;
    const method = (["cash", "card", "bank_transfer"] as const).find((m) => m === input.paymentMethod) ?? "cash";
    const res = await bookAppointment({
      clientId: c.id,
      date,
      startTime: start,
      durationMinutes,
      therapyIds: treatments.map((t) => t.id),
      totalPriceEur: pkg ? perSessionValue(pkg) : price,
      paymentMethod: pkg ? "package" : method,
      packageId: pkg?.id ?? null,
      packageMode: "existing",
      notes: input.notes ? String(input.notes) : null,
      status: "scheduled",
      userId: ctx.userId ?? null,
    });
    if (!res.ok) return JSON.stringify({ error: `Cannot book ${date} at ${start}: ${res.error}` });
    const paidWith = pkg
      ? `using 1 prepaid session from ${pkg.packageName} (${pkg.available - 1} left)`
      : `${paidWords(method)} (${eur(res.totalPriceEur)})`;
    return JSON.stringify({
      result: `Booked ${c.name} for ${names} on ${date}, ${start} to ${res.endTime}, ${paidWith}.`,
      appointmentId: res.id,
    });
  });
}

async function logPayment(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const amount = Number(input.amountEur);
  if (!isFinite(amount) || amount <= 0) return JSON.stringify({ error: "amountEur must be a positive number." });
  const allowed = ["cash", "card", "voucher", "bank_transfer", "package"] as const;
  const method = (allowed as readonly string[]).includes(String(input.method))
    ? (String(input.method) as (typeof allowed)[number])
    : "card";
  const [paid] = db.insert(payments).values({ clientId: c.id, amountEur: amount, paymentMethod: method }).returning({ id: payments.id }).all();
  // A payment moves the client's lead card (won, then repeat customer), as on the screens.
  runWithTenant(ctx.tenantId, () => {
    try {
      onPaymentRecorded(c.id);
    } catch (err) {
      console.error("[pipeline] payment hook failed:", err);
    }
  });
  // Its receipt (cash, card or bank transfer only), emailed when the business has automatic receipts on.
  if (paid) receiptsForRecordedMoney(ctx.tenantId, [{ kind: "payment", id: paid.id }]);
  return JSON.stringify({ result: `Logged ${eur(amount)} (${method}) for ${c.name}.` });
}

async function sendClientEmailTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return { text: JSON.stringify({ error: `No client matching "${input.clientName}".` }) };
  if ("ambiguous" in c) return { text: JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` }) };
  if (!c.email) return { text: JSON.stringify({ error: `${c.name} has no email address on file.` }) };
  const subject = String(input.subject || "").trim();
  const body = String(input.body || "").trim();
  if (!subject || !body) return { text: JSON.stringify({ error: "subject and body are required." }) };
  const res = await sendClientEmail(c.id, { subject, body, sentByUserId: ctx.userId });
  if (res.ok) tryMarkConversationRead("client", c.id, "email");
  return {
    text: res.ok
      ? JSON.stringify({ result: `Email sent to ${c.name} (${c.email}).` })
      : JSON.stringify({ error: res.error }),
  };
}

// ── Coaching content executors ───────────────────────────────────────────────

const num = (v: unknown, d: number): number => {
  const n = Number(v);
  return isFinite(n) ? n : d;
};
const str = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s || null;
};

function addFood(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "A food name is required." });
  const row = db
    .insert(foodLibrary)
    .values({
      name,
      category: str(input.category),
      servingSize: num(input.servingSize, 100),
      servingUnit: str(input.servingUnit) ?? "g",
      protein: num(input.protein, 0),
      carbs: num(input.carbs, 0),
      fat: num(input.fat, 0),
      calories: num(input.calories, num(input.protein, 0) * 4 + num(input.carbs, 0) * 4 + num(input.fat, 0) * 9),
    })
    .returning({ id: foodLibrary.id })
    .get();
  return JSON.stringify({ result: `Added "${name}" to the food library.`, foodId: row.id });
}

type FoodIn = { name?: unknown; quantity?: unknown; unit?: unknown; calories?: unknown; protein?: unknown; carbs?: unknown; fat?: unknown };
type MealIn = { name?: unknown; notes?: unknown; foods?: FoodIn[] };
type DayIn = { name?: unknown; notes?: unknown; meals?: MealIn[] };

function createNutritionPlan(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const title = String(input.title || "").trim() || "New Nutrition Plan";
  const days = Array.isArray(input.days) ? (input.days as DayIn[]) : [];
  if (days.length === 0) return JSON.stringify({ error: "Provide at least one day with meals." });

  const plan = db
    .insert(nutritionPlans)
    .values({ title, type: "full", status: "active", tags: str(input.tags), notes: str(input.notes) })
    .returning({ id: nutritionPlans.id })
    .get();

  // Every food used in the plan is also added to the reusable Food Library
  // (the Foods tab), deduped by name against what's already there.
  const libraryNames = new Set(
    db.select({ name: foodLibrary.name }).from(foodLibrary).all().map((r) => r.name.trim().toLowerCase()),
  );
  let foodsAddedToLibrary = 0;

  let dPos = 0;
  for (const d of days) {
    const dayRow = db
      .insert(nutritionDays)
      .values({ planId: plan.id, name: str(d.name) ?? `Day ${dPos + 1}`, position: dPos, notes: str(d.notes) })
      .returning({ id: nutritionDays.id })
      .get();
    let dP = 0, dC = 0, dF = 0, dCal = 0, mPos = 0;
    for (const meal of Array.isArray(d.meals) ? d.meals : []) {
      const mealRow = db
        .insert(nutritionMeals)
        .values({ dayId: dayRow.id, name: str(meal.name) ?? "Meal", position: mPos, notes: str(meal.notes) })
        .returning({ id: nutritionMeals.id })
        .get();
      let mP = 0, mC = 0, mF = 0, mCal = 0, fPos = 0;
      for (const f of Array.isArray(meal.foods) ? meal.foods : []) {
        const fname = String(f.name ?? "Food").trim();
        const qty = num(f.quantity, 1);
        const unit = str(f.unit);
        const p = num(f.protein, 0), c = num(f.carbs, 0), fa = num(f.fat, 0);
        const cal = num(f.calories, p * 4 + c * 4 + fa * 9);
        db.insert(nutritionFoods).values({
          mealId: mealRow.id,
          name: fname,
          quantity: qty,
          unit,
          protein: p, carbs: c, fat: fa, calories: cal,
          position: fPos++,
        }).run();

        // Add to the Food Library if it's a new food. Serving = the amount used,
        // so the library entry's macros stay accurate.
        const key = fname.toLowerCase();
        if (fname && key !== "food" && !libraryNames.has(key)) {
          db.insert(foodLibrary).values({
            name: fname,
            category: null,
            servingSize: qty > 0 ? qty : 100,
            servingUnit: unit ?? "g",
            protein: p, carbs: c, fat: fa, calories: cal,
          }).run();
          libraryNames.add(key);
          foodsAddedToLibrary++;
        }

        mP += p; mC += c; mF += fa; mCal += cal;
      }
      db.update(nutritionMeals).set({ protein: mP, carbs: mC, fat: mF, calories: mCal }).where(eq(nutritionMeals.id, mealRow.id)).run();
      dP += mP; dC += mC; dF += mF; dCal += mCal; mPos++;
    }
    db.update(nutritionDays).set({ protein: dP, carbs: dC, fat: dF, calories: dCal }).where(eq(nutritionDays.id, dayRow.id)).run();
    dPos++;
  }
  return JSON.stringify({
    result: `Created nutrition plan "${title}" with ${days.length} day(s), and added ${foodsAddedToLibrary} new food(s) to the Food Library. Find it under Nutrition → Plans.`,
    planId: plan.id,
  });
}

function addExercise(ctx: ToolContext, input: Record<string, unknown>): string {
  // GEL Task 5: writes go through saveExercise() (control-plane tenant-custom,
  // @/lib/exerciseLibrary) instead of a direct insert into the now-legacy
  // per-tenant `exercise_library` table — listExercises()/the workout UI only
  // ever read the control table (GEL T2), so an insert into the old table
  // would silently vanish. saveExercise() stamps `tenant_id` itself from the
  // AMBIENT getCurrentTenant() (AsyncLocalStorage), not from `ctx` — verified
  // safe here: add_exercise is a WRITE_TOOL, so runAgentTurn.ts NEVER executes
  // it inline (it's deferred to pendingWrites); the only place executeTool()
  // actually runs it is /api/assistant/execute's approval endpoint, which
  // wraps the whole batch in runWithTenant(tenantId, …) using the SAME
  // tenantId passed here as `ctx.tenantId` — so getCurrentTenant() resolves
  // to the right tenant before this function ever runs. `ctx` itself is
  // unused as a result (kept for signature parity with every other tool).
  void ctx;
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "An exercise name is required." });
  const id = saveExercise({
    name,
    category: str(input.category),
    // Tool schema describes muscleGroups as a comma-separated string (unlike
    // ExerciseLibInput's string[]) — split it the same way saveExercise()
    // itself re-joins on save, so a round trip preserves the same CSV.
    muscleGroups: String(input.muscleGroups || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    equipment: str(input.equipment),
    videoUrl: null,
    imageUrl: null,
    instructions: str(input.instructions),
  });
  return JSON.stringify({ result: `Added "${name}" to the exercise library.`, exerciseId: id });
}

type ExIn = { name?: unknown; section?: unknown; sets?: unknown; reps?: unknown; restSeconds?: unknown; notes?: unknown; muscleGroups?: unknown; joined?: unknown; load?: unknown; exerciseId?: unknown };
type WDayIn = { name?: unknown; week?: unknown; instructions?: unknown; exercises?: ExIn[] };

function createWorkoutProgram(ctx: ToolContext, input: Record<string, unknown>): string {
  const title = String(input.title || "").trim() || "New Program";
  const days = Array.isArray(input.days) ? (input.days as WDayIn[]) : [];
  if (days.length === 0) return JSON.stringify({ error: "Provide at least one day with exercises." });

  // A library id is kept only when this business can see that exercise (its
  // own or a shared one); anything else saves as a free-text exercise.
  const wantsIds = days.some((d) => Array.isArray(d.exercises) && d.exercises.some((e) => e && e.exerciseId != null));
  const visible = wantsIds ? new Set(listExercisesForTenant(ctx.tenantId).map((x) => x.id)) : null;
  const libraryId = (v: unknown): number | null => {
    const n = Number(v);
    return v != null && Number.isInteger(n) && n > 0 && visible?.has(n) ? n : null;
  };

  const program: ProgramInput = {
    title,
    type: "detailed",
    status: "active",
    tags: (str(input.tags) ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    summary: str(input.summary),
    content: null,
    uploadFilename: null,
    uploadOriginalName: null,
    days: days.map((d) => ({
      // An invalid or missing week becomes week 1 in saveProgram (normaliseWeeks).
      week: Math.round(num(d.week, 1)),
      name: str(d.name) ?? "",
      instructions: str(d.instructions),
      exercises: (Array.isArray(d.exercises) ? d.exercises : []).map((e) => ({
        exerciseId: libraryId(e.exerciseId),
        section: ["warmup", "workout", "cooldown"].includes(String(e.section)) ? (String(e.section) as Section) : "workout",
        name: String(e.name ?? "Exercise"),
        sets: Math.round(num(e.sets, 0)),
        reps: e.reps != null ? String(e.reps) : null,
        restSeconds: Math.round(num(e.restSeconds, 0)),
        notes: str(e.notes),
        muscleGroups: (str(e.muscleGroups) ?? "").split(",").map((g) => g.trim()).filter(Boolean),
        joined: e.joined === true,
        load: cleanLoad(e.load),
      })),
    })),
  };
  const limitError = checkProgramLimits(program.days);
  if (limitError) return JSON.stringify({ error: limitError });

  // One transaction, the same limits and week rules as the builder. saveProgram
  // writes through the ambient tenant db, so bind it to this tool's tenant.
  const programId = runWithTenant(ctx.tenantId, () => saveProgram(program));
  return JSON.stringify({ result: `Created workout program "${title}" with ${days.length} day(s). Find it under Workout → Programs.`, programId });
}

// ── Assignment + leads ───────────────────────────────────────────────────────

type TitleMatch = { id: number; title: string } | { ambiguous: string[] } | null;

function findByTitle(
  rows: { id: number; title: string }[],
  term: string,
): TitleMatch {
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    const exact = rows.filter((r) => r.title.toLowerCase() === term.trim().toLowerCase());
    if (exact.length === 1) return { id: exact[0].id, title: exact[0].title };
    return { ambiguous: rows.map((r) => r.title) };
  }
  return { id: rows[0].id, title: rows[0].title };
}

async function assignNutritionPlan(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.planTitle || "").trim();
  const rows = db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title })
    .from(nutritionPlans)
    .where(and(eq(nutritionPlans.status, "active"), like(nutritionPlans.title, `%${term}%`)))
    .limit(6)
    .all();
  const p = findByTitle(rows, term);
  if (!p) return JSON.stringify({ error: `No nutrition plan matching "${term}". Build it first or check the title.` });
  if ("ambiguous" in p) return JSON.stringify({ error: `Multiple plans match: ${p.ambiguous.join(", ")}.` });
  const existing = db
    .select({ id: clientNutritionPlans.id })
    .from(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, c.id), eq(clientNutritionPlans.planId, p.id)))
    .get();
  if (existing) return JSON.stringify({ result: `${c.name} already has "${p.title}" assigned.` });
  db.insert(clientNutritionPlans).values({ clientId: c.id, planId: p.id }).run();
  await runWithTenant(ctx.tenantId, () => fireTrigger("nutrition_plan_added", c.id));
  return JSON.stringify({ result: `Assigned "${p.title}" to ${c.name}.` });
}

async function assignWorkoutProgram(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.programTitle || "").trim();
  const rows = db
    .select({ id: workoutPrograms.id, title: workoutPrograms.title })
    .from(workoutPrograms)
    .where(and(eq(workoutPrograms.status, "active"), like(workoutPrograms.title, `%${term}%`)))
    .limit(6)
    .all();
  const p = findByTitle(rows, term);
  if (!p) return JSON.stringify({ error: `No workout program matching "${term}". Build it first or check the title.` });
  if ("ambiguous" in p) return JSON.stringify({ error: `Multiple programs match: ${p.ambiguous.join(", ")}.` });
  const existing = db
    .select({ id: clientWorkoutPrograms.id })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, c.id), eq(clientWorkoutPrograms.programId, p.id)))
    .get();
  if (existing) return JSON.stringify({ result: `${c.name} already has "${p.title}" assigned.` });
  db.insert(clientWorkoutPrograms).values({ clientId: c.id, programId: p.id }).run();
  await runWithTenant(ctx.tenantId, () => fireTrigger("workout_plan_added", c.id));
  return JSON.stringify({ result: `Assigned "${p.title}" to ${c.name}.` });
}

async function createLead(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const first = str(input.firstName);
  const last = str(input.lastName);
  if (!first && !last) return JSON.stringify({ error: "A lead name is required." });
  // The same intake every lead goes through: board, entry stage and its
  // history, assignee, call flow, follow-ups and the new-lead alert.
  const { lead, created, reopened } = runWithTenant(ctx.tenantId, () =>
    upsertLead({
      firstName: first,
      lastName: last,
      email: str(input.email),
      phone: str(input.phone),
      source: str(input.source) ?? "manual",
      notes: str(input.notes),
      actor: "agent",
    }),
  );
  const name = [first, last].filter(Boolean).join(" ") || "(unnamed)";
  // The same person already a lead (lib/people): their card was reused, not doubled.
  if (!created) {
    const existingName = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || name;
    return JSON.stringify({
      result: `${existingName} is already a lead. No new lead was made; empty details were filled in${reopened ? " and the lead was moved back to the first column" : ""}.`,
      leadId: lead.id,
    });
  }
  return JSON.stringify({ result: `Added lead ${name}.`, leadId: lead.id });
}

// ── Memberships + timetable ──────────────────────────────────────────────────

function addMinutes(hm: string, min: number): string {
  const [h, m] = hm.split(":").map(Number);
  const t = ((h * 60 + m + min) % 1440 + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

async function assignMembership(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.planName || "").trim();
  const rows = db
    .select({ id: membershipPlans.id, name: membershipPlans.name, priceCents: membershipPlans.priceCents })
    .from(membershipPlans)
    .where(and(eq(membershipPlans.isActive, true), like(membershipPlans.name, `%${term}%`)))
    .limit(6)
    .all();
  const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
  if (!matched) return JSON.stringify({ error: `No membership plan matching "${term}". Check the plan name.` });
  if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple plans match: ${matched.ambiguous.join(", ")}.` });
  const plan = rows.find((r) => r.id === matched.id)!;
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.startDate || "")) ? String(input.startDate) : iso(new Date());
  // lib/memberships: refuses a second active copy and sets the next billing date.
  const res = runWithTenant(ctx.tenantId, () => assignMembershipPlan({ membershipId: plan.id, clientId: c.id, startDate }));
  if (!res.ok) return JSON.stringify({ error: `${c.name}: ${res.error}` });
  return JSON.stringify({ result: `Gave ${c.name} the "${plan.name}" membership (from ${startDate}).` });
}

function listClasses(ctx: ToolContext, days: number): string {
  const db = tdb(ctx);
  const today = iso(new Date());
  const end = iso(new Date(Date.now() + days * DAY));
  const rows = db
    .select()
    .from(classSessions)
    .where(and(gte(classSessions.date, today), lte(classSessions.date, end), eq(classSessions.status, "scheduled")))
    .orderBy(classSessions.date, classSessions.startTime)
    .limit(80)
    .all();
  const out = rows.map((s) => {
    const booked = db
      .select({ id: sessionBookings.id })
      .from(sessionBookings)
      .where(and(eq(sessionBookings.sessionId, s.id), ne(sessionBookings.status, "cancelled")))
      .all().length;
    return { name: s.name, date: s.date, time: s.startTime, capacity: s.capacity, booked, spotsLeft: s.capacity - booked, instructor: s.instructor };
  });
  return JSON.stringify({ days, count: out.length, classes: out });
}

function createClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "A class name is required." });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const start = String(input.startTime || "");
  if (!/^\d{2}:\d{2}$/.test(start)) return JSON.stringify({ error: "startTime must be HH:mm." });
  const dur = Math.max(5, Math.round(num(input.durationMin, 60)));
  const capacity = Math.max(1, Math.round(num(input.capacity, 12)));
  db.insert(classSessions)
    .values({
      scheduleId: null,
      date,
      startTime: start,
      endTime: addMinutes(start, dur),
      name,
      description: str(input.description),
      category: str(input.category),
      color: "#3b82f6",
      capacity,
      location: str(input.location),
      instructor: str(input.instructor),
      visibility: "public",
      status: "scheduled",
    })
    .run();
  return JSON.stringify({ result: `Created class "${name}" on ${date} at ${start} (${dur} min, capacity ${capacity}).` });
}

function bookClientIntoClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const conds = [eq(classSessions.date, date), eq(classSessions.status, "scheduled"), like(classSessions.name, `%${cn}%`)];
  const startTime = String(input.startTime || "");
  if (/^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(classSessions.startTime, startTime));
  const found = db.select().from(classSessions).where(and(...conds)).limit(6).all();
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}${startTime ? ` at ${startTime}` : ""}. Create it first or check the details.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (at ${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  const s = found[0];
  const active = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), ne(sessionBookings.status, "cancelled")))
    .all();
  const already = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), eq(sessionBookings.clientId, c.id), ne(sessionBookings.status, "cancelled")))
    .get();
  if (already) return JSON.stringify({ result: `${c.name} is already booked into ${s.name} on ${date} at ${s.startTime}.` });
  if (active.length >= s.capacity) return JSON.stringify({ error: `That class is full (${s.capacity}/${s.capacity}).` });
  db.insert(sessionBookings)
    .values({ sessionId: s.id, clientId: c.id, status: "booked" })
    .onConflictDoUpdate({ target: [sessionBookings.sessionId, sessionBookings.clientId], set: { status: "booked" } })
    .run();
  return JSON.stringify({ result: `Booked ${c.name} into ${s.name} on ${date} at ${s.startTime}.` });
}

// ── Fix / cancel executors ───────────────────────────────────────────────────

function minutesBetween(a: string, b: string): number {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

function updateClientRecord(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.email !== undefined) set.email = str(input.email);
  if (input.phone !== undefined) set.phone = str(input.phone) ?? "";
  if (input.firstName !== undefined && str(input.firstName)) set.firstName = str(input.firstName);
  if (input.lastName !== undefined && str(input.lastName)) set.lastName = str(input.lastName);
  if (Object.keys(set).length === 1) return JSON.stringify({ error: "Nothing to update — give an email, phone or name." });
  db.update(clients).set(set).where(eq(clients.id, c.id)).run();
  return JSON.stringify({ result: `Updated ${c.name}'s details.` });
}

/** Find a single scheduled appointment for a client by date (+ optional time). */
function findClientAppointment(db: ReturnType<typeof tdb>, clientId: number, date: string, startTime?: string) {
  const conds = [eq(appointments.clientId, clientId), eq(appointments.date, date), ne(appointments.status, "cancelled")];
  if (startTime && /^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(appointments.startTime, startTime));
  return db.select().from(appointments).where(and(...conds)).limit(6).all();
}

function cancelAppointment(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findClientAppointment(db, c.id, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No appointment for ${c.name} on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `${c.name} has several appointments on ${date} (${found.map((a) => a.startTime).join(", ")}). Specify the time.` });
  db.update(appointments)
    .set({ status: "cancelled", updatedAt: new Date(), ...appointmentStatusDates(found[0].status, "cancelled", new Date()) })
    .where(eq(appointments.id, found[0].id))
    .run();
  // The payment the booking recorded goes with it (see lib/bookingPayments).
  if (found[0].status !== "cancelled") voidBookingPayments(found[0].id);
  return JSON.stringify({ result: `Cancelled ${c.name}'s appointment on ${date} at ${found[0].startTime}.` });
}

function rescheduleAppointment(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "current date must be YYYY-MM-DD." });
  const found = findClientAppointment(db, c.id, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No appointment for ${c.name} on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `${c.name} has several appointments on ${date} (${found.map((a) => a.startTime).join(", ")}). Specify the time.` });
  const appt = found[0];
  const newDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.newDate || "")) ? String(input.newDate) : appt.date;
  const newStart = /^\d{2}:\d{2}$/.test(String(input.newStartTime || "")) ? String(input.newStartTime) : appt.startTime;
  if (newDate === appt.date && newStart === appt.startTime) return JSON.stringify({ error: "Give a new date or time to move it to." });
  const dur = Math.max(5, minutesBetween(appt.startTime, appt.endTime) || 60);
  let therapyIds: number[] = [];
  try {
    const parsed = JSON.parse(appt.therapyIds ?? "[]");
    if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    // An unreadable list checks as no treatments.
  }
  // Only a new start time is held to the treatment's start times; moving the day keeps the booked time.
  const offPattern = newStart === appt.startTime ? null : runWithTenant(ctx.tenantId, () => offPatternRefusal(newDate, newStart, dur, therapyIds, appt.id));
  if (offPattern) return JSON.stringify({ error: `Cannot move it to ${newDate} at ${newStart}: ${offPattern}` });
  const slot = runWithTenant(ctx.tenantId, () => checkBookingSlot(newDate, newStart, dur, therapyIds, appt.id));
  if (!slot.ok) return JSON.stringify({ error: `Cannot move it to ${newDate} at ${newStart}: ${slot.reason}` });
  db.update(appointments).set({ date: newDate, startTime: newStart, endTime: addMinutes(newStart, dur) }).where(eq(appointments.id, appt.id)).run();
  return JSON.stringify({ result: `Moved ${c.name}'s appointment to ${newDate} at ${newStart}.` });
}

/** Find a single scheduled class by name + date (+ optional time). */
function findScheduledClass(db: ReturnType<typeof tdb>, className: string, date: string, startTime?: string) {
  const conds = [eq(classSessions.date, date), eq(classSessions.status, "scheduled"), like(classSessions.name, `%${className}%`)];
  if (startTime && /^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(classSessions.startTime, startTime));
  return db.select().from(classSessions).where(and(...conds)).limit(6).all();
}

function cancelClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findScheduledClass(db, cn, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  db.update(classSessions).set({ status: "cancelled", updatedAt: new Date() }).where(eq(classSessions.id, found[0].id)).run();
  return JSON.stringify({ result: `Cancelled ${found[0].name} on ${date} at ${found[0].startTime}.` });
}

function cancelBooking(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findScheduledClass(db, cn, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  const s = found[0];
  const booking = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), eq(sessionBookings.clientId, c.id), ne(sessionBookings.status, "cancelled")))
    .get();
  if (!booking) return JSON.stringify({ error: `${c.name} isn't booked into ${s.name} on ${date}.` });
  db.update(sessionBookings).set({ status: "cancelled" }).where(eq(sessionBookings.id, booking.id)).run();
  return JSON.stringify({ result: `Cancelled ${c.name}'s spot in ${s.name} on ${date} at ${s.startTime}.` });
}

function cancelMembership(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const conds = [eq(clientMemberships.clientId, c.id), eq(clientMemberships.status, "active")];
  const term = str(input.planName);
  if (term) conds.push(like(clientMemberships.membershipName, `%${term}%`));
  const active = db.select().from(clientMemberships).where(and(...conds)).all();
  if (active.length === 0) return JSON.stringify({ error: `${c.name} has no active membership${term ? ` matching "${term}"` : ""}.` });
  if (active.length > 1) return JSON.stringify({ error: `${c.name} has several active memberships (${active.map((m) => m.membershipName).join(", ")}). Which one?` });
  db.update(clientMemberships)
    .set({ status: "cancelled", ...membershipStatusDates(active[0].status, "cancelled", new Date()) })
    .where(eq(clientMemberships.id, active[0].id))
    .run();
  return JSON.stringify({ result: `Cancelled ${c.name}'s "${active[0].membershipName}" membership.` });
}

// ── Packages + forms ─────────────────────────────────────────────────────────

async function assignPackage(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.packageName || "").trim();
  const mode = runWithTenant(ctx.tenantId, () => getSchedulingMode());
  const today = iso(new Date());

  if (mode === "appointments") {
    // A clinic sells prepaid sessions of one treatment (Packages > Sell package): the package and its sale.
    const rows = db
      .select()
      .from(packageTemplates)
      .where(and(eq(packageTemplates.isActive, true), like(packageTemplates.name, `%${term}%`)))
      .limit(6)
      .all();
    const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
    if (!matched) {
      const all = db.select({ name: packageTemplates.name }).from(packageTemplates).where(eq(packageTemplates.isActive, true)).all();
      return JSON.stringify({ error: `No package matching "${term}". The packages are: ${all.map((r) => r.name).join(", ") || "none set up"}.` });
    }
    if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple packages match: ${matched.ambiguous.join(", ")}.` });
    const tpl = rows.find((r) => r.id === matched.id)!;
    const method = (["cash", "card", "bank_transfer"] as const).find((m) => m === input.paymentMethod);
    if (!method) {
      return JSON.stringify({ error: `How was "${tpl.name}" paid for? Set paymentMethod to cash, card or bank_transfer (price ${eur(tpl.priceEur)}). It records the sale.` });
    }
    return runWithTenant(ctx.tenantId, async () => {
      const packageId = createPackage({
        clientId: c.id,
        therapyId: tpl.therapyId,
        packageName: tpl.name,
        totalSessions: tpl.totalSessions,
        pricePaidEur: tpl.priceEur,
        expiryDate: expiryFromMonths(tpl.validityMonths),
      });
      if (tpl.priceEur > 0) {
        const [paid] = db.insert(payments)
          .values({ clientId: c.id, packageId, amountEur: tpl.priceEur, paymentMethod: method, notes: `Package: ${tpl.name}` })
          .returning({ id: payments.id })
          .all();
        if (paid) receiptsForRecordedMoney(ctx.tenantId, [{ kind: "payment", id: paid.id }]);
      }
      await logActivity("package.sold", `Package sold: ${tpl.name}`, { packageId, clientId: c.id, voucherId: null });
      try {
        onPaymentRecorded(c.id);
      } catch (err) {
        console.error("[pipeline] package payment hook failed:", err);
      }
      return JSON.stringify({
        result: `Gave ${c.name} the "${tpl.name}" package (${tpl.totalSessions} sessions, use by ${expiryFromMonths(tpl.validityMonths)})${tpl.priceEur > 0 ? `, ${paidWords(method)} (${eur(tpl.priceEur)}) recorded` : ""}.`,
      });
    });
  }

  // A gym's session packages (Products > Packages): end date and activation from the plan.
  const rows = db
    .select({ id: packagePlans.id, name: packagePlans.name, sessionsQuantity: packagePlans.sessionsQuantity, unlimitedSessions: packagePlans.unlimitedSessions })
    .from(packagePlans)
    .where(like(packagePlans.name, `%${term}%`))
    .limit(6)
    .all();
  const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
  if (!matched) return JSON.stringify({ error: `No package matching "${term}". Check the name.` });
  if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple packages match: ${matched.ambiguous.join(", ")}.` });
  const plan = rows.find((r) => r.id === matched.id)!;
  const res = runWithTenant(ctx.tenantId, () => assignSessionPackage({ packageId: plan.id, clientId: c.id, startDate: today }));
  if (!res.ok) return JSON.stringify({ error: `${c.name}: ${res.error}` });
  return JSON.stringify({ result: `Gave ${c.name} the "${plan.name}" package${plan.unlimitedSessions ? " (unlimited sessions)" : ` (${plan.sessionsQuantity} sessions)`}.` });
}

const FORM_TITLES: Record<string, string> = {
  initial: "Initial Questionnaire",
  checkin: "Check-in Form",
  habits: "Daily Habits",
  contact: "Contact Form",
  terms: "Terms & Conditions",
};

function createForm(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const type = String(input.type || "");
  if (!["initial", "checkin", "habits", "contact", "terms"].includes(type)) {
    return JSON.stringify({ error: "type must be one of: initial, checkin, habits, contact, terms." });
  }
  const t = type as "initial" | "checkin" | "habits" | "contact" | "terms";
  const title = String(input.title || "").trim() || FORM_TITLES[t];
  const form = db
    .insert(forms)
    .values({ type: t, title, content: t === "terms" ? str(input.content) : null })
    .returning({ id: forms.id })
    .get();

  const questions = Array.isArray(input.questions) ? input.questions : [];
  const validTypes = ["short", "long", "number", "dropdown", "photo", "video", "metric"];
  let pos = 0;
  for (const q of questions as { label?: unknown; fieldType?: unknown; options?: unknown; required?: unknown }[]) {
    const label = str(q.label);
    if (!label) continue;
    db.insert(formQuestions)
      .values({
        formId: form.id,
        section: "main",
        label,
        fieldType: validTypes.includes(String(q.fieldType)) ? String(q.fieldType) : "short",
        options: str(q.options),
        required: Boolean(q.required),
        position: pos++,
      })
      .run();
  }
  return JSON.stringify({ result: `Created ${t} form "${title}" with ${pos} question(s). Find it under Forms.`, formId: form.id });
}

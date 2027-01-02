import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const clients = sqliteTable("clients", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  phone: text("phone").notNull(),
  dateOfBirth: text("date_of_birth"),
  address: text("address"),
  medicalNotes: text("medical_notes"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  gdprConsent: integer("gdpr_consent", { mode: "boolean" }).default(false),
  gdprConsentDate: integer("gdpr_consent_date", { mode: "timestamp_ms" }),
  /** "coach" (the default) or "diy": a DIY member can run library programs on their own. */
  trainingMode: text("training_mode", { enum: ["coach", "diy"] }).notNull().default("coach"),
  /** The member's display unit. Weights are always stored in kg. */
  weightUnit: text("weight_unit", { enum: ["kg", "lb"] }).notNull().default("kg"),
  /** Their smallest jump in kg: 2.5, 1.25, or 2.26796 (5 lb). */
  plateStepKg: real("plate_step_kg").notNull().default(2.5),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// Synced Gmail messages (both inbound + outbound) for the Communication inbox
// when a tenant connects Gmail. Deduped on gmail_message_id. Linked to a client
// by matching the counterparty address when possible.
export const emailMessages = sqliteTable(
  "email_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    gmailMessageId: text("gmail_message_id").notNull().unique(),
    gmailThreadId: text("gmail_thread_id"),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    toEmail: text("to_email"),
    subject: text("subject"),
    snippet: text("snippet"),
    bodyHtml: text("body_html"),
    bodyText: text("body_text"),
    clientId: integer("client_id"),
    internalDate: integer("internal_date", { mode: "timestamp_ms" }),
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    // Precomputed bulk-mail flag (1 if body_html or body_text contains "unsubscribe"),
    // so inbox badge / list queries never scan multi-MB HTML overflow pages.
    hasUnsubscribe: integer("has_unsubscribe"),
    // Files sent with an outbound email: JSON array of lib/inbox/mediaModel
    // MessageMedia, null when there are none.
    media: text("media"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  // Batch 5a (F2): matches the CREATE INDEX IF NOT EXISTS statements already
  // in ensureTenantTables (lib/db/tenant.ts) — same names, kept in sync.
  (t) => ({
    byThread: index("idx_email_messages_thread").on(t.gmailThreadId),
    byClient: index("idx_email_messages_client").on(t.clientId),
    byDate: index("idx_email_messages_date").on(t.internalDate),
  }),
);

// General-purpose calendar: meetings and any events not tied to the booking
// system. Independent of appointments/timetable.
export const calendarEvents = sqliteTable("calendar_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description"),
  date: text("date").notNull(), // YYYY-MM-DD
  startTime: text("start_time"), // HH:mm (null when all-day)
  endTime: text("end_time"),
  allDay: integer("all_day", { mode: "boolean" }).notNull().default(false),
  location: text("location"),
  color: text("color"), // hex accent for the pill
  createdByUserId: integer("created_by_user_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});

// One-to-one emails sent to a client from the app. Kept as a sent log per client
// so staff can see what was sent, and to feed the Communication Email tab.
export const clientEmails = sqliteTable("client_emails", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status", { enum: ["sent", "failed"] }).notNull().default("sent"),
  providerId: text("provider_id"),
  error: text("error"),
  // Files sent with the email: JSON array of lib/inbox/mediaModel MessageMedia, null when none.
  media: text("media"),
  sentByUserId: integer("sent_by_user_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const therapies = sqliteTable("therapies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  colourHex: text("colour_hex").notNull(),
  defaultDurationMinutes: integer("default_duration_minutes").notNull(),
  defaultPriceEur: real("default_price_eur").notNull(),
  description: text("description"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  // Venue-neutral: 1 = a 1:1 service (clinic default); >1 = a class with
  // multiple spots (gym). Behaviour unchanged until class rosters land later.
  capacity: integer("capacity").notNull().default(1),
  // Staff rota: "whole" = a therapist is with the client the whole time;
  // "setup" = a therapist sets it up and can look after several at once.
  // See @/lib/scheduling/staffDemand.
  staffing: text("staffing", { enum: ["whole", "setup"] }).notNull().default("whole"),
  // Booking pattern (@/lib/scheduling/slotPattern). Starts land where
  // (minutes from midnight - offset) % interval == 0; null interval = the
  // ordinary grid. buffer_minutes = the gap this treatment keeps after a
  // booking; null = the business setting.
  slotIntervalMinutes: integer("slot_interval_minutes"),
  slotOffsetMinutes: integer("slot_offset_minutes"),
  bufferMinutes: integer("buffer_minutes"),
});

/**
 * A thing that can only be in so many places at once: a treatment room, an
 * HBOT chamber, a studio floor. Bookings consume resources; a resource is
 * over-subscribed when overlapping bookings want more of it than it has.
 *
 * This replaces an accident. The old conflict rule was "two appointments
 * clash if they overlap AND share a therapy", which behaves like "one of each
 * therapy at a time" — right for a clinic with one of each machine, wrong for
 * a spa with three massage rooms and wrong for a gym, where every class wants
 * the same floor. Seeding one resource per therapy at concurrency 1 reproduces
 * the old behaviour exactly, so nothing changes until a tenant edits it.
 *
 * `concurrency` is how many bookings can use it at the same time. It is NOT
 * `therapies.capacity` (spots in a class) or `timetable_sessions.capacity`
 * (attendees) — three different numbers, deliberately three different names.
 */
export const resources = sqliteTable("resources", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  /** "space" = a room or floor; "equipment" = a machine, chamber or mat. Presentational only — the arithmetic treats them identically. */
  kind: text("kind", { enum: ["space", "equipment"] }).notNull().default("equipment"),
  concurrency: integer("concurrency").notNull().default(1),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/** What one booking of a therapy takes up. `units` > 1 for a service needing two of something. */
export const therapyResources = sqliteTable(
  "therapy_resources",
  {
    therapyId: integer("therapy_id")
      .notNull()
      .references(() => therapies.id, { onDelete: "cascade" }),
    resourceId: integer("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    units: integer("units").notNull().default(1),
  },
  (t) => ({ pk: primaryKey({ columns: [t.therapyId, t.resourceId] }) }),
);

export const appointments = sqliteTable("appointments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  date: text("date").notNull(), // ISO date YYYY-MM-DD
  startTime: text("start_time").notNull(), // HH:mm
  endTime: text("end_time").notNull(), // HH:mm
  status: text("status", {
    enum: ["scheduled", "confirmed", "completed", "cancelled", "no_show"],
  })
    .notNull()
    .default("scheduled"),
  therapyIds: text("therapy_ids").notNull().default("[]"), // JSON array
  totalPriceEur: real("total_price_eur").notNull().default(0),
  notes: text("notes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  /** When it became cancelled/no_show (status_dates recorder); null otherwise. */
  cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
  /** True when cancelledAt was backfilled from updated_at, not recorded live. */
  cancelledAtApprox: integer("cancelled_at_approx", { mode: "boolean" }).notNull().default(false),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appointmentId: integer("appointment_id")
    .notNull()
    .references(() => appointments.id, { onDelete: "cascade" }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  therapyId: integer("therapy_id")
    .notNull()
    .references(() => therapies.id),
  date: text("date").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  therapistNotes: text("therapist_notes"),
  outcomeRating: integer("outcome_rating"),
  packageId: integer("package_id").references(() => packages.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const packages = sqliteTable("packages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  therapyId: integer("therapy_id")
    .notNull()
    .references(() => therapies.id),
  packageName: text("package_name").notNull(),
  totalSessions: integer("total_sessions").notNull(),
  sessionsUsed: integer("sessions_used").notNull().default(0),
  pricePaidEur: real("price_paid_eur").notNull(),
  purchaseDate: text("purchase_date").notNull(),
  expiryDate: text("expiry_date").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  notes: text("notes"),
  // Venue-neutral: only prepaid_sessions is exercised today; recurring fields
  // exist for gym memberships (sub-project 5).
  planType: text("plan_type", {
    enum: ["prepaid_sessions", "recurring_membership", "drop_in"],
  })
    .notNull()
    .default("prepaid_sessions"),
  billingIntervalMonths: integer("billing_interval_months"),
  recurringPriceEur: real("recurring_price_eur"),
});

export const packageTemplates = sqliteTable("package_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  therapyId: integer("therapy_id")
    .notNull()
    .references(() => therapies.id),
  totalSessions: integer("total_sessions").notNull(),
  priceEur: real("price_eur").notNull(),
  validityMonths: integer("validity_months").notNull().default(12),
  notes: text("notes"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  // Venue-neutral: mirrors packages.plan_type. Only prepaid_sessions is used
  // today; recurring fields are for gym memberships (sub-project 5).
  planType: text("plan_type", {
    enum: ["prepaid_sessions", "recurring_membership", "drop_in"],
  })
    .notNull()
    .default("prepaid_sessions"),
  billingIntervalMonths: integer("billing_interval_months"),
  recurringPriceEur: real("recurring_price_eur"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const giftVouchers = sqliteTable("gift_vouchers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  purchaserName: text("purchaser_name").notNull(),
  purchaserEmail: text("purchaser_email"),
  /** Digits only, as normalizePhone gives it (lib/whatsapp/phone): "353871234567". */
  purchaserPhone: text("purchaser_phone"),
  purchaserClientId: integer("purchaser_client_id").references(() => clients.id),
  recipientName: text("recipient_name"),
  recipientEmail: text("recipient_email"),
  /** Digits only, as normalizePhone gives it. How a voucher is found when its recipient books. */
  recipientPhone: text("recipient_phone"),
  recipientClientId: integer("recipient_client_id").references(() => clients.id),
  therapyId: integer("therapy_id").references(() => therapies.id),
  valueEur: real("value_eur").notNull(),
  balanceEur: real("balance_eur").notNull().default(0),
  isRedeemed: integer("is_redeemed", { mode: "boolean" })
    .notNull()
    .default(false),
  redeemedByClientId: integer("redeemed_by_client_id").references(
    () => clients.id,
  ),
  redeemedAt: integer("redeemed_at", { mode: "timestamp_ms" }),
  purchaseDate: text("purchase_date").notNull(),
  expiryDate: text("expiry_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  /** "staff" = made at the desk; "online" = bought in the voucher store (lib/vouchers). */
  source: text("source", { enum: ["staff", "online"] }).notNull().default("staff"),
  /** "amount" = money with a balance; "treatment" = one session of therapy_id, then used up. */
  kind: text("kind", { enum: ["amount", "treatment"] }).notNull().default("amount"),
  voucherOrderId: integer("voucher_order_id"),
  message: text("message"),
  /** The card's colours (lib/vouchers/model Colourway) as JSON. */
  colourway: text("colourway"),
  /** The unguessable /v/<token> link. Unique when set (partial index in tenant.ts). */
  viewToken: text("view_token"),
  cancelledAt: integer("cancelled_at"),
  /** How a desk sale was paid: cash, card or bank_transfer. Null for online sales and older desk sales. */
  paymentMethod: text("payment_method"),
  /** Last address this voucher was emailed to by staff (cash/phone/desk send or manual resend). */
  emailedTo: text("emailed_to"),
  emailedAt: integer("emailed_at"),
});

export const payments = sqliteTable(
  "payments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    appointmentId: integer("appointment_id").references(() => appointments.id),
    packageId: integer("package_id").references(() => packages.id),
    voucherId: integer("voucher_id").references(() => giftVouchers.id),
    amountEur: real("amount_eur").notNull(),
    paymentMethod: text("payment_method", {
      enum: ["cash", "card", "voucher", "bank_transfer", "package"],
    }).notNull(),
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  // Batch 5a (F2): matches idx_payments_client already in ensureTenantTables.
  (t) => ({ byClient: index("idx_payments_client").on(t.clientId) }),
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const blockOuts = sqliteTable("block_outs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  type: text("type", { enum: ["one_off", "recurring"] }).notNull(),
  date: text("date"), // YYYY-MM-DD for one_off
  endDate: text("end_date"), // optional multi-day one_off range end
  dayOfWeek: integer("day_of_week"), // legacy single-day; superseded by daysOfWeek
  daysOfWeek: text("days_of_week"), // comma-separated 0=Sun..6=Sat for recurring
  /** Optional JSON array of therapy IDs scoped to this block; null = whole business. */
  therapyIds: text("therapy_ids"),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  reason: text("reason").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Daily treatment limits (lib/scheduling/dayLimits): no more than
 * max_bookings bookings of these treatments on a day. Weekly (weekday set)
 * or for one date (date set; replaces the weekly limit it covers).
 */
export const dayLimits = sqliteTable("day_limits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** 0 = Sunday .. 6 = Saturday; null for a one-date limit. */
  weekday: integer("weekday"),
  /** "YYYY-MM-DD"; null for a weekly limit. */
  date: text("date"),
  therapyIdsJson: text("therapy_ids_json").notNull().default("[]"),
  maxBookings: integer("max_bookings").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});
export type DayLimitRow = typeof dayLimits.$inferSelect;

export const leads = sqliteTable("leads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  source: text("source").notNull().default("manual"),
  sourceLeadId: text("source_lead_id"),
  campaign: text("campaign"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  email: text("email"),
  phone: text("phone"),
  therapyInterest: text("therapy_interest"),
  notes: text("notes"),
  rawPayload: text("raw_payload"),
  /** How they arrived the visit they got in touch: JSON Arrival (lib/arrival.ts), or null. */
  arrival: text("arrival"),
  // Do-not-call: set when someone asks not to be phoned again. Checked by
  // lib/voice/dial.ts before every dial, and it is a HARD refusal — an opt-out
  // on a sales call is a legal obligation, not a preference, so it is a column
  // on the lead rather than a stage or a tag that a later automation could
  // move off. Separate from the email `suppressions` table on purpose: an
  // email unsubscribe is not a phone opt-out, and vice versa.
  doNotCall: integer("do_not_call", { mode: "boolean" }).notNull().default(false),
  /**
   * Do not contact (from an import: GoHighLevel's DND, or a "not interested"
   * tag). No follow-up flow starts for the lead (lib/leadFlows/runs.ts
   * startFlow, importedRuns.ts) until a person clears it on the lead page.
   */
  doNotContact: integer("do_not_contact", { mode: "boolean" }).notNull().default(false),
  /**
   * Only in the Inbox: someone who wrote on WhatsApp, Messenger or Instagram
   * and is not a lead (yet). Their messages live on this row, but it is not on
   * any board, counted in lead figures, moved between columns, followed up or
   * announced as a new lead. "Add as lead" (lib/leads addToPipeline) clears it.
   */
  inboxOnly: integer("inbox_only", { mode: "boolean" }).notNull().default(false),
  /**
   * Imported from a lead list with follow-ups off (lib/leads/importList.ts):
   * nobody here is due to send them a first message, so the lead is never
   * "waiting" (lib/firstContact importedNotChased).
   */
  importQuiet: integer("import_quiet", { mode: "boolean" }).notNull().default(false),
  // Lead score (lib/leadScore.ts): readiness to buy out of 100 and the next
  // step, from Jev. Null until first scored. Writing them never touches updatedAt.
  leadScore: integer("lead_score"),
  leadNextStep: text("lead_next_step"),
  leadScoredAt: integer("lead_scored_at"),
  /**
   * Why the lead was moved to the Hot lead stage automatically: "replied",
   * or what its score picked up ("asked to book", "keen to talk", "showing
   * intent"). Shown on the card. Null when it got there by hand or not yet.
   */
  hotReason: text("hot_reason"),
  /**
   * When the lead agreed to marketing (news and offers), epoch ms; null = no.
   * Only the Long-term nurture flow needs it (lib/leadFlows/consent.ts).
   * Cleared by an unsubscribe.
   */
  marketingConsentAt: integer("marketing_consent_at"),
  /** How it was given: "form", "api" (a lead posted in with it), or "staff". */
  marketingConsentSource: text("marketing_consent_source"),
  /** The staff member (control-plane user id) this lead is assigned to; null = nobody. */
  assignedUserId: integer("assigned_user_id"),
  status: text("status", {
    enum: ["new", "contacted", "replied", "booked", "lost"],
  })
    .notNull()
    .default("new"),
  // Single, mutually-exclusive customer-journey stage (the segmentation funnel).
  // Forward-only auto-advance via lib/pipeline/stage.ts; supersedes `status`.
  pipelineStage: text("pipeline_stage", {
    enum: [
      "new_lead",
      "hot_lead",
      "consultation_booked",
      "no_show",
      "attended",
      "sale",
      "repeat_customer",
      "lapsed",
      "lost",
    ],
  })
    .notNull()
    .default("new_lead"),
  // Pipeline Management: the editable-stage FK. Supersedes `pipelineStage` (which
  // is frozen: kept for backfill + rollback, dual-written during transition).
  stageId: integer("stage_id").references(() => pipelineStages.id),
  /** The board this lead is worked on. 1 = the default pipeline. */
  pipelineId: integer("pipeline_id").notNull().default(1),
  clientId: integer("client_id").references(() => clients.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Per-tenant, editable pipeline stages (Pipeline Management). Replaces the
 * hardcoded 9-stage vocabulary in lib/pipeline/stages.ts. `role` (nullable) is
 * one of the fixed StageRole values and is unique-per-tenant where set — it's
 * how the auto-advance engine targets a stage without depending on its name.
 * `position` drives board order + funnel advancement.
 */
/**
 * A pipeline is a board: its own ordered stages, its own leads. Every tenant
 * has one default pipeline (id 1, seeded by migration 0005) that all of
 * today's stages and leads belong to, and every campaign gets one of its own
 * at creation -- "the same nurture sequence for all campaigns but different
 * pipelines" -- so a campaign's sign-ups are worked on their own board
 * rather than filtered out of the main one. Stages are cloned from the
 * default pipeline at creation, so a campaign board opens looking like the
 * one the operator already knows.
 */
// (tenants.archivedAt is declared on the control-plane `tenants` table in
// db/control.ts's DDL; the drizzle table for it lives in this file too --
// see `tenants` above.)

export const pipelines = sqliteTable("pipelines", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  /** The campaign this board was made for, or null for the default board. */
  campaignId: integer("campaign_id"),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});
export type Pipeline = typeof pipelines.$inferSelect;

export const pipelineStages = sqliteTable(
  "pipeline_stages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    pipelineId: integer("pipeline_id").notNull().default(1),
    name: text("name").notNull(),
    colour: text("colour").notNull(),
    position: integer("position").notNull(),
    role: text("role"), // StageRole | null; app-enforced unique-where-set PER PIPELINE
    /** FollowUpKey | null (lib/pipeline/followUpColumns.ts); unique per pipeline where set. */
    systemKey: text("system_key"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byPipelineRole: uniqueIndex("idx_pipeline_stages_pipeline_role").on(t.pipelineId, t.role),
    byPipelineKey: uniqueIndex("idx_pipeline_stages_pipeline_key").on(t.pipelineId, t.systemKey),
  }),
);

/**
 * AI-triage columns shared by lead_messages and client_messages. Populated on
 * inbound rows by the triage pipeline; all null until a message is triaged.
 * Factory (not a shared object) so each table gets its own column builders.
 */
const triageColumns = () => ({
  aiCategory: text("ai_category", {
    enum: [
      "new_lead",
      "booking",
      "existing_client",
      "faq",
      "sensitive",
      "spam",
      "other",
    ],
  }),
  aiPriority: text("ai_priority", { enum: ["high", "normal", "low"] }),
  aiSummary: text("ai_summary"),
  aiConfidence: real("ai_confidence"),
  aiSensitive: integer("ai_sensitive", { mode: "boolean" }),
  aiTriagedAt: integer("ai_triaged_at", { mode: "timestamp_ms" }),
  autoReplyStatus: text("auto_reply_status", {
    enum: ["none", "drafted", "auto_sent", "held", "approved"],
  })
    .notNull()
    .default("none"),
  aiSuggestedReply: text("ai_suggested_reply"),
});

export const leadMessages = sqliteTable(
  "lead_messages",
  {
    ...triageColumns(),
    id: integer("id").primaryKey({ autoIncrement: true }),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    direction: text("direction", {
      enum: ["outbound", "inbound", "note"],
    }).notNull(),
    channel: text("channel", {
      enum: ["email", "sms", "whatsapp", "messenger", "instagram", "call", "manual", "system"],
    }),
    content: text("content").notNull(),
    aiGenerated: integer("ai_generated", { mode: "boolean" })
      .notNull()
      .default(false),
    // Set when sent via a real transport (e.g. WhatsApp bridge). Null = log-only.
    providerMessageId: text("provider_message_id"),
    status: text("status", {
      enum: ["queued", "sent", "delivered", "read", "failed"],
    }),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    // Photos, videos, voice notes and files that came with the message: a JSON
    // array of lib/inbox/mediaModel MessageMedia, null when there are none.
    media: text("media"),
    // "phone": sent from the business's own WhatsApp (the phone, or an earlier
    // tool such as GoHighLevel), not through Adonis. Null otherwise.
    origin: text("origin"),
    // Why an outbound message did not go (status "failed"), e.g. one file of
    // several the channel refused. Null otherwise.
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  // Batch 5a (F2): matches idx_lead_messages_lead already in ensureTenantTables.
  (t) => ({ byLead: index("idx_lead_messages_lead").on(t.leadId) }),
);

/**
 * A Messenger or Instagram DM sender, linked to the lead or client their
 * messages thread under. DM senders have no phone or email, so this is how an
 * inbound DM finds its conversation and how a reply finds its recipient.
 * `externalId` is Meta's page-scoped id (PSID for Messenger, IGSID for
 * Instagram), unique per (channel, page). `lastInboundAt` drives Meta's reply
 * window (24h standard, 7 days for a human reply).
 */
export const socialContacts = sqliteTable(
  "social_contacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    channel: text("channel", { enum: ["messenger", "instagram"] }).notNull(),
    externalId: text("external_id").notNull(),
    pageId: text("page_id").notNull(),
    ownerType: text("owner_type", { enum: ["lead", "client"] }).notNull(),
    ownerId: integer("owner_id").notNull(),
    name: text("name"),
    username: text("username"),
    lastInboundAt: integer("last_inbound_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byExternal: uniqueIndex("ux_social_contacts_external").on(t.channel, t.externalId, t.pageId),
    byOwner: index("idx_social_contacts_owner").on(t.ownerType, t.ownerId),
  }),
);

/**
 * Meta ad campaigns built in the ads manager (lib/ads). The plan is kept as
 * JSON (`spec`, lib/ads/spec.ts CampaignSpec) because it is one tree edited as
 * a whole; `metaIds` records what Meta created for it (campaign, form, ad sets,
 * ads) so pause/resume/budget/results can address it. Ads run on the
 * business's OWN ad account; Meta bills them. Status: draft -> launching ->
 * active | paused, or error (what went wrong in `error`), archived when done.
 */
export const adCampaigns = sqliteTable(
  "ad_campaigns",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    adAccountId: text("ad_account_id").notNull(),
    pageId: text("page_id"),
    name: text("name").notNull(),
    objective: text("objective").notNull(),
    status: text("status", { enum: ["draft", "launching", "active", "paused", "error", "archived"] }).notNull().default("draft"),
    spec: text("spec").notNull(),
    metaIds: text("meta_ids"),
    error: text("error"),
    insights: text("insights"),
    insightsAt: integer("insights_at", { mode: "timestamp_ms" }),
    launchedAt: integer("launched_at", { mode: "timestamp_ms" }),
    createdBy: text("created_by"),
    /**
     * The marketing campaign (campaigns.id) these ads are part of, or null.
     * Lead-form ads have no landing page link, so their leads and spend reach
     * the campaign through this (lib/ads/campaignLink.ts).
     */
    campaignId: integer("campaign_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byStatus: index("idx_ad_campaigns_status").on(t.status) }),
);

/**
 * One follower count per day per channel ("facebook" | "instagram"), taken by
 * the daily job and on dashboard load. Meta only reports today's count, so
 * this is how follower growth over time exists at all (recorder
 * "social_followers").
 */
export const socialFollowersDaily = sqliteTable(
  "social_followers_daily",
  {
    day: text("day").notNull(),
    channel: text("channel").notNull(),
    followers: integer("followers").notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.day, t.channel] }) }),
);

/** Conversation messages for clients/members (mirrors lead_messages). */
export const clientMessages = sqliteTable(
  "client_messages",
  {
    ...triageColumns(),
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    direction: text("direction", {
      enum: ["outbound", "inbound", "note"],
    }).notNull(),
    channel: text("channel", {
      enum: ["email", "sms", "whatsapp", "messenger", "instagram", "call", "manual", "system"],
    }),
    content: text("content").notNull(),
    aiGenerated: integer("ai_generated", { mode: "boolean" })
      .notNull()
      .default(false),
    providerMessageId: text("provider_message_id"),
    status: text("status", {
      enum: ["queued", "sent", "delivered", "read", "failed"],
    }),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    // Same as lead_messages.media.
    media: text("media"),
    // Same as lead_messages.origin.
    origin: text("origin"),
    // Same as lead_messages.error.
    error: text("error"),
    // An inbound chat message the client owns but a linked lead wrote (that
    // lead's number or DM contact, lib/messaging/conversationOwner): a reply
    // goes to that lead's number. Null when the client wrote, or not known.
    viaLeadId: integer("via_lead_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  // Batch 5a (F2): matches idx_client_messages_client already in ensureTenantTables.
  (t) => ({ byClient: index("idx_client_messages_client").on(t.clientId) }),
);

/** AI inbox: tag vocabulary — controlled core tags plus AI-suggested tags. */
export const tags = sqliteTable("tags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  label: text("label").notNull(),
  slug: text("slug").notNull().unique(),
  color: text("color"),
  isCore: integer("is_core", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/** AI inbox: conversation↔tag links, polymorphic over lead/client conversations. */
export const conversationTags = sqliteTable("conversation_tags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ownerType: text("owner_type", { enum: ["lead", "client"] }).notNull(),
  ownerId: integer("owner_id").notNull(),
  tagId: integer("tag_id")
    .notNull()
    .references(() => tags.id, { onDelete: "cascade" }),
  addedBy: text("added_by", { enum: ["ai", "user"] })
    .notNull()
    .default("ai"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Inbox: when staff last opened (or replied to) a WhatsApp / Messenger /
 * Instagram conversation. A conversation is unread while its latest inbound
 * message is newer than this (lib/conversation). Same owner key as
 * conversation_tags; a conversation's read time is the latest across channels.
 */
export const conversationReads = sqliteTable(
  "conversation_reads",
  {
    ownerType: text("owner_type", { enum: ["lead", "client"] }).notNull(),
    ownerId: integer("owner_id").notNull(),
    channel: text("channel").notNull(),
    readAt: integer("read_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.ownerType, t.ownerId, t.channel] }) }),
);

/**
 * Control-plane: the registry of businesses (tenants). Lives in control.db, not
 * a tenant DB. Each tenant's business data lives in its own SQLite file at
 * `dbFile`.
 */
export const tenants = sqliteTable("tenants", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  dbFile: text("db_file").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  /**
   * When this business was archived: logins closed, site not served, nothing
   * charged, data intact. Null for a live tenant. A dated job purges the
   * data 30 days after this, and an owner can restore inside that window.
   * See lib/platform/lifecycle.
   */
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  name: text("name"),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["admin", "staff"] }).notNull().default("staff"),
  // Control-plane: which business this user belongs to, and whether they're a
  // platform-level super-admin (manages tenants). Nullable for migration safety.
  tenantId: integer("tenant_id").references(() => tenants.id),
  /**
   * Which platform-console role this user holds: "owner" (everything,
   * including deleting a tenant, refunds, price overrides, kill switches and
   * managing platform staff) or "manager" (everything else). NULL on a user
   * who is not platform staff at all -- `isPlatformAdmin` stays the on/off
   * switch, this says what they may do once they are in. See lib/platform/roles.
   */
  platformRole: text("platform_role", { enum: ["owner", "manager"] }),
  isPlatformAdmin: integer("is_platform_admin", { mode: "boolean" })
    .notNull()
    .default(false),
  mustChangePassword: integer("must_change_password", { mode: "boolean" })
    .notNull()
    .default(false),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // Multi-account identity: which tenant this session is currently "in". NULL =
  // a multi-clinic user who hasn't picked yet (→ /select-account). Resolved per
  // request by getCurrentTenant() / getCurrentMembership().
  activeTenantId: integer("active_tenant_id").references(() => tenants.id),
  /**
   * Set when this session was created by platform staff opening a tenant from
   * the console, and carrying the reason they gave. The tenant app shows a
   * banner for the whole life of such a session, so nobody -- staff or
   * operator looking over their shoulder -- mistakes it for the client's own
   * login. See lib/platform/openToken and components/layout/ImpersonationBanner.
   */
  impersonatedBy: integer("impersonated_by").references(() => users.id),
  impersonationReason: text("impersonation_reason"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// ── Client app auth (control plane) ───────────────────────────────────────────
// Clients log into the mobile app (`/app`). Credentials live in the control
// plane keyed by email → (tenant, client row in that tenant's DB), so a client
// can sign in without knowing their gym's hostname.
export const clientCredentials = sqliteTable("client_credentials", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  tenantId: integer("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  clientId: integer("client_id").notNull(), // logical ref into tenant DB's clients table
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});

export const clientSessions = sqliteTable("client_sessions", {
  id: text("id").primaryKey(),
  credentialId: integer("credential_id")
    .notNull()
    .references(() => clientCredentials.id, { onDelete: "cascade" }),
  tenantId: integer("tenant_id").notNull(),
  clientId: integer("client_id").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});

export const clientSwitchHandoffs = sqliteTable("client_switch_handoffs", {
  token: text("token").primaryKey(),
  credentialId: integer("credential_id")
    .notNull()
    .references(() => clientCredentials.id, { onDelete: "cascade" }),
  tenantId: integer("tenant_id").notNull(),
  clientId: integer("client_id").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});

// Client-app password resets + first-password invites. A single-use, expiring
// token bound to a client_credentials row. Powers both the migration bulk-invite
// ("set your password") and the client forgot-password flow. Mirrors the shape
// of user_invites; lives in the control plane.
export const clientPasswordResets = sqliteTable("client_password_resets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  credentialId: integer("credential_id")
    .notNull()
    .references(() => clientCredentials.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type ClientPasswordReset = typeof clientPasswordResets.$inferSelect;
export type NewClientPasswordReset = typeof clientPasswordResets.$inferInsert;

// Staff (operator) password resets — the `users`-table analogue of
// client_password_resets above (mirrors it exactly, keyed to users instead
// of client_credentials). Powers the signed-out "Forgot password?" flow on
// /login (/forgot-password -> emailed token -> /reset-password).
export const userPasswordResets = sqliteTable("user_password_resets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type UserPasswordReset = typeof userPasswordResets.$inferSelect;
export type NewUserPasswordReset = typeof userPasswordResets.$inferInsert;

// Staff invitations: a pending "set your password" link emailed to a new team
// member. The identity + membership are created up-front (so they show in the
// roster as pending); accepting the invite just sets their password + activates.
export const userInvites = sqliteTable("user_invites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(),
  email: text("email").notNull(),
  tenantId: integer("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["admin", "staff"] }).notNull().default("staff"),
  invitedByUserId: integer("invited_by_user_id").references(() => users.id),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// A tenant's connected Google/Gmail account (OAuth). One per tenant. Tokens are
// stored ENCRYPTED (see lib/google/tokenCrypto). Used to send + read email so a
// business can use their own Gmail as the comms address.
export const gmailConnections = sqliteTable("gmail_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: integer("tenant_id")
    .notNull()
    .unique()
    .references(() => tenants.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token"),
  tokenExpiry: integer("token_expiry", { mode: "timestamp_ms" }),
  scope: text("scope"),
  historyId: text("history_id"),
  lastSyncAt: integer("last_sync_at", { mode: "timestamp_ms" }),
  connectedByUserId: integer("connected_by_user_id").references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// A tenant's connected Google Business Profile, plus Search Console and
// Analytics from the same sign-in (lib/google/business). Control plane, one
// per tenant, tokens ENCRYPTED. Mirrors the DDL in lib/db/control.ts.
/** Control plane: a member's connected wearable, tokens encrypted (lib/wearables). */
export const wearableConnections = sqliteTable("wearable_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: integer("tenant_id").notNull(),
  clientId: integer("client_id").notNull(),
  provider: text("provider", { enum: ["fitbit", "garmin", "oura", "whoop", "polar", "withings"] }).notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  expiresAt: integer("expires_at"),
  externalUserId: text("external_user_id"),
  connectedAt: integer("connected_at").notNull(),
  lastSyncAt: integer("last_sync_at"),
  lastError: text("last_error"),
});

/** Tenant: one day of readings from one of a member's devices (lib/wearables/store.ts). */
export const wearableDays = sqliteTable(
  "wearable_days",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    day: text("day").notNull(),
    steps: integer("steps"),
    activeKcal: integer("active_kcal"),
    restingHr: integer("resting_hr"),
    hrvMs: integer("hrv_ms"),
    sleepMinutes: integer("sleep_minutes"),
    sleepScore: integer("sleep_score"),
    readiness: integer("readiness"),
    weightKg: real("weight_kg"),
    bodyFatPct: real("body_fat_pct"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("idx_wearable_days_uniq").on(t.clientId, t.provider, t.day) }),
);

export const googleBusinessConnections = sqliteTable("google_business_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: integer("tenant_id")
    .notNull()
    .unique()
    .references(() => tenants.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token"),
  tokenExpiry: integer("token_expiry", { mode: "timestamp_ms" }),
  scope: text("scope"),
  accountName: text("account_name"),
  locationName: text("location_name"),
  locationTitle: text("location_title"),
  searchConsoleSite: text("search_console_site"),
  ga4Property: text("ga4_property"),
  ga4PropertyName: text("ga4_property_name"),
  reviewsSyncedAt: integer("reviews_synced_at", { mode: "timestamp_ms" }),
  connectedByUserId: integer("connected_by_user_id").references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// An ad made in Content Studio: an image ad (three versions, each a
// carousel_sets row in three sizes) or a video ad (a video project cut as an
// ad). Tenant plane; mirrors the DDL in lib/db/tenant.ts.
export const adCreatives = sqliteTable("ad_creatives", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["image", "video"] }).notNull().default("image"),
  /** JSON AdBrief. */
  brief: text("brief").notNull().default("{}"),
  /** 'writing' | 'failed' | null, like carousel_sets.generation_status. */
  status: text("status"),
  stage: text("stage"),
  error: text("error"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  videoProjectId: integer("video_project_id"),
  /** Video ads: JSON AdCopy[] (image ads keep copy per version design). */
  copy: text("copy"),
  /** Video ads: JSON { "9:16"?: filename, "1:1"?: filename } in the project's folder. */
  videoOutputs: text("video_outputs"),
  /** When the operator saved it to the ad library; null when not saved. */
  savedAt: integer("saved_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});
export type AdCreative = typeof adCreatives.$inferSelect;

// Google reviews of the business, synced from its Business Profile (tenant
// plane). review_name is Google's id ("accounts/1/locations/2/reviews/x").
export const googleReviews = sqliteTable("google_reviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  reviewName: text("review_name").notNull().unique(),
  reviewer: text("reviewer").notNull(),
  photoUrl: text("photo_url"),
  rating: integer("rating").notNull(),
  comment: text("comment").notNull().default(""),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  reply: text("reply"),
  repliedAt: integer("replied_at", { mode: "timestamp_ms" }),
  isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
  syncedAt: integer("synced_at", { mode: "timestamp_ms" }).notNull(),
});
export type GoogleReview = typeof googleReviews.$inferSelect;

// A tenant's connected IMAP/SMTP mailbox (generic, non-Gmail) — the "bring
// your own mailbox" alternative to gmail_connections above, for businesses on
// e.g. Microsoft 365 or cPanel/Hostinger hosted email. One per tenant. The
// mailbox password is stored ENCRYPTED (see lib/google/tokenCrypto — the same
// AES-256-GCM helper Gmail's OAuth tokens use, applied to a plain password
// here instead of a token).
export const imapConnections = sqliteTable("imap_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: integer("tenant_id")
    .notNull()
    .unique()
    .references(() => tenants.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  imapHost: text("imap_host").notNull(),
  imapPort: integer("imap_port").notNull(),
  imapSecure: integer("imap_secure", { mode: "boolean" }).notNull().default(true),
  smtpHost: text("smtp_host").notNull(),
  smtpPort: integer("smtp_port").notNull(),
  smtpSecure: integer("smtp_secure", { mode: "boolean" }).notNull().default(true),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  fromName: text("from_name"),
  lastSyncAt: integer("last_sync_at", { mode: "timestamp_ms" }),
  connectedByUserId: integer("connected_by_user_id").references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// Control-plane: per-tenant API keys for server-to-server integrations
// (Zapier/Make/Facebook lead-gen → the inbound-leads webhook). Only the sha256
// HASH of a key is stored (key_hash); the raw key is shown to the admin once at
// creation. key_prefix is the non-secret leading slice for identifying a key in
// the UI. A verified key routes an inbound request to its owning tenant.
export const apiKeys = sqliteTable("api_keys", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: integer("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  keyHash: text("key_hash").notNull().unique(),
  keyPrefix: text("key_prefix").notNull(),
  label: text("label"),
  scopes: text("scopes").notNull().default("leads"),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
});

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

// Control-plane: append-only ledger of email-credit balance changes (grants,
// spends, adjustments, auto-topups) for the GHL-style email marketing add-on
// (Task 1 — credit ledger + pricing; see lib/email/credits.ts). Every write
// happens inside the SAME controlSqlite transaction as the email_credits
// balance mutation it records, with balance_after_cents set to the resulting
// balance — so replaying rows in id order always reconstructs a consistent
// balance history. No FK on tenant_id (mirrors email_credits, both intentionally
// unscoped by tenant lifecycle so the money trail outlives offboarding). Has a
// Drizzle def (unlike email_credits, which stays raw-SQL/tenant_billing style)
// because this table is queried richly — credits.ts itself still reads/writes
// it via controlSqlite directly, matching ai/usage.ts's + apiKeys.ts's style.
export const emailCreditLedger = sqliteTable(
  "email_credit_ledger",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tenantId: integer("tenant_id").notNull(),
    deltaCents: integer("delta_cents").notNull(),
    reason: text("reason").notNull(), // 'topup' | 'send' | 'adjustment' | 'refund' | 'auto_topup'
    campaignId: integer("campaign_id"),
    balanceAfterCents: integer("balance_after_cents").notNull(),
    note: text("note"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    tenantIdx: index("idx_email_credit_ledger_tenant").on(t.tenantId, t.createdAt),
  }),
);

export type EmailCreditLedgerEntry = typeof emailCreditLedger.$inferSelect;
export type NewEmailCreditLedgerEntry = typeof emailCreditLedger.$inferInsert;

export type ClientCredential = typeof clientCredentials.$inferSelect;
export type ClientSession = typeof clientSessions.$inferSelect;

/**
 * Multi-account identity: a person's (users) access to one clinic (tenants) with
 * a per-clinic role. Replaces the single users.tenant_id/users.role binding — one
 * identity can hold many memberships. UNIQUE(user_id, tenant_id): at most one
 * membership per person per clinic.
 */
export const memberships = sqliteTable(
  "memberships",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["admin", "staff"] }).notNull().default("staff"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    userTenantUnique: uniqueIndex("idx_memberships_user_tenant").on(
      t.userId,
      t.tenantId,
    ),
    tenantIdx: index("idx_memberships_tenant").on(t.tenantId),
  }),
);

export const videoProjects = sqliteTable("video_projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  aspectRatio: text("aspect_ratio", { enum: ["9:16", "1:1"] }).notNull(),
  targetSeconds: integer("target_seconds").notNull().default(45),
  toneNotes: text("tone_notes"),
  status: text("status", {
    enum: [
      "queued",
      "transcribing",
      "transcribed",
      "planning",
      "rendering",
      "rendered",
      "failed",
    ],
  })
    .notNull()
    .default("queued"),
  error: text("error"),
  /** Live human-readable stage while a library reel or render is in flight (e.g. "Rendering scene 3 of 7"). */
  generationStage: text("generation_stage"),
  transcriptJson: text("transcript_json"),
  planJson: text("plan_json"),
  /**
   * The editable edit document for the CapCut-style editor:
   * `{ mainSegments: {sourceStart,sourceEnd}[], brollInserts: [...] }`.
   * Null on legacy projects — synthesized from planJson + auto-trim on open.
   */
  timelineJson: text("timeline_json"),
  outputFilename: text("output_filename"),
  captionFont: text("caption_font").notNull().default("Arial Black"),
  musicFilename: text("music_filename"),
  musicVolume: real("music_volume").notNull().default(0.2),
  autoTrimSilence: integer("auto_trim_silence", { mode: "boolean" })
    .notNull()
    .default(false),
  showIntroOutro: integer("show_intro_outro", { mode: "boolean" })
    .notNull()
    .default(false),
  introDurationSec: real("intro_duration_sec").notNull().default(1.6),
  /**
   * JSON-serialised post-production style, audio, caption, framing and motion
   * graphics config (see `@/lib/video/styleModel`). Null on legacy projects.
   */
  editConfigJson: text("edit_config_json"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const videoAssets = sqliteTable("video_assets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id")
    .notNull()
    .references(() => videoProjects.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["main", "broll"] }).notNull(),
  filename: text("filename").notNull(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  durationSeconds: real("duration_seconds"),
  width: integer("width"),
  height: integer("height"),
  /** Display rotation in degrees (0/90/180/270). Used to transpose at render. */
  rotation: integer("rotation").notNull().default(0),
  /**
   * The rotation that came from the FILE'S OWN metadata (the mp4 display
   * matrix), which the BROWSER applies by itself when it plays the raw file.
   * `rotation` above is the EFFECTIVE/desired rotation — the metadata value at
   * upload, or whatever the operator later set. Keeping the two apart lets the
   * preview rotate by only the delta the browser has not already applied
   * (`rotation - metaRotation`), while the renderer keeps using the full
   * `rotation` because it opts out of the matrix with `-noautorotate`.
   */
  metaRotation: integer("meta_rotation").notNull().default(0),
  /**
   * AI-suggested clockwise rotation for footage shot with the camera turned on
   * its side (no rotation metadata to read). Purely a SUGGESTION shown to the
   * operator — `rotation` above is what the renderer uses, and only a confirmed
   * choice writes to it. 0 = no suggestion.
   */
  suggestedRotation: integer("suggested_rotation").notNull().default(0),
  /**
   * AI b-roll generation state. Null for uploaded clips (the normal case).
   * A generated clip is inserted as 'generating' with no file yet, so the
   * editor can show it in the tray while fal renders it, then flips to
   * 'ready' (filename populated) or 'failed' (genError set).
   */
  genStatus: text("gen_status", { enum: ["generating", "ready", "failed"] }),
  /** The prompt used to animate the source photo (shown as the clip's label). */
  genPrompt: text("gen_prompt"),
  /** Why generation failed, for the retry affordance. */
  genError: text("gen_error"),
  /** Vision summary JSON: `{ summary, tags, bestStartSec, cropOffsetX? }`. */
  visionSummary: text("vision_summary"),
  /** Parent asset ID for non-destructive video-to-video edits. */
  sourceAssetId: integer("source_asset_id"),
  /** Generative video provider id (e.g. runway_gen4, runway_aleph, fal_kling_26, fal_kling_o1). */
  genProvider: text("gen_provider"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const libraryFolders = sqliteTable("library_folders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  parentId: integer("parent_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const imageLibraryAssets = sqliteTable("image_library_assets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  filename: text("filename").notNull(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  // 'image' | 'video' — the library is a unified media pool.
  kind: text("kind").notNull().default("image"),
  sizeBytes: integer("size_bytes").notNull(),
  width: integer("width"),
  height: integer("height"),
  label: text("label"),
  folderId: integer("folder_id").references(() => libraryFolders.id, {
    onDelete: "set null",
  }),
  /** Concise 1-sentence vision description of what is actually in the photo. */
  aiDescription: text("ai_description"),
  /** JSON array of lowercase subject/scene tags (e.g. ["hbot","chamber","client"]). */
  aiTags: text("ai_tags"),
  /** Horizontal focal point (0 = left edge, 0.5 = center, 1 = right edge) for smart cropping. */
  focalX: real("focal_x"),
  /** Vertical focal point (0 = top edge, 0.5 = center, 1 = bottom edge) for smart cropping. */
  focalY: real("focal_y"),
  /** Usability rating for social graphics (1 = poor/unusable, 5 = crisp hero shot). */
  aiQuality: integer("ai_quality"),
  /** Operator toggle: when true, AI auto-selection will never pick this photo. */
  excludeFromAi: integer("exclude_from_ai", { mode: "boolean" }).notNull().default(false),
  /** Timestamp when vision tagging last ran on this asset. */
  aiIndexedAt: integer("ai_indexed_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const carouselSets = sqliteTable("carousel_sets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  /** Draw the tenant's uploaded logo on every slide of this design (preview + export). */
  showLogo: integer("show_logo", { mode: "boolean" }).notNull().default(true),
  /**
   * Where a DETACHED generation has got to: 'writing' while the AI run is in
   * flight, 'failed' when it gave up, null when there is nothing running (the
   * ordinary state, and what a finished run clears itself back to).
   *
   * Persisted rather than held in the request because the run outlives the
   * request that started it -- an operator who navigates away mid-generation
   * must be able to come back and find it, which is exactly what used to be
   * lost.
   */
  generationStatus: text("generation_status"),
  /** Why the last detached generation failed. Shown in the editor, cleared on the next run. */
  generationError: text("generation_error"),
  /** When the current run started, so a 'writing' left behind by a restarted
   *  process can be recognised as dead rather than spun on forever. */
  generationStartedAt: integer("generation_started_at", { mode: "timestamp_ms" }),
  /** What the current run is doing right now, in the operator's words. A
   *  two-to-four-minute wait with no account of itself reads as a hang -- it
   *  was reported as one. Cleared when the run ends. */
  generationStage: text("generation_stage"),
  /** Set when this design is one version of an ad (lib/ads/creatives). */
  adCreativeId: integer("ad_creative_id"),
  /** Which version of the ad (1-3). */
  adVariant: integer("ad_variant"),
  /** JSON AdCopy: that version's angle, primary text, headline, description, button. */
  adCopy: text("ad_copy"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const carouselSlides = sqliteTable("carousel_slides", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  carouselSetId: integer("carousel_set_id")
    .notNull()
    .references(() => carouselSets.id, { onDelete: "cascade" }),
  /**
   * Independent carousel slot inside a design. Lets a single design hold
   * multiple carousels — each keyed by the template tab the user clicked when
   * generating (e.g. 'carousel-cover', 'carousel-content', 'question-hook').
   * Defaults to 'default' for single-image designs and legacy data.
   */
  slotKey: text("slot_key").notNull().default("default"),
  slideOrder: integer("slide_order").notNull().default(0),
  templateId: text("template_id").notNull(),
  aspectRatio: text("aspect_ratio", {
    enum: ["1:1", "9:16", "4:5"],
  }).notNull(),
  headingText: text("heading_text").notNull().default(""),
  /**
   * Operator override on the heading's size, as a multiplier on the template's
   * own auto-fit ceiling. 1 = the template's own sizing. Templates auto-fit a
   * heading DOWNWARDS from a fixed start size, so a short heading renders at
   * that start size even when there's room for far more — this raises the
   * ceiling. It does not grant extra lines, so it can't overflow the block.
   */
  headingScale: real("heading_scale").notNull().default(1),
  bodyText: text("body_text").notNull().default(""),
  tagline: text("tagline"),
  /**
   * Caption for the post that this slide belongs to. By convention, we only
   * store the caption on slide[0] of each slot — that's the carousel's
   * caption, used when posting to social. Other slides keep this empty.
   */
  caption: text("caption").notNull().default(""),
  /** Font family override (font id from lib/image/fonts.ts). Null = template default. */
  headingFont: text("heading_font"),
  bodyFont: text("body_font"),
  accentColor: text("accent_color").notNull().default("#2c6ce0"),
  // Solid background colour used when no background photo is set (nullable).
  backgroundColor: text("background_color"),
  backgroundAssetId: integer("background_asset_id").references(
    () => imageLibraryAssets.id,
    { onDelete: "set null" },
  ),
  /**
   * Asset id per photo slot as a JSON array, index 0 being slot 1. Null when
   * the slide has at most one photograph -- background_asset_id above already
   * says which, and leaving it null keeps every row written before
   * two-photograph slides indistinguishable from one written after.
   * See lib/image/photoAssetIds.ts.
   */
  photoAssetIds: text("photo_asset_ids"),
  backgroundFit: text("background_fit", {
    enum: ["cover", "contain"],
  })
    .notNull()
    .default("cover"),
  backgroundOffsetX: real("background_offset_x").notNull().default(0.5),
  backgroundOffsetY: real("background_offset_y").notNull().default(0.5),
  backgroundZoom: real("background_zoom").notNull().default(1),
  /** AI background generation state: null = never generated, else 'generating' | 'ready' | 'failed'. */
  imageStatus: text("image_status", { enum: ["generating", "ready", "failed"] }),
  /** The prompt last used for this slide's AI background (Regenerate reuses it; Edit-prompt overwrites it).
   *  On a designed slide this is SLOT 1's scene; the generate path sends this
   *  string straight to an image model, so it never holds a list. */
  imagePrompt: text("image_prompt"),
  /**
   * The scene the design asked for per photo slot, as a JSON array of strings,
   * index 0 being slot 1. Null when the slide has at most one scene --
   * image_prompt above already holds it, and leaving this null keeps every row
   * written before two-photograph slides indistinguishable from one written
   * after. See lib/image/photoScenes.ts.
   */
  photoScenes: text("photo_scenes"),
  /** Operator-visible message when image_status = 'failed'. */
  imageError: text("image_error"),
  /**
   * An AI-composed layout, as a serialized LayoutSpec (see
   * lib/design/grammar.ts). Null for every slide on one of the fixed
   * templates, which is all of them until a tenant has a design system.
   *
   * It holds STRUCTURE only — archetype, ground, photo treatment, which type
   * level each slot uses, spans, rule placement. CONTENT and COLOUR stay in
   * the columns above, so a composed slide is edited with exactly the
   * controls a template slide has and retyping a heading invalidates nothing.
   * `template_id` is notNull, so a composed slide stores the sentinel
   * 'composed' there.
   */
  layoutJson: text("layout_json"),
  /**
   * The AI-authored HTML for a designed slide, and the SOURCE OF TRUTH for it:
   * the PNG is derived, so a slide can be re-rendered later -- a font change, a
   * new aspect ratio, a fix to the renderer -- without paying the model again.
   */
  designHtml: text("design_html"),
  /**
   * Structured JSON slide spec compiled into `design_html` by the brand-kit
   * archetype engine (lib/design/archetypes.ts). Null for legacy raw-HTML or
   * fixed-template slides; enables clean focal-point tweaks, vision QA patches,
   * and fast archetype swaps without losing content structure.
   */
  archetypeSpec: text("archetype_spec"),
  /**
   * Filename of the PNG rendered from `design_html`, in data/renders. This is
   * what the editor shows AND what the operator exports: the same bytes, which
   * is how preview equals export for a designed slide.
   */
  renderFilename: text("render_filename"),
  /** A template slide as the editor drew it, saved for posting (see tenant.ts). */
  snapshotFilename: text("snapshot_filename"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * A design booked to go out on social at a time. This is the internal half of
 * scheduling: the row, the time, the channels, and an honest status. The
 * other half -- actually posting -- is behind lib/social/publisher.ts, which
 * is a no-op until a Meta connection exists (App Review pending). Until then
 * a due post stays "scheduled" with a reason on it, and the moment a
 * connection is stored the same ticker publishes it. Nothing here has to
 * change for that.
 */
export const scheduledPosts = sqliteTable(
  "scheduled_posts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    carouselSetId: integer("carousel_set_id")
      .notNull()
      .references(() => carouselSets.id, { onDelete: "cascade" }),
    /** The campaign this post belongs to, when it came from a kit. */
    campaignId: integer("campaign_id"),
    /** JSON array of "facebook" | "instagram". */
    channels: text("channels").notNull().default('["facebook","instagram"]'),
    scheduledFor: integer("scheduled_for", { mode: "timestamp_ms" }).notNull(),
    status: text("status", { enum: ["scheduled", "posting", "posted", "failed", "cancelled"] })
      .notNull()
      .default("scheduled"),
    /** Why the last attempt did not post (e.g. no Meta connection yet). */
    error: text("error"),
    lastAttemptAt: integer("last_attempt_at", { mode: "timestamp_ms" }),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }),
    /** JSON of the platform ids a successful publish returned. */
    externalRefs: text("external_refs"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ due: index("idx_scheduled_posts_due").on(t.status, t.scheduledFor) }),
);
export type ScheduledPost = typeof scheduledPosts.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────
// Campaign Engine (Slice 1 + Slice 2): a seasonal campaign kit the Marketing
// agent builds one artifact at a time (offer, landing page, blog, socials,
// emails, ad copy, video script). `campaigns` is the kit container;
// `campaign_assets` is one row per artifact, ordered by sort_order, moving
// pending -> drafted -> approved. externalKind/externalId optionally point at
// the row a later "materialise" task created (a blog_posts / carousel_sets /
// email_campaigns row) once an asset is approved and published into its home
// module — landing_page has no external home (Slice 2: it renders straight
// from the asset row on a public route instead).
// ─────────────────────────────────────────────────────────────────────────────

export const campaigns = sqliteTable("campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  season: text("season"),
  startsOn: text("starts_on"), // ISO date or null
  endsOn: text("ends_on"),
  offer: text("offer").notNull().default(""),
  adSpendCents: integer("ad_spend_cents").notNull().default(0),
  /** Landing-page view counter (this task) — bumped by the public
   *  `/site/<slug>/c/<campaignSlug>` route (via incrementCampaignViews,
   *  lib/campaigns/store.ts) once per genuinely-served render, never on a
   *  404/not-found. Powers the metrics panel's funnel strip + view→lead rate. */
  landingViews: integer("landing_views").notNull().default(0),
  /** When set, the campaign's offers show only to visitors with ?k=<this> (the ad link). */
  offerAccessKey: text("offer_access_key"),
  status: text("status", {
    enum: ["building", "ready", "active", "complete", "archived"],
  })
    .notNull()
    .default("building"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const campaignAssets = sqliteTable("campaign_assets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  campaignId: integer("campaign_id")
    .notNull()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  kind: text("kind", {
    enum: ["offer", "landing_page", "blog", "social", "google_post", "email", "ad_copy", "video_script"],
  }).notNull(),
  title: text("title").notNull().default(""),
  body: text("body").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status", {
    enum: ["pending", "drafted", "approved"],
  })
    .notNull()
    .default("pending"),
  externalKind: text("external_kind", {
    enum: ["blog_post", "carousel_set", "email_campaign", "ad_creative"],
  }),
  externalId: integer("external_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});
export type Campaign = typeof campaigns.$inferSelect;
export type CampaignAsset = typeof campaignAssets.$inferSelect;

/**
 * A Meta campaign on the business's ad account that is part of a marketing
 * campaign: launched in AdonisAgent or made in Meta Ads Manager. Its lead-form
 * leads and spend count on the campaign page (lib/ads/campaignLink.ts). A
 * draft that is not on Meta yet keeps its link on ad_campaigns.campaign_id.
 */
export const metaCampaignLinks = sqliteTable("meta_campaign_links", {
  metaCampaignId: text("meta_campaign_id").primaryKey(),
  campaignId: integer("campaign_id")
    .notNull()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const blogPosts = sqliteTable("blog_posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  inputMode: text("input_mode", {
    enum: ["prompt", "therapy", "video"],
  }).notNull(),
  sourceVideoProjectId: integer("source_video_project_id").references(
    () => videoProjects.id,
    { onDelete: "set null" },
  ),
  sourceTherapyId: integer("source_therapy_id").references(() => therapies.id, {
    onDelete: "set null",
  }),
  prompt: text("prompt"),
  tone: text("tone"),
  targetWords: integer("target_words").notNull().default(700),
  content: text("content"),
  status: text("status", {
    enum: ["generating", "ready", "failed"],
  })
    .notNull()
    .default("generating"),
  error: text("error"),
  // CMS extensions (site scoping + SEO + publish lifecycle).
  siteId: integer("site_id").references(() => sites.id, {
    onDelete: "cascade",
  }),
  slug: text("slug"),
  excerpt: text("excerpt"),
  // Hero/cover image shown at the top of the post + on list cards. Stores a
  // public media URL (from the shared CMS library, /library-media/…), plus its
  // frame aspect ratio (CSS value, e.g. "16 / 9") and focal point
  // (object-position, e.g. "50% 30%") so tall images can be cropped nicely.
  coverImageUrl: text("cover_image_url"),
  coverAspect: text("cover_aspect"),
  coverPosition: text("cover_position"),
  seoTitle: text("seo_title"),
  seoDescription: text("seo_description"),
  ogImageAssetId: integer("og_image_asset_id").references(
    () => mediaAssets.id,
    { onDelete: "set null" },
  ),
  publishState: text("publish_state", {
    enum: ["draft", "scheduled", "published"],
  })
    .notNull()
    .default("draft"),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  scheduledFor: integer("scheduled_for", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Every published version of a page, newest last.
 *
 * A page used to have exactly one body, so any write was irreversible — and
 * that is the only reason the deploy sync had to lock a whole page the
 * moment a person edited it. With a history, an overwrite is recoverable and
 * the lock can be a preference rather than a necessity.
 *
 * `body` is the WHOLE stored block (head + content + tail), not just the
 * editable middle: restoring half a page would leave its stylesheet and its
 * markup from different moments.
 */
export const pageRevisions = sqliteTable(
  "page_revisions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** Who or what wrote it. "baseline" is the state found before history existed. */
    source: text("source", {
      enum: ["studio", "agent", "deploy", "restore", "baseline"],
    })
      .notNull()
      .default("studio"),
    createdBy: integer("created_by"),
    note: text("note"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byPage: index("idx_page_revisions_page").on(t.siteId, t.pageId, t.createdAt),
  }),
);

export const activityLog = sqliteTable(
  "activity_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    meta: text("meta"),
    actor: text("actor"),
    leadId: integer("lead_id"),
    clientId: integer("client_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byLead: index("idx_activity_log_lead_created").on(t.leadId, t.createdAt),
    byClient: index("idx_activity_log_client_created").on(t.clientId, t.createdAt),
  }),
);

// ============ Email marketing (tenant plane) ============
// GHL-style email marketing add-on (Task 2 — contacts + suppressions + CSV
// import; Task 1 built the money side, lib/email/credits.ts). `contacts` is
// the tenant's mailing list; `suppressions` is a hard do-not-email gate
// (unsubscribe/bounce/complaint/manual) that import — and later, sending —
// must always consult. Both keyed by lower(email) so case-insensitive
// matches can't create duplicate rows.
export const contacts = sqliteTable(
  "contacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email").notNull(),
    name: text("name"),
    phone: text("phone"),
    tags: text("tags"), // JSON string[]
    status: text("status", {
      enum: ["subscribed", "unsubscribed", "bounced", "complained", "cleaned"],
    })
      .notNull()
      .default("subscribed"),
    source: text("source"),
    subscribedAt: integer("subscribed_at", { mode: "timestamp_ms" }),
    unsubscribedAt: integer("unsubscribed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  // Matches the CREATE UNIQUE INDEX / CREATE INDEX statements already in
  // ensureTenantTables (lib/db/tenant.ts) — same names, kept in sync (see the
  // discipline comment on email_messages above).
  (t) => ({
    emailUnique: uniqueIndex("idx_contacts_email").on(sql`lower(${t.email})`),
    byStatus: index("idx_contacts_status").on(t.status),
  }),
);

export const suppressions = sqliteTable(
  "suppressions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email").notNull(),
    reason: text("reason", {
      enum: ["unsubscribe", "bounce", "complaint", "manual"],
    }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    emailUnique: uniqueIndex("idx_suppressions_email").on(sql`lower(${t.email})`),
  }),
);

export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;
export type Suppression = typeof suppressions.$inferSelect;
export type NewSuppression = typeof suppressions.$inferInsert;

// Email marketing (Task 3 — CampaignSender adapter + Mailgun + sending-domain
// connect; see lib/marketing/sender/ + lib/marketing/domains.ts). One row =
// the tenant's one active sending domain. "One per tenant" is enforced at the
// application layer (domains.ts's connectDomain: update-if-exists, else
// insert) rather than a DB constraint — unlike gmail_connections/
// imap_connections (control-plane, UNIQUE(tenant_id)), this table lives
// INSIDE the tenant's own db file, so there's no tenant_id column to hang a
// uniqueness constraint off; the file itself is already the tenant scope.
// dns_records is the provider's returned sending DNS records (SPF/DKIM/
// tracking CNAME), JSON-stringified verbatim so the UI can render exactly
// what it asked the tenant to publish. Matches the CREATE TABLE already in
// ensureTenantTables (lib/db/tenant.ts).
export const sendingDomains = sqliteTable("sending_domains", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  domain: text("domain").notNull(),
  mailgunDomainId: text("mailgun_domain_id"),
  state: text("state", { enum: ["unverified", "verified", "failed"] })
    .notNull()
    .default("unverified"),
  dnsRecords: text("dns_records"), // JSON string: {type,name,value}[]
  verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type SendingDomain = typeof sendingDomains.$inferSelect;
export type NewSendingDomain = typeof sendingDomains.$inferInsert;

// Email marketing (Task 4 — campaign model + builder + AI draft; see
// lib/marketing/campaigns.ts + lib/ai/draftCampaign.ts). One row per
// campaign. `audience` is a small JSON discriminated union
// ({kind:'all_subscribed'} | {kind:'tag',tag}) resolved against `contacts`
// on demand by resolveAudience — never denormalized here. `body_html`
// stores the RAW drafted/typed body (plain text or light markup), NOT the
// final wrapped email — the later throttled-send task (Task 5+) is what
// pipes it through textToParagraphs -> renderEmailShell (lib/email.ts) at
// send time, so it stays editable in the composer. `cursor` is the resume
// offset that same later task advances; `stats` is the JSON counts blob it
// maintains — both inert until then. Draft-only editing (a 'sending'/'sent'
// campaign is immutable) is enforced at the application layer
// (campaigns.ts's updateCampaign), not a DB constraint. Matches the CREATE
// TABLE already in ensureTenantTables (lib/db/tenant.ts).
export const emailCampaigns = sqliteTable("email_campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  subject: text("subject").notNull(),
  preheader: text("preheader"),
  fromName: text("from_name").notNull(),
  fromEmail: text("from_email").notNull(),
  bodyHtml: text("body_html").notNull(),
  audience: text("audience").notNull(), // JSON {kind:'all_subscribed'} | {kind:'tag', tag:'...'}
  status: text("status", {
    // "scheduled": a draft with a send time, sent by the dispatch ticker
    // (lib/dispatch/ticker.ts) when that time comes.
    enum: ["draft", "scheduled", "sending", "sent", "paused", "failed"],
  })
    .notNull()
    .default("draft"),
  cursor: integer("cursor").notNull().default(0),
  stats: text("stats"), // JSON counts, written by the later send task
  scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
  sentAt: integer("sent_at", { mode: "timestamp_ms" }),
  // No .references() — created_by points at a control-plane users.id, which
  // can't be a real FK from a tenant-plane table (different SQLite file);
  // same reasoning as clientEmails.sentByUserId / calendarEvents.createdByUserId.
  createdBy: integer("created_by"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// Per-recipient send record for a campaign — one row per contact/email a
// campaign was (or will be) sent to. Written by the later throttled-send
// task (Task 5+); this task only defines the shape. provider_message_id
// (Mailgun's id) is how Task 7's webhook resolves an inbound delivery/open/
// click/bounce/complaint/unsubscribe event back to this row (hence the
// index). campaign_id/contact_id deliberately have NO .references() here,
// verbatim to the brief's own DDL rather than "fixing" it — same "trust the
// literal DDL over silently improving it" precedent Task 1 documented for
// its own ledger tables. Matches the CREATE TABLE already in
// ensureTenantTables (lib/db/tenant.ts).
export const campaignSends = sqliteTable(
  "campaign_sends",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id").notNull(),
    contactId: integer("contact_id"),
    email: text("email").notNull(),
    providerMessageId: text("provider_message_id"),
    status: text("status", {
      enum: [
        "queued",
        "sent",
        "delivered",
        "bounced",
        "complained",
        "opened",
        "clicked",
        "unsubscribed",
        "failed",
      ],
    })
      .notNull()
      .default("queued"),
    error: text("error"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byCampaign: index("idx_campaign_sends_campaign").on(t.campaignId),
    byMsgId: index("idx_campaign_sends_msgid").on(t.providerMessageId),
    // Review fix (Task 5): turns a racing double-send (two overlapping
    // runCampaignSend invocations both passing the resolveEligibleRecipients
    // pre-filter before either has inserted) into a DB no-op instead of a
    // duplicate send+charge — see send.ts's onConflictDoNothing insert.
    // Same index name as the CREATE UNIQUE INDEX in tenant.ts's
    // ensureTenantTables — kept in sync.
    campaignContactUnique: uniqueIndex("idx_campaign_sends_unique").on(t.campaignId, t.contactId),
  }),
);

export type EmailCampaign = typeof emailCampaigns.$inferSelect;
export type NewEmailCampaign = typeof emailCampaigns.$inferInsert;
export type CampaignSend = typeof campaignSends.$inferSelect;
export type NewCampaignSend = typeof campaignSends.$inferInsert;

// ============ CMS (multi-site) — tenant plane ============

export const sites = sqliteTable("sites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  linkedTenantSlug: text("linked_tenant_slug"),
  primaryHost: text("primary_host"),
  /**
   * The site's Meta (Facebook) Pixel id, or null.
   *
   * Per SITE rather than per tenant: an agency tenant can run several
   * clients' websites, and one client's ad account must never receive
   * another's traffic.
   */
  metaPixelId: text("meta_pixel_id"),
  /**
   * The site's Google tag: a GTM container (GTM-…), a GA4 measurement id
   * (G-…) or a Google Ads conversion id (AW-…). One field for all three
   * because a site has one Google tag; if a business uses GTM, its GA4 goes
   * inside the container rather than on the page a second time.
   */
  googleTagId: text("google_tag_id"),
  /**
   * The Google Search Console verification token, rendered as a meta tag.
   *
   * Not tracking and NOT behind consent: it sets no cookie and identifies
   * nobody. It is how you get told a domain migration went wrong — pages
   * dropping out of the index, old URLs not redirecting — which is exactly
   * the moment it is needed.
   */
  googleSiteVerification: text("google_site_verification"),
  /**
   * Meta Conversions API access token for this site's Pixel, sealed with the
   * platform key (lib/google/tokenCrypto). A secret: never sent to a browser.
   * Generated in Meta Events Manager > the Pixel > Settings.
   */
  metaCapiToken: text("meta_capi_token"),
  /** Events Manager's "Test events" code; while set, events show there (and are not counted). */
  metaCapiTestCode: text("meta_capi_test_code"),
  defaultLocale: text("default_locale").notNull().default("en"),
  themeJson: text("theme_json"),
  status: text("status", { enum: ["draft", "live"] })
    .notNull()
    .default("draft"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const mediaAssets = sqliteTable(
  "media_assets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    alt: text("alt"),
    label: text("label"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ bySite: index("idx_media_assets_site").on(t.siteId) }),
);

export const pages = sqliteTable(
  "pages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    pageKey: text("page_key").notNull(),
    path: text("path").notNull(),
    title: text("title"),
    templateId: text("template_id").notNull(),
    status: text("status", { enum: ["draft", "published"] })
      .notNull()
      .default("draft"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    sortOrder: integer("sort_order").notNull().default(0),
    showInSitemap: integer("show_in_sitemap", { mode: "boolean" })
      .notNull()
      .default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    bySite: index("idx_pages_site").on(t.siteId),
    sitePath: uniqueIndex("ux_pages_site_path").on(t.siteId, t.path),
  }),
);

export const contentBlocks = sqliteTable(
  "content_blocks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["text", "richtext", "image", "html"] })
      .notNull()
      .default("richtext"),
    value: text("value"),
    mediaAssetId: integer("media_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    updatedBy: integer("updated_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    lookup: index("idx_content_blocks_lookup").on(t.siteId, t.pageId, t.name),
  }),
);

export const seoMeta = sqliteTable(
  "seo_meta",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    canonicalUrl: text("canonical_url"),
    ogImageAssetId: integer("og_image_asset_id").references(
      () => mediaAssets.id,
      { onDelete: "set null" },
    ),
    robots: text("robots").notNull().default("index,follow"),
    jsonLd: text("json_ld"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byPage: uniqueIndex("ux_seo_meta_page").on(t.siteId, t.pageId) }),
);

export const siteRequests = sqliteTable("site_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  businessName: text("business_name").notNull(),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  notes: text("notes"),
  status: text("status", { enum: ["new", "approved", "declined", "fulfilled"] })
    .notNull()
    .default("new"),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// ============ CMS host routing — control plane ============

/** A business's connected Stripe account (control plane; see lib/stripe/connection.ts). */
export const stripeConnections = sqliteTable("stripe_connections", {
  tenantId: integer("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().unique(),
  livemode: integer("livemode", { mode: "boolean" }).notNull().default(false),
  displayName: text("display_name"),
  email: text("email"),
  chargesEnabled: integer("charges_enabled", { mode: "boolean" }).notNull().default(false),
  connectedAt: integer("connected_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** A business's connected GoCardless Partner merchant account (control plane; see lib/gocardless/connection.ts). */
export const gocardlessConnections = sqliteTable("gocardless_connections", {
  tenantId: integer("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  organisationId: text("organisation_id").notNull().unique(),
  creditorId: text("creditor_id"),
  creditorName: text("creditor_name"),
  email: text("email"),
  /** AES-256-GCM encrypted OAuth access token via lib/google/tokenCrypto. */
  accessToken: text("access_token").notNull(),
  environment: text("environment").notNull().default("sandbox"),
  /** JSON array of enabled Direct Debit schemes, e.g. ["sepa_core","bacs"]. */
  schemes: text("schemes").notNull().default("[]"),
  verificationStatus: text("verification_status").notNull().default("in_review"),
  connectedAt: integer("connected_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const siteDomains = sqliteTable(
  "site_domains",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    host: text("host").notNull().unique(),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    siteId: integer("site_id").notNull(),
    isPrimary: integer("is_primary", { mode: "boolean" })
      .notNull()
      .default(false),
    // Ownership proof: DNS TXT record `_adonisagent-verify.<host>` must carry
    // verifyToken before resolveHost honours the mapping. NULL verifiedAt =
    // pending (rows predating verification were grandfathered as verified).
    verifyToken: text("verify_token"),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
    // Last request for this host through the Cloudflare Worker (domain is live).
    proxiedSeenAt: integer("proxied_seen_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byTenantSite: index("idx_site_domains_tenant_site").on(
      t.tenantId,
      t.siteId,
    ),
  }),
);

// Public form-share routing (Batch 4c, improvement-plan-2026-08.md Theme D5) —
// the same problem as site_domains above, one level down: a contact form's
// `share_slug` (tenant db: forms.share_slug) is only unique WITHIN its own
// tenant's forms table, so an unauthenticated `/f/<slug>` request can't know
// which tenant DB to open from the slug alone. This control-plane table maps
// the (globally unique) slug straight to {tenantId, formId} — one indexed
// read, no scanning every tenant. Kept in sync by saveForm()/deleteForm()
// (lib/forms.ts) whenever a contact form's share_slug is created/rotated/removed.
export const formShareLinks = sqliteTable(
  "form_share_links",
  {
    shareSlug: text("share_slug").primaryKey(),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    formId: integer("form_id").notNull(), // logical ref into that tenant db's forms table
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byTenantForm: index("idx_form_share_links_tenant_form").on(t.tenantId, t.formId),
  }),
);

export type FormShareLink = typeof formShareLinks.$inferSelect;

export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;
export type Therapy = typeof therapies.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type NewAppointment = typeof appointments.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type Package = typeof packages.$inferSelect;
export type NewPackage = typeof packages.$inferInsert;
export type PackageTemplate = typeof packageTemplates.$inferSelect;
export type NewPackageTemplate = typeof packageTemplates.$inferInsert;
export type Voucher = typeof giftVouchers.$inferSelect;
export type NewVoucher = typeof giftVouchers.$inferInsert;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
export type ActivityEntry = typeof activityLog.$inferSelect;
export type Setting = typeof settings.$inferSelect;
export type BlockOut = typeof blockOuts.$inferSelect;
export type NewBlockOut = typeof blockOuts.$inferInsert;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type LeadMessage = typeof leadMessages.$inferSelect;
export type NewLeadMessage = typeof leadMessages.$inferInsert;
export type ClientMessage = typeof clientMessages.$inferSelect;
export type NewClientMessage = typeof clientMessages.$inferInsert;
export type Tag = typeof tags.$inferSelect;
export type NewTag = typeof tags.$inferInsert;
export type ConversationTag = typeof conversationTags.$inferSelect;
export type NewConversationTag = typeof conversationTags.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type AuthSession = typeof authSessions.$inferSelect;
export type NewAuthSession = typeof authSessions.$inferInsert;
export type VideoProject = typeof videoProjects.$inferSelect;
export type NewVideoProject = typeof videoProjects.$inferInsert;
export type VideoAsset = typeof videoAssets.$inferSelect;
export type NewVideoAsset = typeof videoAssets.$inferInsert;
export type BlogPost = typeof blogPosts.$inferSelect;
export type NewBlogPost = typeof blogPosts.$inferInsert;
export type LibraryFolder = typeof libraryFolders.$inferSelect;
export type NewLibraryFolder = typeof libraryFolders.$inferInsert;
export type ImageLibraryAsset = typeof imageLibraryAssets.$inferSelect;
export type NewImageLibraryAsset = typeof imageLibraryAssets.$inferInsert;
export type CarouselSet = typeof carouselSets.$inferSelect;
export type NewCarouselSet = typeof carouselSets.$inferInsert;
export type CarouselSlide = typeof carouselSlides.$inferSelect;
export type NewCarouselSlide = typeof carouselSlides.$inferInsert;
export type Site = typeof sites.$inferSelect;
export type NewSite = typeof sites.$inferInsert;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type NewMediaAsset = typeof mediaAssets.$inferInsert;
export type Page = typeof pages.$inferSelect;
export type NewPage = typeof pages.$inferInsert;
export type ContentBlock = typeof contentBlocks.$inferSelect;
export type NewContentBlock = typeof contentBlocks.$inferInsert;
export type SeoMeta = typeof seoMeta.$inferSelect;
export type NewSeoMeta = typeof seoMeta.$inferInsert;
export type SiteDomain = typeof siteDomains.$inferSelect;
export type NewSiteDomain = typeof siteDomains.$inferInsert;
export type SiteRequest = typeof siteRequests.$inferSelect;
export type NewSiteRequest = typeof siteRequests.$inferInsert;
export type BlockKind = ContentBlock["kind"];

// ─────────────────────────────────────────────────────────────────────────────
// Timetable / program management. Group class scheduling: a recurring class
// definition (class_schedules) materializes dated occurrences (class_sessions)
// that clients book into (session_bookings). Named class_* to avoid the existing
// auth `sessions`.
// ─────────────────────────────────────────────────────────────────────────────

export const classSchedules = sqliteTable("class_schedules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category"),
  color: text("color").notNull().default("#3b82f6"),
  capacity: integer("capacity").notNull().default(1),
  location: text("location"),
  instructor: text("instructor"),
  staffId: integer("staff_id").references(() => staff.id, { onDelete: "set null" }),
  visibility: text("visibility", {
    enum: ["public", "clients", "private"],
  })
    .notNull()
    .default("public"),
  /** CSV of weekday numbers 0–6 (Sun–Sat), e.g. "1,3,5". */
  daysOfWeek: text("days_of_week").notNull(),
  startTime: text("start_time").notNull(), // HH:mm
  durationMin: integer("duration_min").notNull().default(60),
  startDate: text("start_date").notNull(), // YYYY-MM-DD — recurrence begins
  endDate: text("end_date"), // nullable = open-ended
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  /** False for free classes (e.g. mobility, fitness testing) that do not consume membership or package credits. */
  requiresCredit: integer("requires_credit", { mode: "boolean" }).notNull().default(true),
  /** Optional per-class booking cutoff override in minutes before start. */
  bookingCutoffMinutes: integer("booking_cutoff_minutes"),
  /** Optional per-class cancellation cutoff override in minutes before start. */
  cancelCutoffMinutes: integer("cancel_cutoff_minutes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const classSessions = sqliteTable(
  "class_sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Null for a one-off session; set when generated from a schedule. */
    scheduleId: integer("schedule_id").references(() => classSchedules.id, {
      onDelete: "set null",
    }),
    date: text("date").notNull(), // YYYY-MM-DD
    startTime: text("start_time").notNull(), // HH:mm
    endTime: text("end_time").notNull(), // HH:mm
    name: text("name").notNull(),
    description: text("description"),
    category: text("category"),
    color: text("color").notNull().default("#3b82f6"),
    capacity: integer("capacity").notNull().default(1),
    location: text("location"),
    instructor: text("instructor"),
    staffId: integer("staff_id").references(() => staff.id, { onDelete: "set null" }),
    visibility: text("visibility", {
      enum: ["public", "clients", "private"],
    })
      .notNull()
      .default("public"),
    status: text("status", { enum: ["scheduled", "cancelled"] })
      .notNull()
      .default("scheduled"),
    /** False for free classes that do not consume membership or package credits. */
    requiresCredit: integer("requires_credit", { mode: "boolean" }).notNull().default(true),
    /** Optional per-class booking cutoff override in minutes before start. */
    bookingCutoffMinutes: integer("booking_cutoff_minutes"),
    /** Optional per-class cancellation cutoff override in minutes before start. */
    cancelCutoffMinutes: integer("cancel_cutoff_minutes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byDate: index("idx_class_sessions_date").on(t.date),
    // Prevents duplicate materialization of a recurring occurrence. One-off
    // sessions have a null schedule_id (nulls are distinct), so they never clash.
    bySlot: uniqueIndex("idx_class_sessions_schedule_slot").on(
      t.scheduleId,
      t.date,
      t.startTime,
    ),
  }),
);

export const sessionBookings = sqliteTable(
  "session_bookings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: integer("session_id")
      .notNull()
      .references(() => classSessions.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["booked", "attended", "no_show", "cancelled"],
    })
      .notNull()
      .default("booked"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    uniq: uniqueIndex("idx_session_bookings_unique").on(t.sessionId, t.clientId),
    bySession: index("idx_session_bookings_session").on(t.sessionId),
  }),
);

export type ClassSchedule = typeof classSchedules.$inferSelect;
export type NewClassSchedule = typeof classSchedules.$inferInsert;
export type ClassSession = typeof classSessions.$inferSelect;
export type NewClassSession = typeof classSessions.$inferInsert;
export type SessionBooking = typeof sessionBookings.$inferSelect;
export type NewSessionBooking = typeof sessionBookings.$inferInsert;

// ── Memberships (recurring products) ──────────────────────────────────────────

export const membershipPlans = sqliteTable("membership_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  /** Price charged each billing cycle, in cents. */
  priceCents: integer("price_cents").notNull().default(0),
  billingInterval: text("billing_interval", { enum: ["day", "week", "month", "year"] })
    .notNull()
    .default("month"),
  /** e.g. every 4 weeks -> billingInterval=week, billingCount=4. */
  billingCount: integer("billing_count").notNull().default(1),
  unlimitedSessions: integer("unlimited_sessions", { mode: "boolean" }).notNull().default(false),
  /** Sessions allowed per usage period (ignored when unlimited). */
  sessionsQuantity: integer("sessions_quantity").notNull().default(1),
  /** When true, session allowance resets on the billing cycle; when false, uses usageInterval + usageCount. */
  syncUsageInterval: integer("sync_usage_interval", { mode: "boolean" }).notNull().default(true),
  usageInterval: text("usage_interval", { enum: ["day", "week", "month", "year"] }),
  usageCount: integer("usage_count"),
  /** Day of month (1..28) to pro-rate first payment to; null = off. */
  proRateDay: integer("pro_rate_day"),
  /** YYYY-MM-DD when presale ends; null = off. Mutually exclusive with proRateDay. */
  presaleEnds: text("presale_ends"),
  visibility: text("visibility", { enum: ["public", "all", "private"] }).notNull().default("all"),
  joiningFeeCents: integer("joining_fee_cents").notNull().default(0),
  openAccess: integer("open_access", { mode: "boolean" }).notNull().default(false),
  priorityBooking: integer("priority_booking", { mode: "boolean" }).notNull().default(false),
  priorityBookingCount: integer("priority_booking_count").notNull().default(1),
  priorityBookingUnit: text("priority_booking_unit", {
    enum: ["minute", "hour", "day", "week"],
  })
    .notNull()
    .default("day"),
  /** 0 = off; 1..10 = number of linked clients permitted under this membership. */
  linkedClientsLimit: integer("linked_clients_limit").notNull().default(0),
  forSale: integer("for_sale", { mode: "boolean" }).notNull().default(true),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const clientMemberships = sqliteTable(
  "client_memberships",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    membershipId: integer("membership_id").references(() => membershipPlans.id, {
      onDelete: "set null",
    }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Snapshots so the record survives catalog edits/deletes. */
    membershipName: text("membership_name").notNull(),
    priceCents: integer("price_cents").notNull().default(0),
    status: text("status", { enum: ["active", "frozen", "ending", "expired", "cancelled"] })
      .notNull()
      .default("active"),
    startDate: text("start_date").notNull(),
    nextBillingDate: text("next_billing_date"),
    /** YYYY-MM-DD end date used when status is ending or expired. */
    endDate: text("end_date"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    stripeStatus: text("stripe_status"),
    gocardlessCustomerId: text("gocardless_customer_id"),
    gocardlessMandateId: text("gocardless_mandate_id"),
    gocardlessSubscriptionId: text("gocardless_subscription_id"),
    gocardlessStatus: text("gocardless_status"),
    gocardlessBillingRequestId: text("gocardless_billing_request_id"),
    billingMigratedAt: integer("billing_migrated_at", { mode: "timestamp_ms" }),
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    /** When it moved into expired/cancelled (status_dates recorder); null while active/frozen/ending. */
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    /**
     * Billing cycle snapshot. Null reads the plan's cycle; set on sign-up, and
     * on existing holders when the plan's cycle is edited (lib/memberships).
     */
    billingInterval: text("billing_interval", { enum: ["day", "week", "month", "year"] }),
    billingCount: integer("billing_count"),
  },
  (t) => ({
    byClient: index("idx_client_memberships_client").on(t.clientId),
    byMembership: index("idx_client_memberships_membership").on(t.membershipId),
    byStripeSub: index("idx_client_memberships_stripe_sub").on(t.stripeSubscriptionId),
  }),
);

export const membershipBillingEvents = sqliteTable(
  "membership_billing_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    stripeEventId: text("stripe_event_id").notNull().unique(),
    stripeInvoiceId: text("stripe_invoice_id"),
    clientMembershipId: integer("client_membership_id").references(() => clientMemberships.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type").notNull(),
    amountCents: integer("amount_cents").notNull().default(0),
    status: text("status").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byMembership: index("idx_membership_billing_events_membership").on(t.clientMembershipId),
  }),
);

export type MembershipPlan = typeof membershipPlans.$inferSelect;
export type NewMembershipPlan = typeof membershipPlans.$inferInsert;
export type ClientMembership = typeof clientMemberships.$inferSelect;
export type NewClientMembership = typeof clientMemberships.$inferInsert;
export type MembershipBillingEvent = typeof membershipBillingEvents.$inferSelect;
export type NewMembershipBillingEvent = typeof membershipBillingEvents.$inferInsert;

// ── Session Packages (prepaid credit bundles) ─────────────────────────────────

export const packagePlans = sqliteTable("package_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  priceCents: integer("price_cents").notNull().default(0),
  unlimitedSessions: integer("unlimited_sessions", { mode: "boolean" }).notNull().default(false),
  /** Number of session credits in the bundle (ignored when unlimited). */
  sessionsQuantity: integer("sessions_quantity").notNull().default(1),
  unlimitedDuration: integer("unlimited_duration", { mode: "boolean" }).notNull().default(false),
  /** Validity after purchase, e.g. 4 weeks -> interval=week, count=4. */
  expirationCount: integer("expiration_count").notNull().default(1),
  expirationInterval: text("expiration_interval", { enum: ["day", "week", "month", "year"] })
    .notNull()
    .default("month"),
  singlePurchase: integer("single_purchase", { mode: "boolean" }).notNull().default(false),
  activateOnFirstBooking: integer("activate_on_first_booking", { mode: "boolean" })
    .notNull()
    .default(false),
  autoRenewal: integer("auto_renewal", { mode: "boolean" }).notNull().default(false),
  restrictToMembers: integer("restrict_to_members", { mode: "boolean" }).notNull().default(false),
  /** Nullable JSON array of membership_plans IDs that can purchase this package, e.g. "[1,2]". */
  restrictedMembershipIds: text("restricted_membership_ids"),
  visibility: text("visibility", { enum: ["public", "all", "private"] }).notNull().default("all"),
  openAccess: integer("open_access", { mode: "boolean" }).notNull().default(false),
  priorityBooking: integer("priority_booking", { mode: "boolean" }).notNull().default(false),
  priorityBookingCount: integer("priority_booking_count").notNull().default(1),
  priorityBookingUnit: text("priority_booking_unit", {
    enum: ["minute", "hour", "day", "week"],
  })
    .notNull()
    .default("day"),
  forSale: integer("for_sale", { mode: "boolean" }).notNull().default(true),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const clientPackages = sqliteTable(
  "client_packages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    packageId: integer("package_id").references(() => packagePlans.id, { onDelete: "set null" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    packageName: text("package_name").notNull(),
    priceCents: integer("price_cents").notNull().default(0),
    sessionsTotal: integer("sessions_total").notNull().default(0),
    unlimitedSessions: integer("unlimited_sessions", { mode: "boolean" }).notNull().default(false),
    sessionsUsed: integer("sessions_used").notNull().default(0),
    status: text("status", { enum: ["active", "expired", "cancelled"] })
      .notNull()
      .default("active"),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    /** Activate-on-first-booking packages start inactive until first used. */
    activated: integer("activated", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byClient: index("idx_client_packages_client").on(t.clientId),
    byPackage: index("idx_client_packages_package").on(t.packageId),
  }),
);

export type PackagePlan = typeof packagePlans.$inferSelect;
export type NewPackagePlan = typeof packagePlans.$inferInsert;
export type ClientPackage = typeof clientPackages.$inferSelect;
export type NewClientPackage = typeof clientPackages.$inferInsert;

// ── Staff (instructors / trainers) ────────────────────────────────────────────

export const staff = sqliteTable("staff", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  title: text("title"),
  payType: text("pay_type", { enum: ["per_session", "per_hour", "fixed"] })
    .notNull()
    .default("per_session"),
  payRateCents: integer("pay_rate_cents").notNull().default(0),
  isApproved: integer("is_approved", { mode: "boolean" }).notNull().default(true),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  notes: text("notes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type Staff = typeof staff.$inferSelect;
export type NewStaff = typeof staff.$inferInsert;

/** One shift on the staff rota: a person on from start to end on a Dublin calendar date. */
export const staffShifts = sqliteTable(
  "staff_shifts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    /** "YYYY-MM-DD" */
    date: text("date").notNull(),
    /** "HH:mm" */
    start: text("start").notNull(),
    /** "HH:mm" */
    end: text("end").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byDate: index("idx_staff_shifts_date").on(t.date) }),
);
export type StaffShift = typeof staffShifts.$inferSelect;
export type NewStaffShift = typeof staffShifts.$inferInsert;

// ── Nutrition (Kahunas-style diet plans) ──────────────────────────────────────

export const nutritionPlans = sqliteTable("nutrition_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull().default("New Nutrition Plan"),
  // full = meals with foods · macro = macro targets · upload = attached document
  type: text("type", { enum: ["full", "macro", "upload"] }).notNull(),
  // for macro plans only: per-meal macros vs one daily total
  macroMode: text("macro_mode", { enum: ["per_meal", "daily"] }),
  status: text("status", { enum: ["active", "archived"] }).notNull().default("active"),
  tags: text("tags"), // comma-separated
  notes: text("notes"),
  uploadFilename: text("upload_filename"),
  uploadOriginalName: text("upload_original_name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const nutritionDays = sqliteTable(
  "nutrition_days",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    planId: integer("plan_id")
      .notNull()
      .references(() => nutritionPlans.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("Day 1"),
    position: integer("position").notNull().default(0),
    notes: text("notes"),
    // used when macroMode = "daily"
    protein: real("protein").notNull().default(0),
    carbs: real("carbs").notNull().default(0),
    fat: real("fat").notNull().default(0),
    calories: real("calories").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byPlan: index("idx_nutrition_days_plan").on(t.planId) }),
);

export const nutritionMeals = sqliteTable(
  "nutrition_meals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    dayId: integer("day_id")
      .notNull()
      .references(() => nutritionDays.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("Meal"),
    position: integer("position").notNull().default(0),
    notes: text("notes"),
    // used when macroMode = "per_meal"
    protein: real("protein").notNull().default(0),
    carbs: real("carbs").notNull().default(0),
    fat: real("fat").notNull().default(0),
    calories: real("calories").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byDay: index("idx_nutrition_meals_day").on(t.dayId) }),
);

export const nutritionFoods = sqliteTable(
  "nutrition_foods",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mealId: integer("meal_id")
      .notNull()
      .references(() => nutritionMeals.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    quantity: real("quantity").notNull().default(1),
    unit: text("unit"),
    // macro totals for this food row (as entered / scaled)
    protein: real("protein").notNull().default(0),
    carbs: real("carbs").notNull().default(0),
    fat: real("fat").notNull().default(0),
    calories: real("calories").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byMeal: index("idx_nutrition_foods_meal").on(t.mealId) }),
);

export type NutritionPlan = typeof nutritionPlans.$inferSelect;
export type NutritionDay = typeof nutritionDays.$inferSelect;
export type NutritionMeal = typeof nutritionMeals.$inferSelect;
export type NutritionFood = typeof nutritionFoods.$inferSelect;

// ── Nutrition libraries: reusable Foods + Meals ───────────────────────────────

export const foodLibrary = sqliteTable("food_library", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category"),
  // macros are per one serving (serving_size + serving_unit, e.g. 100 g)
  servingSize: real("serving_size").notNull().default(100),
  servingUnit: text("serving_unit").notNull().default("g"),
  protein: real("protein").notNull().default(0),
  carbs: real("carbs").notNull().default(0),
  fat: real("fat").notNull().default(0),
  calories: real("calories").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const mealTemplates = sqliteTable("meal_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().default("New Meal"),
  category: text("category"),
  notes: text("notes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const mealTemplateItems = sqliteTable(
  "meal_template_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mealId: integer("meal_id")
      .notNull()
      .references(() => mealTemplates.id, { onDelete: "cascade" }),
    // optional link back to the library food (kept even if the food is edited)
    foodId: integer("food_id").references(() => foodLibrary.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    quantity: real("quantity").notNull().default(1),
    unit: text("unit"),
    // resolved macro totals for this item (base × quantity)
    protein: real("protein").notNull().default(0),
    carbs: real("carbs").notNull().default(0),
    fat: real("fat").notNull().default(0),
    calories: real("calories").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byMeal: index("idx_meal_items_meal").on(t.mealId) }),
);

export type FoodLibraryItem = typeof foodLibrary.$inferSelect;
export type MealTemplate = typeof mealTemplates.$inferSelect;
export type MealTemplateItem = typeof mealTemplateItems.$inferSelect;

// ── Workout (Kahunas-style programs + exercise library) ───────────────────────

export const exerciseLibrary = sqliteTable("exercise_library", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category"), // primary group / movement, e.g. "Chest"
  muscleGroups: text("muscle_groups"), // comma-separated, for volume totals
  equipment: text("equipment"),
  videoUrl: text("video_url"),
  imageUrl: text("image_url"),
  instructions: text("instructions"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const workoutPrograms = sqliteTable("workout_programs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull().default("New Program"),
  // simple = rich-text content · detailed = days/sections/exercises · upload = document
  type: text("type", { enum: ["simple", "detailed", "upload"] }).notNull(),
  status: text("status", { enum: ["active", "archived"] }).notNull().default("active"),
  tags: text("tags"),
  summary: text("summary"), // "Workout summary" (simple) / "Program overview" (detailed)
  content: text("content"), // simple: the workout content
  uploadFilename: text("upload_filename"),
  uploadOriginalName: text("upload_original_name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const workoutDays = sqliteTable(
  "workout_days",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    programId: integer("program_id")
      .notNull()
      .references(() => workoutPrograms.id, { onDelete: "cascade" }),
    /** 1-based week of the program. Existing days are week 1. lib/workoutModel.ts */
    week: integer("week").notNull().default(1),
    name: text("name").notNull().default("Day 1"),
    position: integer("position").notNull().default(0),
    instructions: text("instructions"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byProgram: index("idx_workout_days_program").on(t.programId) }),
);

export const workoutExercises = sqliteTable(
  "workout_exercises",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    dayId: integer("day_id")
      .notNull()
      .references(() => workoutDays.id, { onDelete: "cascade" }),
    section: text("section", { enum: ["warmup", "workout", "cooldown"] })
      .notNull()
      .default("workout"),
    // Soft cross-DB reference into the CONTROL-plane exercise_library (global
    // + per-tenant customs — see control.ts), deliberately with NO
    // `.references()` — a real FK can't span DBs anyway, and this was already
    // soft in practice (name/muscleGroups below are denormalized; render
    // never re-queries the library). Matches the raw DDL in tenant.ts's
    // ensureTenantTables + the "0003-drop-exercise-id-fk" migration [GEL T4].
    exerciseId: integer("exercise_id"),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    sets: integer("sets").notNull().default(0),
    reps: text("reps"), // free text: "12", "40 seconds", "AMRAP"
    restSeconds: integer("rest_seconds").notNull().default(0),
    notes: text("notes"),
    /** Done back to back with the exercise above: a superset (2) or circuit (3+). lib/workoutGroupsModel.ts */
    joined: integer("joined", { mode: "boolean" }).notNull().default(false),
    /** Target load as the coach wrote it ("70%", "RPE 8", "60 kg"). Free text, never parsed. */
    load: text("load"),
    muscleGroups: text("muscle_groups"), // denormalized from the library exercise
    /** Unified conditioning block type: strength (default), cardio, or circuit. */
    blockType: text("block_type", { enum: ["strength", "cardio", "circuit"] })
      .notNull()
      .default("strength"),
    cardioModality: text("cardio_modality"),
    distanceM: integer("distance_m"),
    durationSec: integer("duration_sec"),
    intervals: integer("intervals"),
    workSec: integer("work_sec"),
    targetPace: text("target_pace"),
    targetRpe: real("target_rpe"),
    circuitMode: text("circuit_mode"),
    /** Soft reference to circuits.id when linking a saved circuit. */
    circuitId: integer("circuit_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byDay: index("idx_workout_exercises_day").on(t.dayId) }),
);

export type ExerciseLibraryItem = typeof exerciseLibrary.$inferSelect;
export type WorkoutProgram = typeof workoutPrograms.$inferSelect;
export type WorkoutDay = typeof workoutDays.$inferSelect;
export type WorkoutExercise = typeof workoutExercises.$inferSelect;

// ── Individual workouts (Kahunas "Workout" — standalone single-day sessions) ───

export const workouts = sqliteTable("workouts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().default("New Workout"),
  tags: text("tags"),
  instructions: text("instructions"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const workoutItems = sqliteTable(
  "workout_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workoutId: integer("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    section: text("section", { enum: ["warmup", "workout", "cooldown"] })
      .notNull()
      .default("workout"),
    // Soft cross-DB reference — no `.references()`. See workoutExercises above.
    exerciseId: integer("exercise_id"),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    sets: integer("sets").notNull().default(0),
    reps: text("reps"),
    restSeconds: integer("rest_seconds").notNull().default(0),
    notes: text("notes"),
    muscleGroups: text("muscle_groups"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byWorkout: index("idx_workout_items_workout").on(t.workoutId) }),
);

export type Workout = typeof workouts.$inferSelect;
export type WorkoutItem = typeof workoutItems.$inferSelect;

// ── Circuits (Kahunas — rounds-based single-list workouts) ────────────────────

export const circuits = sqliteTable("circuits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().default("New Circuit"),
  tags: text("tags"),
  rounds: integer("rounds").notNull().default(3),
  restBetweenSeconds: integer("rest_between_seconds").notNull().default(0),
  instructions: text("instructions"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const circuitItems = sqliteTable(
  "circuit_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    circuitId: integer("circuit_id")
      .notNull()
      .references(() => circuits.id, { onDelete: "cascade" }),
    // Soft cross-DB reference — no `.references()`. See workoutExercises above.
    exerciseId: integer("exercise_id"),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    sets: integer("sets").notNull().default(0),
    reps: text("reps"),
    restSeconds: integer("rest_seconds").notNull().default(0),
    notes: text("notes"),
    muscleGroups: text("muscle_groups"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byCircuit: index("idx_circuit_items_circuit").on(t.circuitId) }),
);

export type Circuit = typeof circuits.$inferSelect;
export type CircuitItem = typeof circuitItems.$inferSelect;

// ── Automations (Kahunas "Triggers") ──────────────────────────────────────────

export const automationTriggers = sqliteTable("automation_triggers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(), // one of TRIGGER_CATALOG keys
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  externalEnabled: integer("external_enabled", { mode: "boolean" }).notNull().default(false),
  /** Lead flows: the column (a column ref) that starts it. null = the default in lib/leadFlows/flowModel FLOW_DEFAULTS; "" = none. */
  startColumn: text("start_column"),
  /** Lead flows: where the card goes when the flow ends with no reply. null = the default; "" = it stays put. */
  finishColumn: text("finish_column"),
  finishAfterValue: integer("finish_after_value"),
  finishAfterUnit: text("finish_after_unit", { enum: ["minutes", "hours", "days"] }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const automationMessages = sqliteTable(
  "automation_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    triggerKey: text("trigger_key").notNull(),
    position: integer("position").notNull().default(0),
    channel: text("channel", { enum: ["email", "whatsapp", "push", "chat"] }).notNull().default("chat"),
    subject: text("subject"),
    template: text("template"),
    attachmentFilename: text("attachment_filename"),
    attachmentOriginal: text("attachment_original"),
    delayValue: integer("delay_value").notNull().default(0),
    delayUnit: text("delay_unit", { enum: ["minutes", "hours", "days"] }).notNull().default("minutes"),
    /** Lead flows: comma-separated interest keywords, or "other"; null = everyone (lib/leadFlows/flowPlan pickForInterest). */
    matchInterest: text("match_interest"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byTrigger: index("idx_automation_messages_trigger").on(t.triggerKey) }),
);

export const automationLog = sqliteTable("automation_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  triggerKey: text("trigger_key").notNull(),
  triggerName: text("trigger_name").notNull(),
  channel: text("channel").notNull(),
  subject: text("subject"),
  sentTo: text("sent_to"),
  status: text("status").notNull().default("sent"),
  /** 0-based index of the message card in the trigger that produced this send (null on legacy rows). */
  messagePosition: integer("message_position"),
  /** Rendered message body actually sent (null on legacy rows). */
  body: text("body"),
  /** Recipient client id when known. */
  clientId: integer("client_id"),
  /** Recipient lead id when known. */
  leadId: integer("lead_id"),
  /** Failure reason when status is "failed". */
  error: text("error"),
  sentAt: integer("sent_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export type AutomationTrigger = typeof automationTriggers.$inferSelect;
export type AutomationMessage = typeof automationMessages.$inferSelect;
export type AutomationLogRow = typeof automationLog.$inferSelect;

/**
 * Messages an automation has decided to send LATER. A trigger with a delayed
 * message series (the campaign sign-up nurture sequence) renders each message
 * for the recipient at enrolment time and parks it here with its due time;
 * the dispatch ticker sends whatever is due and records the outcome in
 * automation_log, the same log an immediate send writes to.
 */
export const automationQueue = sqliteTable(
  "automation_queue",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    triggerKey: text("trigger_key").notNull(),
    leadId: integer("lead_id"),
    clientId: integer("client_id"),
    channel: text("channel", { enum: ["email", "whatsapp", "push", "chat"] }).notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    sendTo: text("send_to"),
    dueAt: integer("due_at", { mode: "timestamp_ms" }).notNull(),
    /** "held": an imported run's row waiting for its flow to be switched on (lib/leadFlows/importedRuns.ts). */
    status: text("status", { enum: ["queued", "sent", "failed", "cancelled", "held"] }).notNull().default("queued"),
    error: text("error"),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    /** The lead_flow_runs row this belongs to; null for rows queued before runs existed. */
    runId: integer("run_id"),
    /** The message's position in its flow (the first WhatsApp of a run is its lowest WhatsApp step). */
    step: integer("step"),
    /** Original 0-based card index in the trigger editor (distinguishes matchInterest variants sharing a step). */
    messagePosition: integer("message_position"),
    /** What the row is: a message to the lead, or a timed step of the flow itself (lib/leadFlows/flowModel QueueKind). */
    kind: text("kind", { enum: ["message", "move", "callback_check", "reply_check", "staff_alert"] }).notNull().default("message"),
    /** JSON for the non-message kinds (lib/leadFlows/flowModel QueuePayload). */
    payload: text("payload"),
    /** The WhatsApp provider's id once sent, so a failed delivery status finds its row. */
    providerMessageId: text("provider_message_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    due: index("idx_automation_queue_due").on(t.status, t.dueAt),
    byLead: index("idx_automation_queue_lead").on(t.leadId, t.status),
    byProvider: index("idx_automation_queue_provider").on(t.providerMessageId),
  }),
);
export type AutomationQueueRow = typeof automationQueue.$inferSelect;

/**
 * One lead going through one follow-up flow (lib/leadFlows/runs.ts). Its
 * messages and timed steps are automation_queue rows carrying run_id.
 * Starting any flow stops every other active run for that lead.
 */
export const leadFlowRuns = sqliteTable(
  "lead_flow_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    leadId: integer("lead_id").notNull(),
    triggerKey: text("trigger_key").notNull(),
    status: text("status", { enum: ["active", "finished", "stopped"] }).notNull().default("active"),
    stopReason: text("stop_reason"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    /** Who placed the run: null = Adonis (startFlow); "gohighlevel" = the GoHighLevel import, part-way through. */
    source: text("source"),
  },
  (t) => ({ byLead: index("idx_lead_flow_runs_lead").on(t.leadId, t.status) }),
);
export type LeadFlowRun = typeof leadFlowRuns.$inferSelect;

/**
 * One person from a GoHighLevel import (lib/ghlImport), whatever happened to
 * them, so a re-run of the same files changes nothing. Keeps what has no
 * column on the lead or client: GoHighLevel's stage, source, tags and
 * custom fields, and the staff-only medical note, which is shown to staff
 * on the lead and client pages and nowhere else: never to the AI, never in
 * a message, never in an export (guarded by lib/ghlImport/medicalNote.guard.test.ts).
 */
export const ghlImportPeople = sqliteTable(
  "ghl_import_people",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ghlContactId: text("ghl_contact_id").notNull(),
    ghlOpportunityId: text("ghl_opportunity_id"),
    leadId: integer("lead_id"),
    clientId: integer("client_id"),
    contactId: integer("contact_id"),
    /** "create" | "update" | "unchanged" | "skip" (lib/ghlImport/plan Outcome). */
    outcome: text("outcome").notNull(),
    ghlStage: text("ghl_stage"),
    daysInStage: integer("days_in_stage"),
    ghlSource: text("ghl_source"),
    /** JSON string[]. */
    tags: text("tags"),
    treatment: text("treatment"),
    usedBefore: text("used_before"),
    town: text("town"),
    staffMedicalNote: text("staff_medical_note"),
    doNotContact: integer("do_not_contact", { mode: "boolean" }).notNull().default(false),
    importedAt: integer("imported_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => ({
    byContact: uniqueIndex("idx_ghl_import_people_contact").on(t.ghlContactId),
    byLead: index("idx_ghl_import_people_lead").on(t.leadId),
    byClient: index("idx_ghl_import_people_client").on(t.clientId),
  }),
);
export type GhlImportPerson = typeof ghlImportPeople.$inferSelect;

/**
 * Calls with a lead: logged after the fact (Log a call), or booked ahead
 * (Schedule a call). A timed call also has a diary entry.
 */
export const leadCalls = sqliteTable(
  "lead_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    leadId: integer("lead_id").notNull(),
    kind: text("kind", { enum: ["logged", "scheduled"] }).notNull(),
    /** Log a call outcome (lib/leadFlows/callPlan CallOutcome). */
    outcome: text("outcome"),
    /** A timed call, epoch ms. */
    scheduledFor: integer("scheduled_for"),
    /** A call-back day with no time, "YYYY-MM-DD". */
    scheduledDay: text("scheduled_day"),
    calendarEventId: integer("calendar_event_id"),
    note: text("note"),
    userId: integer("user_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({ byLead: index("idx_lead_calls_lead").on(t.leadId, t.createdAt) }),
);
export type LeadCall = typeof leadCalls.$inferSelect;

// ── Forms (Kahunas — questionnaires, check-ins, habits, contact, terms) ────────

export const forms = sqliteTable(
  "forms",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    type: text("type", {
      enum: ["initial", "checkin", "habits", "contact", "terms"],
    }).notNull(),
    title: text("title").notNull().default(""),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    status: integer("status", { mode: "boolean" }).notNull().default(true),
    triggerStatus: integer("trigger_status", { mode: "boolean" }).notNull().default(false),
    content: text("content"), // terms body
    shareSlug: text("share_slug"), // contact form public link
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byType: index("idx_forms_type").on(t.type) }),
);

export const formQuestions = sqliteTable(
  "form_questions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    formId: integer("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    section: text("section").notNull().default("main"), // main | checkin | habit | progress
    label: text("label").notNull(),
    fieldType: text("field_type").notNull().default("short"), // number|short|long|dropdown|photo|video|metric
    options: text("options"), // comma-separated (dropdown)
    required: integer("required", { mode: "boolean" }).notNull().default(false),
    isMetric: integer("is_metric", { mode: "boolean" }).notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byForm: index("idx_form_questions_form").on(t.formId) }),
);

export type FormRow = typeof forms.$inferSelect;
export type FormQuestionRow = typeof formQuestions.$inferSelect;

// A public submission to a contact form (Batch 4c, improvement-plan-2026-08.md
// Theme D5 — the /f/<slug> public render + submissions gap). Lives in the
// TENANT db (same file as `forms`), so `tenant_id` here is a logical stamp of
// the server-resolved owner at submit time (defence in depth / auditability)
// rather than an FK — the control plane's `tenants` table is a different
// physical SQLite file, same reasoning as site_domains.site_id below.
export const formSubmissions = sqliteTable(
  "form_submissions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    formId: integer("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    tenantId: integer("tenant_id").notNull(),
    submitterName: text("submitter_name"),
    submitterEmail: text("submitter_email"),
    // JSON: { answers: [{ questionId, section, label, fieldType, value }] } —
    // a label/type snapshot at submit time, so the admin view still reads
    // sensibly even if the question is later edited or removed.
    payload: text("payload").notNull(),
    /** The member who sent it from the client app; null for a public link. */
    clientId: integer("client_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byForm: index("idx_form_submissions_form").on(t.formId) }),
);

export type FormSubmissionRow = typeof formSubmissions.$inferSelect;

// ── Per-client assignment (nutrition plans + workout programs) ────────────────

export const clientNutritionPlans = sqliteTable(
  "client_nutrition_plans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    planId: integer("plan_id")
      .notNull()
      .references(() => nutritionPlans.id, { onDelete: "cascade" }),
    assignedAt: integer("assigned_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    uniq: uniqueIndex("idx_client_nutrition_uniq").on(t.clientId, t.planId),
    byClient: index("idx_client_nutrition_client").on(t.clientId),
  }),
);

export const clientWorkoutPrograms = sqliteTable(
  "client_workout_programs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    programId: integer("program_id")
      .notNull()
      .references(() => workoutPrograms.id, { onDelete: "cascade" }),
    assignedAt: integer("assigned_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    /** 0-based day index into the program's ordered workout_days where the client starts. */
    startDayPosition: integer("start_day_position").notNull().default(0),
    /** Epoch ms when the coach explicitly positioned the client; sessions before this are ignored for "Next up". */
    startUpdatedAt: integer("start_updated_at"),
  },
  (t) => ({
    uniq: uniqueIndex("idx_client_workout_uniq").on(t.clientId, t.programId),
    byClient: index("idx_client_workout_client").on(t.clientId),
  }),
);

/** Standalone circuits assigned directly to a client/player (Coaching assignments). */
export const clientWorkoutCircuits = sqliteTable(
  "client_workout_circuits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    circuitId: integer("circuit_id")
      .notNull()
      .references(() => circuits.id, { onDelete: "cascade" }),
    assignedAt: integer("assigned_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    uniq: uniqueIndex("idx_client_circuit_uniq").on(t.clientId, t.circuitId),
    byClient: index("idx_client_circuit_client").on(t.clientId),
  }),
);

export type ClientNutritionPlan = typeof clientNutritionPlans.$inferSelect;
export type ClientWorkoutProgram = typeof clientWorkoutPrograms.$inferSelect;

// ── Agentic OS: agent registry ────────────────────────────────────────────────
// One row per role-based agent this tenant can run. `instructions` is a
// tenant-editable custom layer over that agent's built-in system prompt;
// `status` gates whether it's actually invoked (later tasks wire this up).
/**
 * A reusable block of instructions an agent can be given — the app's own
 * version of a "skill".
 *
 * PER TENANT, because it lives in the tenant database: one client's house
 * writing rules are not another's. `body` is the text that gets appended to an
 * agent's system prompt; `description` is the one-liner the operator reads in
 * the toggle list and never reaches the model.
 *
 * Which agents USE a skill is not stored here — it is on the agent
 * (agents.enabledSkills), so one skill can serve several agents without being
 * copied, and turning it off for Sales leaves Marketing alone.
 */
export const skills = sqliteTable("skills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  body: text("body").notNull().default(""),
  /** "always" | "onDemand" — when the body reaches the model. See
   *  SkillLoadMode (@/lib/agents/skills.parse). */
  loadMode: text("load_mode").notNull().default("always"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const agents = sqliteTable("agents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  status: text("status", { enum: ["active", "dormant"] }).notNull().default("dormant"),
  instructions: text("instructions").notNull().default(""),
  model: text("model").notNull().default("claude-sonnet-5-6"),
  thinkingEffort: text("thinking_effort").notNull().default("medium"),
  // Per-tenant tool ACCESS toggles: a JSON array of tool names this agent is
  // NOT allowed to use (the DISABLED set — storing what's OFF, not what's ON,
  // so a tool added to the agent later defaults to ON for every existing
  // tenant). Null/absent = nothing disabled = every tool available. The chat
  // route drops these when it builds the agent's toolkit; edited from the
  // Agents tab (admin-only). Distinct from the write-approval gate: this
  // controls whether the agent can call a tool AT ALL, not whether a call
  // runs without operator approval. Parse via `parseDisabledTools`
  // (@/lib/agents/registry).
  disabledTools: text("disabled_tools"),
  // Per-agent skill ACCESS: a JSON array of skills.id this agent is given.
  // An ALLOWLIST, the opposite of disabledTools above, and deliberately so: a
  // skill added to the tenant later must not switch itself on for every agent
  // that already exists. Null/absent = no skills = today's behaviour exactly.
  // Parse via `parseEnabledSkills` (@/lib/agents/skills).
  enabledSkills: text("enabled_skills"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});
export type Agent = typeof agents.$inferSelect;
export type NewAgent = typeof agents.$inferInsert;

// ── Agentic OS: durable runs (DR1) ────────────────────────────────────────────
// One row per agent run on the specialist chat route
// (`/api/agents/[key]/chat`). The route runs `runAgentTurn` in a detached
// server-side loop that is NOT killed by a client disconnect (refresh/
// navigate/close) — this table is what makes that survivable: progress
// (`text`) is persisted as it streams, and the terminal outcome (`status` +
// `pending`/`artifacts`/`error`) is written once the loop ends, so a
// reconnecting client (DR2) can pick the run back up instead of losing it.
// `pending`/`artifacts` are JSON-serialised arrays (`PendingWrite[]` from
// @/lib/agents/runAgentTurn / `ToolArtifact[]` from @/lib/assistant/tools) —
// see @/lib/agents/runStore.ts, the only code that reads/writes this table.
export const agentRuns = sqliteTable("agent_runs", {
  id: text("id").primaryKey(), // crypto.randomUUID(), generated by runStore.createRun
  conversationId: text("conversation_id").notNull(),
  agentKey: text("agent_key").notNull(),
  model: text("model").notNull(),
  status: text("status", { enum: ["running", "awaiting_approval", "done", "error"] })
    .notNull()
    .default("running"),
  text: text("text").notNull().default(""), // accumulated assistant text so far
  pending: text("pending"), // JSON PendingWrite[] — set when status = 'awaiting_approval'
  artifacts: text("artifacts"), // JSON ToolArtifact[]
  error: text("error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});
export type AgentRun = typeof agentRuns.$inferSelect;

/**
 * One Adonis conversation, held on the server (lib/agents/conversation.ts).
 * The server runs its turns and carries on after approvals; the chat page
 * only shows it. Per user: staff don't see each other's chats.
 */
export const agentConversations = sqliteTable("agent_conversations", {
  id: text("id").primaryKey(), // made by the chat (crypto.randomUUID)
  userId: integer("user_id").notNull(),
  agentKey: text("agent_key").notNull(),
  title: text("title").notNull().default("New chat"),
  messages: text("messages").notNull().default("[]"), // JSON ConvMessage[]
  campaignEvents: text("campaign_events").notNull().default("[]"), // JSON CampaignProgressEvent[]
  status: text("status", { enum: ["idle", "running"] }).notNull().default("idle"),
  building: integer("building", { mode: "boolean" }).notNull().default(false), // "build everything" in progress
  campaignId: integer("campaign_id"), // the campaign a build approves assets for
  stopRequested: integer("stop_requested", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});
export type AgentConversation = typeof agentConversations.$inferSelect;

// ── Market Research P1 (Task 4): competitor watchlist + weekly metrics +
// review sample + change feed ──────────────────────────────────────────────
// `competitors` is the watchlist; site_id is reserved for future multi-site
// scoping and always null in P1 (competitors are tenant-wide). The other
// three tables hang off it by plain integer id, no enforced FK — same
// "follow the literal DDL" precedent as email_campaigns/campaign_sends above
// (their id columns can't be a real FK from every angle either; kept
// consistent here rather than mixing enforcement styles across one feature).
//
// Timestamp columns here are ISO TEXT, NOT this file's usual integer
// timestamp_ms — deliberately, to match the research module's own
// convention already established by places.ts's `ReviewLite.publishedAt`
// (Google's raw ISO `publishTime` string): keeping capturedAt/firstSeenAt/
// occurredAt/etc. as text end-to-end avoids a lossy detour through
// timestamp_ms for values this store mostly just passes through untouched.
//
// Ratings are `ratingMilli` (rating * 1000, INTEGER) rather than a plain
// REAL rating column, so they sort/compare exactly instead of drifting
// through float rounding. Matches the CREATE TABLE already in
// ensureTenantTables (lib/db/tenant.ts) — same shape + index names, kept in
// sync.
export const competitors = sqliteTable(
  "competitors",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id"), // reserved for multi-site; always null in P1
    placeId: text("place_id").notNull(), // Google place id; unique per tenant
    name: text("name").notNull(),
    address: text("address").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    distanceKm: real("distance_km").notNull(),
    source: text("source").notNull().default("google"),
    tracked: integer("tracked", { mode: "boolean" }).notNull().default(true),
    muted: integer("muted", { mode: "boolean" }).notNull().default(false),
    // Market Research P1.1: flags the tenant's OWN gym among its discovered
    // "competitors" (see lib/research/discovery.ts's isSameBusiness) so it
    // can be excluded from competitor ranking/highlights and shown
    // separately as a "Your gym" reference. At most one row per tenant ever
    // has this set (discovery picks the single nearest best match).
    isSelf: integer("is_self", { mode: "boolean" }).notNull().default(false),
    themesJson: text("themes_json"), // JSON, AI-derived review themes
    themesAt: text("themes_at"),
    // Market Research P2 (Task 3, for Task 5's cached ad-angle summary):
    // mirrors themesJson/themesAt's cache shape above, but for the AI's
    // derived "ad angle" read of this competitor's ad set (competitor_ads)
    // instead of its reviews. Additive + nullable, same PRAGMA
    // table_info-guarded ALTER TABLE pattern as is_self (lib/db/tenant.ts) —
    // not a new versioned migration (see migrations/index.ts's
    // division-of-labour doc: additive/nullable columns stay in the
    // ensureTenantTables bootstrap).
    adAngleJson: text("ad_angle_json"),
    adAngleAt: text("ad_angle_at"),
    // Exact Page-ID ad matching (Task 1): when an operator links this
    // competitor to a specific Facebook Page (facebookPageId = Meta's own
    // page_id), refresh.ts fetches its ads via search_page_ids instead of
    // search_terms + the adPageMatchesCompetitor name filter — exact, no
    // false positives (see adLibrary.ts's searchCompetitorAdsByPageId).
    // facebookPageName is the human-readable label an operator sees
    // alongside it (set together, Task 2's admin UI), never used for
    // matching itself. Additive + nullable, same PRAGMA
    // table_info-guarded ALTER TABLE pattern as is_self/ad_angle_json
    // above (lib/db/tenant.ts) — not a new versioned migration. NULL
    // (unlinked) is the default for every existing and newly-discovered
    // competitor; only set via setCompetitorFacebookPage/cleared via
    // clearCompetitorFacebookPage (lib/research/store.ts).
    facebookPageId: text("facebook_page_id"),
    facebookPageName: text("facebook_page_name"),
    addedBy: text("added_by").notNull().default("auto"), // 'auto'|'manual'
    firstSeenAt: text("first_seen_at").notNull(),
    lastRefreshedAt: text("last_refreshed_at"),
  },
  (t) => ({
    placeIdUnique: uniqueIndex("idx_competitors_place_id").on(t.placeId),
    byDistance: index("idx_competitors_distance").on(t.distanceKm),
  }),
);

// Weekly time-series snapshot per competitor (rating + review count over time).
export const competitorMetrics = sqliteTable(
  "competitor_metrics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    competitorId: integer("competitor_id").notNull(),
    capturedAt: text("captured_at").notNull(),
    ratingMilli: integer("rating_milli"),
    reviewCount: integer("review_count"),
  },
  (t) => ({
    byCompetitor: index("idx_competitor_metrics_competitor").on(t.competitorId, t.capturedAt),
  }),
);

// Rolling top-N review sample per competitor — replaced wholesale on each
// refresh (lib/research/store.ts's replaceReviews), never appended to.
export const competitorReviews = sqliteTable(
  "competitor_reviews",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    competitorId: integer("competitor_id").notNull(),
    externalReviewId: text("external_review_id").notNull(),
    author: text("author").notNull(),
    ratingMilli: integer("rating_milli"),
    text: text("text").notNull(),
    publishedAt: text("published_at"),
    capturedAt: text("captured_at").notNull(),
  },
  (t) => ({
    byCompetitor: index("idx_competitor_reviews_competitor").on(t.competitorId),
  }),
);

// Change feed / alerts — new competitors + rating/review-volume swings.
// competitor_id is nullable per the product spec ('new_competitor' events
// may not point at a single row); the other event types set it.
export const competitorEvents = sqliteTable(
  "competitor_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    competitorId: integer("competitor_id"), // null for 'new_competitor'
    type: text("type").notNull(), // 'new_competitor'|'rating_up'|'rating_down'|'review_spike'
    summary: text("summary").notNull(),
    detailJson: text("detail_json"),
    occurredAt: text("occurred_at").notNull(),
    seen: integer("seen", { mode: "boolean" }).notNull().default(false),
  },
  (t) => ({
    byOccurred: index("idx_competitor_events_occurred").on(t.occurredAt),
    byUnseen: index("idx_competitor_events_seen").on(t.seen),
  }),
);

// ── Market Research P2 (Task 3): a competitor's individual ads ─────────────
// Sourced from the Meta Ad Library (lib/research/adLibrary.ts's
// searchCompetitorAds / AdLite) and kept in sync by the later refresh job via
// lib/research/adDiff.ts's diffAds. `ad_id` (Meta's ads_archive id) is unique
// PER COMPETITOR, not globally — two different competitors' ads never
// collide because the id space is scoped by (competitor_id, ad_id) — so a
// refresh upserts the same row instead of duplicating it (store.ts's
// upsertAd). No enforced FK on competitor_id, same "follow the literal DDL"
// precedent as the other three P1 tables above. `bodies`/`platforms` are
// JSON-encoded string[] on write, parsed back into arrays on read (AdLite's
// own array shape) — the same JSON-in-TEXT convention as e.g.
// appointments.therapyIds elsewhere in this file. `active` is the diff's own
// verdict (isActive in adDiff.ts), written by upsertAd/markAdsStopped rather
// than re-derived by a query. Timestamp columns are ISO TEXT, matching the
// P1 research tables' own convention above (not this file's usual integer
// timestamp_ms). Matches the CREATE TABLE already in ensureTenantTables
// (lib/db/tenant.ts) — same shape + index names, kept in sync.
export const competitorAds = sqliteTable(
  "competitor_ads",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    competitorId: integer("competitor_id").notNull(),
    adId: text("ad_id").notNull(), // Meta ads_archive id; unique per competitor
    bodies: text("bodies").notNull().default("[]"), // JSON string[] — ad copy lines
    linkTitle: text("link_title"),
    linkCaption: text("link_caption"),
    platforms: text("platforms").notNull().default("[]"), // JSON string[] e.g. ["facebook","instagram"]
    snapshotUrl: text("snapshot_url").notNull(),
    startedAt: text("started_at"),
    stoppedAt: text("stopped_at"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    imageUrl: text("image_url"),
    // Advertiser-page-match fix: the advertiser Meta actually attributes
    // this ad to (ads_archive's page_name/page_id) — see
    // lib/research/adPageMatch.ts's module doc for why this exists
    // (search_terms matches ad COPY, not the advertiser). Additive +
    // nullable, same PRAGMA table_info-guarded ALTER TABLE pattern as
    // ad_angle_json/ad_angle_at above (lib/db/tenant.ts) — not a new
    // versioned migration. Nullable so a pre-existing row (written before
    // this column existed) reads back fine; lib/research/store.ts's
    // toStoredAd defaults a NULL page_name to "".
    pageName: text("page_name"),
    pageId: text("page_id"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (t) => ({
    competitorAdUnique: uniqueIndex("idx_competitor_ads_competitor_ad").on(t.competitorId, t.adId),
    byCompetitor: index("idx_competitor_ads_competitor").on(t.competitorId),
  }),
);

export type Competitor = typeof competitors.$inferSelect;
export type CompetitorMetricRow = typeof competitorMetrics.$inferSelect;
export type CompetitorReviewRow = typeof competitorReviews.$inferSelect;
export type CompetitorEventRow = typeof competitorEvents.$inferSelect;
export type CompetitorAdRow = typeof competitorAds.$inferSelect;
export type NewAgentRun = typeof agentRuns.$inferInsert;

/**
 * Every write the platform console makes, and who made it.
 *
 * `billing_events` already records money movements per tenant, but it is a
 * tenant's billing history, not an account of console activity: it has no
 * actor identity beyond a string, no reason, and nothing outside billing
 * writes to it. This table is the console's own log -- one row per action,
 * with the acting staff member, the tenant it touched, what changed, and why
 * where a reason was required. It is append-only and nothing in the product
 * deletes from it.
 *
 * Control-plane, not per-tenant: a console action can be fleet-wide (a kill
 * switch, a price change) and must be recorded even when it names no tenant.
 */
export const platformAudit = sqliteTable(
  "platform_audit",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    actorUserId: integer("actor_user_id").references(() => users.id),
    /** Kept alongside the id so the log still reads correctly after a staff member is removed. */
    actorEmail: text("actor_email").notNull().default(""),
    actorRole: text("actor_role"),
    tenantId: integer("tenant_id").references(() => tenants.id),
    action: text("action").notNull(),
    /** JSON: the arguments, and a before/after pair where one applies. */
    detail: text("detail"),
    reason: text("reason"),
    ip: text("ip"),
    ok: integer("ok", { mode: "boolean" }).notNull().default(true),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byTenant: index("idx_platform_audit_tenant").on(t.tenantId, t.createdAt),
    byActor: index("idx_platform_audit_actor").on(t.actorUserId, t.createdAt),
  }),
);
export type PlatformAuditRow = typeof platformAudit.$inferSelect;

/**
 * Dashboard tabs. One row per tab. `user_id` is the control-plane users.id
 * of the owner, or NULL for the tenant's team default set. `widgets` is a
 * JSON WidgetRef[] (lib/dashboard/types.ts), validated on every write.
 */
export const dashboards = sqliteTable(
  "dashboards",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id"),
    name: text("name").notNull(),
    presetKey: text("preset_key"),
    position: integer("position").notNull(),
    range: text("range").notNull().default("30d"),
    widgets: text("widgets").notNull().default("[]"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byUser: index("idx_dashboards_user").on(t.userId, t.position),
  }),
);
export type DashboardRow = typeof dashboards.$inferSelect;

/** Every move of a lead between pipeline stages (dashboard slice 2 recorder). */
export const leadStageEvents = sqliteTable(
  "lead_stage_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    leadId: integer("lead_id").notNull(),
    pipelineId: integer("pipeline_id").notNull(),
    fromStageId: integer("from_stage_id"),
    toStageId: integer("to_stage_id").notNull(),
    actor: text("actor", { enum: ["user", "agent", "automation", "system"] }).notNull(),
    at: integer("at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byPipeline: index("idx_lead_stage_events_pipeline").on(t.pipelineId, t.at),
    byLead: index("idx_lead_stage_events_lead").on(t.leadId, t.at),
  }),
);

/** Every Mailgun engagement event, append-only (dashboard slice 2 recorder). */
export const emailEvents = sqliteTable(
  "email_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id").notNull(),
    sendId: integer("send_id"),
    contactId: integer("contact_id"),
    event: text("event").notNull(),
    url: text("url"),
    /** Mailgun's event id, so a retried webhook is recorded once. Null for events without one. */
    providerEventId: text("provider_event_id"),
    at: integer("at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    byCampaign: index("idx_email_events_campaign").on(t.campaignId, t.at),
    byEvent: index("idx_email_events_event").on(t.event, t.at),
    byProvider: uniqueIndex("idx_email_events_provider").on(t.providerEventId).where(sql`provider_event_id IS NOT NULL`),
  }),
);

/** Per-day website page views, aggregated (dashboard slice 2 recorder). No visitor identifiers. */
export const sitePageViewsDaily = sqliteTable(
  "site_page_views_daily",
  {
    siteId: integer("site_id").notNull(),
    day: text("day").notNull(),
    path: text("path").notNull(),
    referrerDomain: text("referrer_domain").notNull().default(""),
    utmSource: text("utm_source").notNull().default(""),
    views: integer("views").notNull().default(0),
    uniques: integer("uniques").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.siteId, t.day, t.path, t.referrerDomain, t.utmSource] }) }),
);

/** Per-day unique visitors for a whole site. */
export const siteVisitorsDaily = sqliteTable(
  "site_visitors_daily",
  {
    siteId: integer("site_id").notNull(),
    day: text("day").notNull(),
    uniques: integer("uniques").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.siteId, t.day] }) }),
);

/** Salted daily visitor hashes, kept only for the current UTC day; path '' = site-level. */
export const siteVisitorHashes = sqliteTable(
  "site_visitor_hashes",
  {
    day: text("day").notNull(),
    siteId: integer("site_id").notNull(),
    path: text("path").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.day, t.siteId, t.path, t.hash] }) }),
);

// Body-composition scans (InBody), tenant DB. See lib/inbody and the CREATE in
// lib/db/tenant.ts. client_id is null until the scan is matched to a client.
export const bodyScans = sqliteTable("body_scans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").references(() => clients.id, { onDelete: "set null" }),
  measuredAt: integer("measured_at").notNull().unique(),
  source: text("source", { enum: ["inbody", "csv"] }).notNull().default("inbody"),
  inbodyUserId: text("inbody_user_id"),
  phone: text("phone"),
  name: text("name"),
  equipment: text("equipment"),
  matchStatus: text("match_status", { enum: ["auto", "manual", "unmatched", "ambiguous"] }).notNull().default("unmatched"),
  resultStatus: text("result_status", { enum: ["fetched", "pending", "error"] }).notNull().default("pending"),
  metricsJson: text("metrics_json").notNull().default("{}"),
  rawJson: text("raw_json"),
  error: text("error"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
export type BodyScan = typeof bodyScans.$inferSelect;

export const bodyScanProfiles = sqliteTable("body_scan_profiles", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  inbodyUserId: text("inbody_user_id"),
  consentAt: integer("consent_at"),
  updatedAt: integer("updated_at").notNull(),
});

/** The goal a client picked from their InBody scan in the app (lib/goals.ts). */
export const clientGoals = sqliteTable("client_goals", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  goal: text("goal", { enum: ["lose", "maintain", "build"] }).notNull(),
  activity: text("activity", { enum: ["light", "moderate", "active"] }).notNull().default("moderate"),
  setAt: integer("set_at").notNull(),
});

/** What a member agreed to in the client app, with a copy of the exact text (lib/agreements.ts). */
export const clientAgreements = sqliteTable("client_agreements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  docKey: text("doc_key").notNull(),
  title: text("title").notNull(),
  version: text("version").notNull(),
  body: text("body").notNull(),
  acceptedAt: integer("accepted_at").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
});

/**
 * A member's yes or no to news and offers by email or text, as a log: the
 * latest row per channel is the current answer (lib/marketingConsent.ts).
 * Each row keeps the exact wording they saw, so consent can be shown.
 */
export const clientConsents = sqliteTable("client_consents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["email", "sms"] }).notNull(),
  granted: integer("granted", { mode: "boolean" }).notNull(),
  statement: text("statement").notNull(),
  /** Where the answer came from: the welcome step, the member's profile, an email unsubscribe link, or staff. */
  source: text("source", { enum: ["welcome", "profile", "unsubscribe", "staff"] }).notNull(),
  at: integer("at").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
});

/** A member's notice to cancel, sent from the app (lib/cancellations.ts). */
export const cancellationRequests = sqliteTable("cancellation_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  membershipId: integer("membership_id"),
  membershipName: text("membership_name").notNull(),
  reason: text("reason"),
  status: text("status", { enum: ["pending", "done", "withdrawn"] }).notNull().default("pending"),
  requestedAt: integer("requested_at").notNull(),
  handledAt: integer("handled_at"),
  /** What staff did: ended the membership, or kept it. */
  outcome: text("outcome", { enum: ["ended", "kept"] }),
});

/** One WhatsApp message to the members who said yes to news and offers by text or WhatsApp (lib/whatsappBroadcasts.ts). */
export const whatsappBroadcasts = sqliteTable("whatsapp_broadcasts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  message: text("message").notNull().default(""),
  audience: text("audience", { enum: ["everyone", "active"] }).notNull().default("everyone"),
  status: text("status", { enum: ["draft", "scheduled", "sending", "sent", "cancelled"] }).notNull().default("draft"),
  sendAt: integer("send_at"),
  createdAt: integer("created_at").notNull(),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
});

/**
 * The people on the business's WhatsApp (its saved contacts and one-to-one
 * chats), read from the provider by lib/whatsapp/contactsSync. For the
 * Contacts page only: never leads, never marketed to. Hidden ones stay hidden.
 */
export const whatsappContacts = sqliteTable("whatsapp_contacts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** Digits only, with country code. */
  phone: text("phone").notNull().unique(),
  name: text("name"),
  saved: integer("saved", { mode: "boolean" }).notNull().default(false),
  lastChatAt: integer("last_chat_at"),
  hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});
export type WhatsAppContact = typeof whatsappContacts.$inferSelect;

/** Each member a broadcast goes to, fixed when it's sent; the ticker works through the queued ones. */
export const whatsappBroadcastSends = sqliteTable("whatsapp_broadcast_sends", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  broadcastId: integer("broadcast_id").notNull().references(() => whatsappBroadcasts.id, { onDelete: "cascade" }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["queued", "sending", "sent", "failed", "skipped"] }).notNull().default("queued"),
  error: text("error"),
  providerMessageId: text("provider_message_id"),
  sentAt: integer("sent_at"),
});

/** A habit a member ticked off for a day (lib/habits.ts). question_id is the habit line on the Default Daily Habits form. */
export const habitTicks = sqliteTable(
  "habit_ticks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    questionId: integer("question_id").notNull(),
    day: text("day").notNull(),
    tickedAt: integer("ticked_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("idx_habit_ticks_uniq").on(t.clientId, t.questionId, t.day) }),
);

/** A member's phone or browser that can receive push notifications (lib/push.ts). */
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: integer("created_at").notNull(),
});

/** Each reminder sent, by key, so none goes twice (lib/reminders.ts). */
export const pushLog = sqliteTable(
  "push_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    sentAt: integer("sent_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("idx_push_log_uniq").on(t.clientId, t.key) }),
);

/** Which reminders a member wants. No row means all on. */
export const pushPrefs = sqliteTable("push_prefs", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  classes: integer("classes", { mode: "boolean" }).notNull().default(true),
  checkins: integer("checkins", { mode: "boolean" }).notNull().default(true),
  habits: integer("habits", { mode: "boolean" }).notNull().default(true),
});

// ---- Staff notifications (lib/notifications) --------------------------------
// The bell, the in-app pop-up and staff Web Push. user_id is a control-plane
// users.id (staff live in control.db), so there is no foreign key here.

/** One thing that happened, shown to every staff member who may see it. */
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind", { enum: ["message", "lead", "sale", "booking", "adonis"] }).notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href").notNull(),
    /** The same event notifies once: a second insert with this key is ignored. */
    dedupeKey: text("dedupe_key").notNull().unique(),
    adminOnly: integer("admin_only", { mode: "boolean" }).notNull().default(false),
    /** Set for a personal alert: only this user (control-plane id) sees it. Null = the whole business. */
    forUserId: integer("for_user_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({ created: index("idx_notifications_created").on(t.createdAt) }),
);

/** A notification one person has opened. */
export const notificationReads = sqliteTable(
  "notification_reads",
  {
    userId: integer("user_id").notNull(),
    notificationId: integer("notification_id").notNull().references(() => notifications.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.notificationId] }) }),
);

/** "Mark all as read": everything created up to this time counts as read. */
export const notificationState = sqliteTable("notification_state", {
  userId: integer("user_id").primaryKey(),
  readAllBefore: integer("read_all_before").notNull().default(0),
});

/** Which kinds one person gets, in the app and as a phone/desktop alert. No row means on. */
export const notificationPrefs = sqliteTable(
  "notification_prefs",
  {
    userId: integer("user_id").notNull(),
    kind: text("kind").notNull(),
    inApp: integer("in_app", { mode: "boolean" }).notNull().default(true),
    push: integer("push", { mode: "boolean" }).notNull().default(true),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.kind] }) }),
);

/** A staff member's browser or phone that gets alerts (lib/notifications/push.ts). */
export const staffPushSubscriptions = sqliteTable(
  "staff_push_subscriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({ user: index("idx_staff_push_subscriptions_user").on(t.userId) }),
);

/** Weight, height, age and sex a client typed into the app when they have no InBody scan (lib/goals.ts). */
export const clientMeasurements = sqliteTable("client_measurements", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  weightKg: real("weight_kg").notNull(),
  heightCm: real("height_cm").notNull(),
  age: integer("age").notNull(),
  sex: text("sex", { enum: ["male", "female"] }).notNull(),
  pbf: real("pbf"),
  enteredAt: integer("entered_at").notNull(),
});

/** Longitudinal manual weigh-ins & tape measurements logged by clients (or coaches) in the app (lib/bodyLogs.ts). */
export const clientBodyLogs = sqliteTable(
  "client_body_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    loggedAt: integer("logged_at").notNull(),
    day: text("day").notNull(),
    weightKg: real("weight_kg"),
    waistCm: real("waist_cm"),
    hipsCm: real("hips_cm"),
    chestCm: real("chest_cm"),
    armCm: real("arm_cm"),
    thighCm: real("thigh_cm"),
    notes: text("notes"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({ clientLogged: index("idx_client_body_logs_client_logged").on(t.clientId, t.loggedAt) }),
);

/**
 * Cycle tracking in the client app (lib/cycle.ts). Health data: the member
 * turns it on with its own consent, it is private to them unless they share
 * it with the coach, and "delete everything" wipes all three tables.
 */
export const cycleSettings = sqliteTable("cycle_settings", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  consentAt: integer("consent_at").notNull(),
  shareWithCoach: integer("share_with_coach", { mode: "boolean" }).notNull().default(false),
  /** "cycle" tracks periods; "none" is check-ins only (no periods at the moment). */
  mode: text("mode", { enum: ["cycle", "none"] }).notNull().default("cycle"),
  updatedAt: integer("updated_at").notNull(),
});

export const cyclePeriods = sqliteTable(
  "cycle_periods",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    startDay: text("start_day").notNull(),
    endDay: text("end_day"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("idx_cycle_periods_uniq").on(t.clientId, t.startDay) }),
);

/** One day's check-in: each scale 1-3, null where not answered. */
export const cycleDays = sqliteTable(
  "cycle_days",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    energy: integer("energy"),
    mood: integer("mood"),
    sleep: integer("sleep"),
    pain: integer("pain"),
    cravings: integer("cravings"),
    note: text("note"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("idx_cycle_days_uniq").on(t.clientId, t.day) }),
);

export const workoutSessions = sqliteTable("workout_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  programId: integer("program_id").references(() => workoutPrograms.id, { onDelete: "set null" }),
  /** The DIY program enrolment this session belongs to (lib/programs/enrolments.ts). */
  enrolmentId: integer("enrolment_id"),
  dayPosition: integer("day_position").notNull().default(0),
  programTitle: text("program_title").notNull(),
  dayName: text("day_name").notNull(),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
  /** Post-session perceived exertion (1-10) for load monitoring. */
  sessionRpe: real("session_rpe"),
  /** Optional post-session soreness rating (1-5). */
  soreness: integer("soreness"),
  updatedAt: integer("updated_at").notNull(),
});
export type WorkoutSession = typeof workoutSessions.$inferSelect;

export const workoutSessionExercises = sqliteTable("workout_session_exercises", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: integer("session_id").notNull().references(() => workoutSessions.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  section: text("section", { enum: ["warmup", "workout", "cooldown"] }).notNull().default("workout"),
  exerciseKey: text("exercise_key").notNull(),
  name: text("name").notNull(),
  targetSets: integer("target_sets").notNull(),
  targetReps: text("target_reps"),
  restSeconds: integer("rest_seconds").notNull().default(0),
  notes: text("notes"),
  /** Copied from the programme: done back to back with the exercise above. */
  joined: integer("joined", { mode: "boolean" }).notNull().default(false),
  /** Copied from the programme: the target load as written. */
  load: text("load"),
  /** A program session's planned sets for this exercise (PlannedExercise JSON). */
  rxJson: text("rx_json"),
  /** Unified conditioning block type: strength, cardio, or circuit. */
  blockType: text("block_type", { enum: ["strength", "cardio", "circuit"] }).notNull().default("strength"),
  /** Prescribed cardio/circuit targets snapshot JSON. */
  cardioMetaJson: text("cardio_meta_json"),
});

export const workoutSetLogs = sqliteTable("workout_set_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionExerciseId: integer("session_exercise_id").notNull().references(() => workoutSessionExercises.id, { onDelete: "cascade" }),
  setNumber: integer("set_number").notNull(),
  weightKg: real("weight_kg"),
  reps: integer("reps"),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  /** The weight the program planned for this set (kg). */
  targetWeightKg: real("target_weight_kg"),
  /** How hard the set felt, 1 to 10, if the member said. */
  rpe: real("rpe"),
  /** Logged cardio distance in metres. */
  distanceM: integer("distance_m"),
  /** Logged cardio/circuit duration in seconds. */
  durationSec: integer("duration_sec"),
  /** Logged circuit rounds completed. */
  roundsCompleted: real("rounds_completed"),
  /** Logged pace or split string (e.g. "4:12/km"). */
  paceText: text("pace_text"),
});

/**
 * Something a business sells online from a campaign landing page (Stripe
 * Checkout). items_json = [{ therapyId, sessions }]: each becomes a session
 * bundle (packages row) on the buyer's client record when they pay.
 */
export const offers = sqliteTable("offers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  campaignId: integer("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  priceCents: integer("price_cents").notNull(),
  compareAtCents: integer("compare_at_cents"),
  currency: text("currency").notNull().default("eur"),
  itemsJson: text("items_json").notNull().default("[]"),
  quantityLimit: integer("quantity_limit"),
  saleStartsAt: integer("sale_starts_at"),
  saleEndsAt: integer("sale_ends_at"),
  useByDate: text("use_by_date").notNull(),
  useWithinDays: integer("use_within_days"),
  terms: text("terms"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
export type Offer = typeof offers.$inferSelect;

export const offerOrders = sqliteTable("offer_orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  offerId: integer("offer_id").notNull().references(() => offers.id, { onDelete: "cascade" }),
  stripeSessionId: text("stripe_session_id").unique(),
  stripeAccountId: text("stripe_account_id").notNull(),
  paymentIntentId: text("payment_intent_id"),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull(),
  status: text("status", { enum: ["pending", "paid", "expired", "refunded", "failed"] }).notNull().default("pending"),
  email: text("email"),
  name: text("name"),
  phone: text("phone"),
  clientId: integer("client_id").references(() => clients.id, { onDelete: "set null" }),
  packageIdsJson: text("package_ids_json"),
  createdAt: integer("created_at").notNull(),
  paidAt: integer("paid_at"),
  refundedAt: integer("refunded_at"),
  /** JSON Arrival from the checkout page, handed to the lead on payment. */
  arrival: text("arrival"),
  /** What Stripe has refunded so far (lib/offers/refundModel.ts); the payment row is lowered by it. */
  refundedCents: integer("refunded_cents").notNull().default(0),
  /** The payments row written for this order. Null for orders paid before it was kept. */
  paymentId: integer("payment_id"),
});
export type OfferOrder = typeof offerOrders.$inferSelect;

/**
 * A gift voucher bought in the business's online store (lib/vouchers). One
 * voucher per order. `colourway` is the card's colours as JSON, kept so a
 * voucher never changes colour when the brand palette does. `site_url` is
 * the site the buyer was on (its own domain in production), so emails sent
 * later by the ticker link back to the right place.
 */
export const voucherOrders = sqliteTable("voucher_orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["amount", "treatment"] }).notNull(),
  valueCents: integer("value_cents").notNull(),
  therapyId: integer("therapy_id").references(() => therapies.id, { onDelete: "set null" }),
  buyerName: text("buyer_name").notNull(),
  buyerEmail: text("buyer_email").notNull(),
  /** Digits only, as normalizePhone gives it (lib/whatsapp/phone). */
  buyerPhone: text("buyer_phone"),
  recipientName: text("recipient_name").notNull(),
  recipientEmail: text("recipient_email"),
  /** Digits only. Required when the gift goes to the recipient; their email is optional. */
  recipientPhone: text("recipient_phone"),
  fromName: text("from_name").notNull(),
  message: text("message"),
  colourway: text("colourway").notNull(),
  deliverTo: text("deliver_to", { enum: ["buyer", "recipient"] }).notNull(),
  /** YYYY-MM-DD (sent at 09:00 Irish time that day), or null for at once. */
  deliverOn: text("deliver_on"),
  status: text("status", { enum: ["pending", "paid", "expired", "refunded", "failed"] }).notNull().default("pending"),
  stripeAccountId: text("stripe_account_id").notNull(),
  stripeSessionId: text("stripe_session_id").unique(),
  paymentIntentId: text("payment_intent_id"),
  giftVoucherId: integer("gift_voucher_id").references(() => giftVouchers.id, { onDelete: "set null" }),
  siteId: integer("site_id"),
  siteUrl: text("site_url").notNull(),
  deliveredAt: integer("delivered_at"),
  deliveryError: text("delivery_error"),
  /** How the gift went or was tried: by email, by WhatsApp, or to the buyer's email to pass on. */
  deliveredVia: text("delivered_via", { enum: ["email", "whatsapp", "buyer"] }),
  /** JSON Arrival (utm_source/utm_campaign/fbclid/referrer) from the buyer's visit, for ad attribution. */
  arrival: text("arrival"),
  createdAt: integer("created_at").notNull(),
  paidAt: integer("paid_at"),
});
export type VoucherOrder = typeof voucherOrders.$inferSelect;

/** One use of a voucher. balance_eur on the voucher is its value less the sum of these. */
export const voucherRedemptions = sqliteTable("voucher_redemptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  voucherId: integer("voucher_id").notNull().references(() => giftVouchers.id, { onDelete: "cascade" }),
  amountEur: real("amount_eur").notNull(),
  appointmentId: integer("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
  paymentId: integer("payment_id").references(() => payments.id, { onDelete: "set null" }),
  redeemedByUserId: integer("redeemed_by_user_id"),
  createdAt: integer("created_at").notNull(),
});
export type VoucherRedemption = typeof voucherRedemptions.$inferSelect;

/**
 * A receipt for money received (lib/receipts). One per source row: a cash,
 * card or bank transfer payment, an online offer order, an online voucher
 * order, or a gift voucher sold at the desk. `number` (R-000123) is made from
 * the AUTOINCREMENT id when the receipt is first issued, so it is sequential
 * per business and never reused. No foreign keys: a full refund deletes the
 * order's payment row and the receipt stays, marked refunded or void.
 */
export const receipts = sqliteTable("receipts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: text("number").notNull().unique(),
  paymentId: integer("payment_id"),
  offerOrderId: integer("offer_order_id"),
  voucherOrderId: integer("voucher_order_id"),
  giftVoucherId: integer("gift_voucher_id"),
  clientId: integer("client_id"),
  issuedAt: integer("issued_at").notNull(),
  totalCents: integer("total_cents").notNull(),
  /** Set when the payment it was for was removed (a cancelled booking, a deleted client). */
  voidedAt: integer("voided_at"),
  /** The last time it was emailed; automatic sends skip a receipt already emailed. */
  emailedAt: integer("emailed_at"),
  /** When the money was paid (ms), kept so a void receipt still shows the payment's date. */
  paidAt: integer("paid_at"),
});
export type Receipt = typeof receipts.$inferSelect;

/** The member's own training days for one assigned programme ("1,3,5" = Mon, Wed, Fri). */
export const trainingPlans = sqliteTable("training_plans", {
  clientId: integer("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  programId: integer("program_id").references(() => workoutPrograms.id, { onDelete: "set null" }),
  weekdays: text("weekdays").notNull().default(""),
  updatedAt: integer("updated_at").notNull(),
});

/** A meal a client logged in their app: read from a photo or a label by the AI, or typed in (lib/meals.ts). */
export const mealLogs = sqliteTable(
  "meal_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Irish calendar day, YYYY-MM-DD. */
    day: text("day").notNull(),
    loggedAt: integer("logged_at").notNull(),
    name: text("name").notNull(),
    itemsJson: text("items_json").notNull().default("[]"), // JSON MealItem[]
    calories: real("calories").notNull().default(0),
    protein: real("protein").notNull().default(0),
    carbs: real("carbs").notNull().default(0),
    fat: real("fat").notNull().default(0),
    kind: text("kind", { enum: ["meal", "label", "manual"] }).notNull().default("meal"),
    servings: real("servings").notNull().default(1),
    confidence: text("confidence", { enum: ["high", "medium", "low"] }),
    notes: text("notes"),
    photo: text("photo"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ byClientDay: index("idx_meal_logs_client_day").on(t.clientId, t.day) }),
);
export type MealLog = typeof mealLogs.$inferSelect;

/**
 * The Jev trial: for each inbound message Claude triaged, what Jev said about
 * the same message, side by side, so the two can be compared before Jev is
 * trusted with the inbox. Message text isn't copied: join on owner + message id.
 */
export const jevTriageTrial = sqliteTable("jev_triage_trial", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ownerType: text("owner_type", { enum: ["lead", "client"] }).notNull(),
  messageId: integer("message_id").notNull(),
  channel: text("channel").notNull(),
  claudeCategory: text("claude_category").notNull(),
  claudePriority: text("claude_priority").notNull(),
  claudeSensitive: integer("claude_sensitive", { mode: "boolean" }).notNull(),
  jevCategory: text("jev_category"),
  jevPriority: text("jev_priority"),
  jevSensitive: integer("jev_sensitive", { mode: "boolean" }),
  jevConfidence: real("jev_confidence"),
  jevMs: integer("jev_ms"),
  error: text("error"),
  createdAt: integer("created_at").notNull(),
});

/** A gym's own version of a platform program (lib/programs/library.ts). */
export const programTemplates = sqliteTable("program_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** The platform program key it was copied from. */
  basedOn: text("based_on").notNull(),
  engine: text("engine").notNull(),
  name: text("name").notNull(),
  templateJson: text("template_json").notNull(),
  createdBy: integer("created_by"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** A platform program the gym hid from its members. */
export const programLibraryHidden = sqliteTable("program_library_hidden", {
  programKey: text("program_key").primaryKey(),
  hiddenBy: integer("hidden_by"),
  hiddenAt: integer("hidden_at").notNull(),
});

/** A member running a library program. One active or paused per member. */
export const programEnrolments = sqliteTable("program_enrolments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  /** Platform program key; null for a gym copy. */
  programKey: text("program_key"),
  copyId: integer("copy_id").references(() => programTemplates.id, { onDelete: "set null" }),
  /** The template as it was when the member started. */
  templateJson: text("template_json").notNull(),
  maxesJson: text("maxes_json").notNull().default("{}"),
  tmsJson: text("tms_json").notNull().default("{}"),
  week: integer("week").notNull().default(0),
  day: integer("day").notNull().default(0),
  /** The rest of the engine state (weights, misses, stages, cycle, finished...). */
  stateJson: text("state_json").notNull().default("{}"),
  status: text("status", { enum: ["active", "paused", "ended"] }).notNull().default("active"),
  /** YYYY-MM-DD. */
  startDate: text("start_date").notNull(),
  /** Training weekdays, "1,3,5" (1 = Monday). */
  weekdays: text("weekdays").notNull().default(""),
  /** The staff user who set this program for the member; null when the member chose it. */
  assignedBy: integer("assigned_by"),
  assignedAt: integer("assigned_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  endedAt: integer("ended_at"),
});

/** A program a DIY member built for themselves (lib/programs/memberPrograms.ts). Private to the member; staff read it. */
export const memberBuiltPrograms = sqliteTable("member_programs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  templateJson: text("template_json").notNull(),
  /** Maxes carried from the member's current program, offered when they start it. */
  maxesJson: text("maxes_json").notNull().default("{}"),
  /** The platform key or "copy-<id>" it was built from; null when built from blank. */
  basedOn: text("based_on"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Every change to an enrolment, with who made it and why. */
export const programEnrolmentEvents = sqliteTable("program_enrolment_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  enrolmentId: integer("enrolment_id")
    .notNull()
    .references(() => programEnrolments.id, { onDelete: "cascade" }),
  at: integer("at").notNull(),
  /** "engine", "member" or "staff:<userId>". */
  actor: text("actor").notNull(),
  actorName: text("actor_name"),
  kind: text("kind").notNull(),
  reason: text("reason").notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  sessionId: integer("session_id"),
});

/** Staff decisions on whether a lead and a client are the same person (Adonis business map, lib/adonisMap). */
export const personLinkDecisions = sqliteTable(
  "person_link_decisions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    decision: text("decision", { enum: ["join", "separate"] }).notNull(),
    decidedByUserId: integer("decided_by_user_id"),
    decidedAt: integer("decided_at").notNull(),
  },
  (t) => ({ pair: uniqueIndex("idx_person_link_decisions_pair").on(t.leadId, t.clientId) }),
);

/**
 * Earlier (source, sourceLeadId) pairs of a lead. One person is one lead, so
 * a second enquiry (a new Meta lead id, a website form) lands on the card
 * they already have; the lead then carries the newest pair (Meta conversion
 * events use it) and the older ones are kept here. upsertLead checks both, so
 * a repeat delivery of any of them is a no-op.
 */
export const leadSourceRefs = sqliteTable(
  "lead_source_refs",
  {
    source: text("source").notNull(),
    sourceLeadId: text("source_lead_id").notNull(),
    leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.source, t.sourceLeadId] }), lead: index("idx_lead_source_refs_lead").on(t.leadId) }),
);

/**
 * Proactive operator ledger (Phase A): every opportunity detected by Adonis
 * across slot fill, churn recovery, lead rescue, Google reviews, Meta ad guard,
 * and unified inbox triage, with strict 7-day verified DB attribution and
 * Earned Trust tracking.
 */
export const adonisActions = sqliteTable(
  "adonis_actions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    domain: text("domain").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status").notNull(),
    priority: integer("priority").notNull().default(50),
    confidence: real("confidence").notNull().default(0.9),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    targetLabel: text("target_label").notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    previewText: text("preview_text").notNull(),
    editedText: text("edited_text"),
    payloadJson: text("payload_json").notNull(),
    expectedValueCents: integer("expected_value_cents").notNull().default(0),
    verifiedValueCents: integer("verified_value_cents"),
    verifiedReason: text("verified_reason"),
    verifiedAt: integer("verified_at"),
    minutesSaved: integer("minutes_saved").notNull().default(4),
    autonomyTier: text("autonomy_tier").notNull(),
    guardrailReasonsJson: text("guardrail_reasons_json").notNull().default("[]"),
    outcomeError: text("outcome_error"),
    decidedByUserId: integer("decided_by_user_id"),
    createdAt: integer("created_at").notNull(),
    decidedAt: integer("decided_at"),
    executedAt: integer("executed_at"),
    expiresAt: integer("expires_at"),
  },
  (t) => ({
    statusPrio: index("idx_adonis_actions_status_prio").on(t.status, t.priority, t.createdAt),
    domainDedupe: index("idx_adonis_actions_domain_dedupe").on(t.domain, t.dedupeKey),
    targetExec: index("idx_adonis_actions_target_exec").on(t.targetType, t.targetId, t.executedAt),
  }),
);

export type AdonisAction = typeof adonisActions.$inferSelect;
export type NewAdonisAction = typeof adonisActions.$inferInsert;

export const outreachCampaigns = sqliteTable("outreach_campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  locationQuery: text("location_query").notNull(),
  lat: real("lat"),
  lng: real("lng"),
  radiusKm: integer("radius_km").notNull().default(15),
  keywordsJson: text("keywords_json").notNull().default("[]"),
  offerPitch: text("offer_pitch").notNull().default(""),
  followUpCount: integer("follow_up_count").notNull().default(2),
  followUpGapDays: integer("follow_up_gap_days").notNull().default(4),
  dailySendCap: integer("daily_send_cap").notNull().default(15),
  status: text("status").notNull().default("draft"), // draft | active | paused | complete
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  pauseReason: text("pause_reason"),
  pipelineId: integer("pipeline_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const outreachProspects = sqliteTable(
  "outreach_prospects",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => outreachCampaigns.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    businessName: text("business_name").notNull(),
    category: text("category").notNull().default(""),
    address: text("address").notNull().default(""),
    distanceKm: real("distance_km"),
    rating: real("rating"),
    reviewCount: integer("review_count"),
    phone: text("phone"),
    websiteUrl: text("website_url"),
    websiteDomain: text("website_domain"),
    googleMapsUrl: text("google_maps_url"),
    email: text("email"),
    emailCandidatesJson: text("email_candidates_json").notNull().default("[]"),
    contactPageUrl: text("contact_page_url"),
    socialLinksJson: text("social_links_json").notNull().default("{}"),
    siteSummary: text("site_summary").notNull().default(""),
    enrichStatus: text("enrich_status").notNull().default("pending"), // pending | enriched | no_email | failed
    enrichError: text("enrich_error"),
    channel: text("channel").notNull().default("email"), // email | call
    status: text("status").notNull().default("discovered"),
    callStatus: text("call_status"), // to_call | left_message | spoke | interested | not_interested
    callNotes: text("call_notes").notNull().default(""),
    promotedLeadId: integer("promoted_lead_id"),
    lastContactedAt: integer("last_contacted_at"),
    repliedAt: integer("replied_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    campaignPlaceUnique: uniqueIndex("uq_outreach_prospects_campaign_place").on(t.campaignId, t.placeId),
    campaignStatusIdx: index("idx_outreach_prospects_campaign_status").on(t.campaignId, t.status),
    domainIdx: index("idx_outreach_prospects_domain").on(t.websiteDomain),
    placeIdx: index("idx_outreach_prospects_place").on(t.placeId),
  }),
);

export const outreachMessages = sqliteTable(
  "outreach_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => outreachCampaigns.id, { onDelete: "cascade" }),
    prospectId: integer("prospect_id")
      .notNull()
      .references(() => outreachProspects.id, { onDelete: "cascade" }),
    step: integer("step").notNull(), // 1 | 2 | 3
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull(),
    status: text("status").notNull().default("draft"), // draft | approved | queued | sent | cancelled | failed
    scheduledFor: integer("scheduled_for"),
    sentAt: integer("sent_at"),
    providerMessageId: text("provider_message_id"),
    threadKey: text("thread_key"),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    prospectStepUnique: uniqueIndex("uq_outreach_messages_prospect_step").on(t.prospectId, t.step),
    statusSchedIdx: index("idx_outreach_messages_status_sched").on(t.status, t.scheduledFor),
  }),
);

export const outreachSuppressions = sqliteTable(
  "outreach_suppressions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email"),
    domain: text("domain"),
    reason: text("reason").notNull(), // unsubscribed | replied_no | bounced | manual
    sourceProspectId: integer("source_prospect_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({
    emailIdx: index("idx_outreach_suppressions_email").on(t.email),
    domainIdx: index("idx_outreach_suppressions_domain").on(t.domain),
  }),
);

export type OutreachCampaign = typeof outreachCampaigns.$inferSelect;
export type OutreachProspect = typeof outreachProspects.$inferSelect;
export type OutreachMessage = typeof outreachMessages.$inferSelect;
export type OutreachSuppression = typeof outreachSuppressions.$inferSelect;

// ── Dynamic custom fields (Facebook Lead Ads, spreadsheet imports, manual) ───
// Tenant-scoped field registry + polymorphic values for leads and clients.
// `sensitive = true` ("Staff only") fields are excluded from Adonis AI tools,
// Adonis Map, and outbound messages.

export const customFields = sqliteTable(
  "custom_fields",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    key: text("key").notNull().unique(),
    label: text("label").notNull(),
    source: text("source", { enum: ["facebook", "import", "manual"] }).notNull().default("manual"),
    sensitive: integer("sensitive", { mode: "boolean" }).notNull().default(false),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    keyUnique: uniqueIndex("uq_custom_fields_key").on(t.key),
  }),
);

export const customFieldValues = sqliteTable(
  "custom_field_values",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type", { enum: ["lead", "client"] }).notNull(),
    entityId: integer("entity_id").notNull(),
    fieldId: integer("field_id")
      .notNull()
      .references(() => customFields.id, { onDelete: "cascade" }),
    value: text("value").notNull(),
    source: text("source", { enum: ["facebook", "import", "manual", "lead_copy"] }).notNull().default("manual"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    entityFieldUnique: uniqueIndex("uq_custom_field_values_entity_field").on(t.entityType, t.entityId, t.fieldId),
    entityIdx: index("idx_custom_field_values_entity").on(t.entityType, t.entityId),
    fieldIdx: index("idx_custom_field_values_field").on(t.fieldId),
  }),
);

export type CustomField = typeof customFields.$inferSelect;
export type CustomFieldValue = typeof customFieldValues.$inferSelect;

// ── GAA Club Squads, Fixtures, Availability & 1–15 Team Sheets (lib/gaa/) ─────

export const gaaSquads = sqliteTable("gaa_squads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  code: text("code", { enum: ["hurling", "football", "camogie", "lgfa"] })
    .notNull()
    .default("hurling"),
  ageGroup: text("age_group"),
  season: text("season"),
  defaultFormat: integer("default_format").notNull().default(15),
  primaryColour: text("primary_colour"),
  secondaryColour: text("secondary_colour"),
  isArchived: integer("is_archived", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const gaaSquadMembers = sqliteTable(
  "gaa_squad_members",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    squadId: integer("squad_id")
      .notNull()
      .references(() => gaaSquads.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    primaryPosition: text("primary_position"),
    secondaryPosition: text("secondary_position"),
    positionGroup: text("position_group", {
      enum: ["goalkeeper", "backs", "midfield", "forwards"],
    }),
    defaultJersey: integer("default_jersey"),
    preferredSide: text("preferred_side", { enum: ["right", "left", "both"] }),
    availabilityStatus: text("availability_status", {
      enum: ["fit", "doubtful", "injured", "unavailable"],
    })
      .notNull()
      .default("fit"),
    availabilityNote: text("availability_note"),
    addedAt: integer("added_at").notNull(),
  },
  (t) => ({
    uniq: uniqueIndex("uq_gaa_squad_members_squad_client").on(t.squadId, t.clientId),
    byClient: index("idx_gaa_squad_members_client").on(t.clientId),
  }),
);

export const gaaEvents = sqliteTable(
  "gaa_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    squadId: integer("squad_id")
      .notNull()
      .references(() => gaaSquads.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["match", "training"] }).notNull().default("match"),
    title: text("title").notNull(),
    opponent: text("opponent"),
    competition: text("competition"),
    homeAway: text("home_away", { enum: ["home", "away", "neutral"] })
      .notNull()
      .default("home"),
    date: text("date").notNull(),
    startTime: text("start_time").notNull(),
    meetTime: text("meet_time"),
    venueName: text("venue_name"),
    venueAddress: text("venue_address"),
    venueEircode: text("venue_eircode"),
    venueMapsUrl: text("venue_maps_url"),
    notes: text("notes"),
    status: text("status", { enum: ["scheduled", "completed", "postponed", "cancelled"] })
      .notNull()
      .default("scheduled"),
    ourGoals: integer("our_goals"),
    ourPoints: integer("our_points"),
    oppGoals: integer("opp_goals"),
    oppPoints: integer("opp_points"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    bySquadDate: index("idx_gaa_events_squad_date").on(t.squadId, t.date, t.startTime),
  }),
);

export const gaaEventRsvps = sqliteTable(
  "gaa_event_rsvps",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: integer("event_id")
      .notNull()
      .references(() => gaaEvents.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["in", "doubtful", "out"] }).notNull(),
    reason: text("reason"),
    attended: integer("attended", { mode: "boolean" }),
    minutesPlayed: integer("minutes_played"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    uniq: uniqueIndex("uq_gaa_event_rsvps_event_client").on(t.eventId, t.clientId),
    byClient: index("idx_gaa_event_rsvps_client").on(t.clientId),
  }),
);

export const gaaTeamSheets = sqliteTable(
  "gaa_team_sheets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    squadId: integer("squad_id")
      .notNull()
      .references(() => gaaSquads.id, { onDelete: "cascade" }),
    eventId: integer("event_id").references(() => gaaEvents.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    format: integer("format").notNull().default(15),
    status: text("status", { enum: ["draft", "published"] }).notNull().default("draft"),
    publishedAt: integer("published_at"),
    tacticalNotes: text("tactical_notes"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    bySquad: index("idx_gaa_team_sheets_squad").on(t.squadId),
  }),
);

export const gaaTeamSheetSlots = sqliteTable(
  "gaa_team_sheet_slots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    teamSheetId: integer("team_sheet_id")
      .notNull()
      .references(() => gaaTeamSheets.id, { onDelete: "cascade" }),
    slotNumber: integer("slot_number").notNull(),
    clientId: integer("client_id").references(() => clients.id, { onDelete: "set null" }),
    customLabel: text("custom_label"),
    roleBadge: text("role_badge", { enum: ["captain", "vice_captain"] }),
    note: text("note"),
  },
  (t) => ({
    uniq: uniqueIndex("uq_gaa_team_sheet_slots_sheet_slot").on(t.teamSheetId, t.slotNumber),
  }),
);

export type GaaSquad = typeof gaaSquads.$inferSelect;
export type GaaSquadMember = typeof gaaSquadMembers.$inferSelect;
export type GaaEvent = typeof gaaEvents.$inferSelect;
export type GaaEventRsvp = typeof gaaEventRsvps.$inferSelect;
export type GaaTeamSheet = typeof gaaTeamSheets.$inferSelect;
export type GaaTeamSheetSlot = typeof gaaTeamSheetSlots.$inferSelect;

// ── Unified Visual Workflows (Automations v2) ─────────────────────────────────

export const workflowFolders = sqliteTable("workflow_folders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  color: text("color"),
  position: integer("position").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const workflows = sqliteTable(
  "workflows",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    slug: text("slug").unique(),
    legacyTriggerKey: text("legacy_trigger_key").unique(),
    folderId: integer("folder_id").references(() => workflowFolders.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["active", "paused", "draft"] }).notNull().default("draft"),
    triggerType: text("trigger_type").notNull(),
    triggerConfigJson: text("trigger_config_json").notNull().default("{}"),
    stepsJson: text("steps_json").notNull().default("[]"),
    settingsJson: text("settings_json").notNull().default("{}"),
    webhookToken: text("webhook_token").unique(),
    templateId: text("template_id"),
    lastWebhookPayloadJson: text("last_webhook_payload_json"),
    lastWebhookAt: integer("last_webhook_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    byTriggerStatus: index("idx_workflows_trigger_status").on(t.triggerType, t.status),
    byFolder: index("idx_workflows_folder").on(t.folderId),
  }),
);

export const workflowRuns = sqliteTable(
  "workflow_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workflowId: integer("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["active", "waiting", "finished", "stopped", "failed"] })
      .notNull()
      .default("active"),
    contactType: text("contact_type", { enum: ["lead", "client", "external"] })
      .notNull()
      .default("external"),
    leadId: integer("lead_id"),
    clientId: integer("client_id"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    triggerEvent: text("trigger_event").notNull(),
    currentStepId: text("current_step_id"),
    nextRunAt: integer("next_run_at"),
    contextJson: text("context_json").notNull().default("{}"),
    stopReason: text("stop_reason"),
    error: text("error"),
    retryCount: integer("retry_count").notNull().default(0),
    entityKey: text("entity_key"),
    claimedAt: integer("claimed_at"),
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at"),
  },
  (t) => ({
    byDue: index("idx_workflow_runs_due").on(t.status, t.nextRunAt),
    byWorkflow: index("idx_workflow_runs_workflow").on(t.workflowId, t.startedAt),
    byLead: index("idx_workflow_runs_lead").on(t.leadId, t.status),
    byClient: index("idx_workflow_runs_client").on(t.clientId, t.status),
    byEntityKey: index("idx_workflow_runs_entity").on(t.entityKey, t.status),
  }),
);

export const workflowStepLogs = sqliteTable(
  "workflow_step_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: integer("run_id")
      .notNull()
      .references(() => workflowRuns.id, { onDelete: "cascade" }),
    workflowId: integer("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    stepType: text("step_type").notNull(),
    stepLabel: text("step_label").notNull().default(""),
    status: text("status", { enum: ["ok", "skipped", "waiting", "failed", "cancelled"] }).notNull(),
    summary: text("summary").notNull().default(""),
    outputJson: text("output_json"),
    error: text("error"),
    providerMessageId: text("provider_message_id"),
    executedAt: integer("executed_at").notNull(),
  },
  (t) => ({
    byRun: index("idx_workflow_step_logs_run").on(t.runId, t.executedAt),
    byWorkflowStep: index("idx_workflow_step_logs_wf_step").on(t.workflowId, t.stepId),
    byProviderMsg: index("idx_workflow_step_logs_provider").on(t.providerMessageId),
  }),
);

export type WorkflowFolderRow = typeof workflowFolders.$inferSelect;
export type WorkflowRow = typeof workflows.$inferSelect;
export type WorkflowRunRow = typeof workflowRuns.$inferSelect;
export type WorkflowStepLogRow = typeof workflowStepLogs.$inferSelect;

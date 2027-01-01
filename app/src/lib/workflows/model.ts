// Pure workflow domain model: triggers, step types, condition evaluator,
// variable interpolation, recursive tree navigation, and validation.

export type WorkflowStatus = "active" | "paused" | "draft";
export type WorkflowRunStatus = "active" | "waiting" | "finished" | "stopped" | "failed";
export type WorkflowStepLogStatus = "ok" | "skipped" | "waiting" | "failed" | "cancelled";
export type IntervalUnit = "minutes" | "hours" | "days";

export type WorkflowTriggerType =
  | "lead.created"
  | "lead.stage_changed"
  | "lead.replied"
  | "lead.call_booked"
  | "lead.tag_added"
  | "form.submitted"
  | "appointment.booked"
  | "appointment.rescheduled"
  | "appointment.cancelled"
  | "appointment.completed"
  | "appointment.no_show"
  | "class.booked"
  | "class.cancelled"
  | "class.no_show"
  | "offer.purchased"
  | "checkout.abandoned"
  | "payment.failed"
  | "membership.created"
  | "membership.cancelled"
  | "client.created"
  | "client.checkin_submitted"
  | "client.initial_qa_completed"
  | "client.plan_assigned"
  | "client.birthday"
  | "webhook.received";

export type TriggerGroup = "leads" | "appointments" | "sales" | "clients" | "integrations";

export interface TriggerCatalogItem {
  type: WorkflowTriggerType;
  group: TriggerGroup;
  label: string;
  shortLabel: string;
  description: string;
  defaultStopRules: Partial<WorkflowSettings>;
}

export const TRIGGER_GROUP_LABELS: Record<TriggerGroup, string> = {
  leads: "Leads & Pipeline",
  appointments: "Appointments & Classes",
  sales: "Sales & Memberships",
  clients: "Clients & Coaching",
  integrations: "Integrations",
};

export const WORKFLOW_TRIGGERS: TriggerCatalogItem[] = [
  {
    type: "lead.created",
    group: "leads",
    label: "New lead created",
    shortLabel: "New lead",
    description: "Fires when an enquiry arrives from your website, Facebook Lead Ad, campaign page, or manual entry.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true },
  },
  {
    type: "lead.stage_changed",
    group: "leads",
    label: "Lead moved to stage",
    shortLabel: "Stage changed",
    description: "Fires when a lead enters a chosen column on your leads board.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true },
  },
  {
    type: "lead.replied",
    group: "leads",
    label: "Lead replies",
    shortLabel: "Lead replied",
    description: "Fires when a lead or client sends an inbound WhatsApp, email, or DM message.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true },
  },
  {
    type: "lead.call_booked",
    group: "leads",
    label: "Call booked with lead",
    shortLabel: "Call booked",
    description: "Fires when a sales call is scheduled for a lead. Supports reminders counted back from the call time.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: true, stopOnLost: true, stopOnNoShow: true },
  },
  {
    type: "lead.tag_added",
    group: "leads",
    label: "Tag added to contact",
    shortLabel: "Tag added",
    description: "Fires when a tag is applied to a lead or client.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: true },
  },
  {
    type: "form.submitted",
    group: "leads",
    label: "Public form submitted",
    shortLabel: "Form submitted",
    description: "Fires when someone submits a public Adonis form.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true },
  },
  {
    type: "appointment.booked",
    group: "appointments",
    label: "Appointment booked",
    shortLabel: "Appointment booked",
    description: "Fires when a 1-to-1 appointment is booked. Supports reminders before the appointment.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false, stopOnNoShow: true },
  },
  {
    type: "appointment.rescheduled",
    group: "appointments",
    label: "Appointment rescheduled",
    shortLabel: "Appointment rescheduled",
    description: "Fires when an existing 1-to-1 appointment is moved to a new date or time.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false, stopOnNoShow: true },
  },
  {
    type: "appointment.cancelled",
    group: "appointments",
    label: "Appointment cancelled",
    shortLabel: "Appointment cancelled",
    description: "Fires when an appointment is cancelled.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "appointment.completed",
    group: "appointments",
    label: "Appointment completed",
    shortLabel: "Appointment completed",
    description: "Fires after a 1-to-1 appointment finishes. Ideal for review requests or follow-up offers.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "appointment.no_show",
    group: "appointments",
    label: "Appointment no-show",
    shortLabel: "No-show",
    description: "Fires when a client does not show up for an appointment.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: false, stopOnLost: true },
  },
  {
    type: "class.booked",
    group: "appointments",
    label: "Class spot booked",
    shortLabel: "Class booked",
    description: "Fires when a member books into a timetable class session.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false, stopOnNoShow: true },
  },
  {
    type: "class.cancelled",
    group: "appointments",
    label: "Class booking cancelled",
    shortLabel: "Class cancelled",
    description: "Fires when a member cancels their spot in a class session.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "class.no_show",
    group: "appointments",
    label: "Class no-show",
    shortLabel: "Class no-show",
    description: "Fires when a member is marked as a no-show for a class session.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "offer.purchased",
    group: "sales",
    label: "Offer, voucher or package purchased",
    shortLabel: "Purchase completed",
    description: "Fires when someone completes checkout for an offer, gift voucher, or package.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "checkout.abandoned",
    group: "sales",
    label: "Checkout abandoned",
    shortLabel: "Checkout abandoned",
    description: "Fires when someone enters details at checkout but does not finish paying.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true },
  },
  {
    type: "payment.failed",
    group: "sales",
    label: "Payment failed",
    shortLabel: "Payment failed",
    description: "Fires when a recurring Stripe or Direct Debit membership payment fails.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: true, stopOnLost: false },
  },
  {
    type: "membership.created",
    group: "sales",
    label: "Membership started",
    shortLabel: "Membership started",
    description: "Fires when a client starts a new recurring membership.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "membership.cancelled",
    group: "sales",
    label: "Membership cancelled",
    shortLabel: "Membership cancelled",
    description: "Fires when a client membership is cancelled.",
    defaultStopRules: { stopOnReply: true, stopOnBooked: false, stopOnPurchased: true, stopOnLost: false },
  },
  {
    type: "client.created",
    group: "clients",
    label: "New client added",
    shortLabel: "New client",
    description: "Fires when a new client is created on your roster.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "client.checkin_submitted",
    group: "clients",
    label: "Client submits a check-in",
    shortLabel: "Check-in submitted",
    description: "Fires when a client sends their weekly check-in from the client app.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "client.initial_qa_completed",
    group: "clients",
    label: "Client completes welcome Q&A",
    shortLabel: "Welcome Q&A done",
    description: "Fires once when a member submits their initial onboarding Q&A.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "client.plan_assigned",
    group: "clients",
    label: "Workout or nutrition plan assigned",
    shortLabel: "Plan assigned",
    description: "Fires when a workout program or nutrition plan is assigned to a client.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "client.birthday",
    group: "clients",
    label: "Client's birthday",
    shortLabel: "Client birthday",
    description: "Runs automatically each morning for clients whose birthday is today.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
  {
    type: "webhook.received",
    group: "integrations",
    label: "Incoming webhook (Zapier / Make)",
    shortLabel: "Incoming webhook",
    description: "Generates a unique webhook URL so Zapier, Make, Typeform, or any external tool can start this workflow.",
    defaultStopRules: { stopOnReply: false, stopOnBooked: false, stopOnPurchased: false, stopOnLost: false },
  },
];

export const TRIGGER_MAP: Record<WorkflowTriggerType, TriggerCatalogItem> = Object.fromEntries(
  WORKFLOW_TRIGGERS.map((t) => [t.type, t]),
) as Record<WorkflowTriggerType, TriggerCatalogItem>;

export interface WorkflowTriggerConfig {
  source?: string | null;
  campaignContains?: string | null;
  stageRef?: string | null;
  channel?: string | null;
  tagSlug?: string | null;
  therapyId?: number | null;
  offerId?: number | null;
  planKind?: "any" | "workout" | "nutrition" | null;
  formSlug?: string | null;
  secretHeader?: string | null;
  entryConditions?: FilterStepConfig | null;
  excludeConditions?: FilterStepConfig | null;
}

export interface WorkflowSendingWindow {
  /** "HH:mm" local start time */
  start: string;
  /** "HH:mm" local end time (exclusive) */
  end: string;
  /** Days of week 0 = Sun ... 6 = Sat */
  days: number[];
}

export type WorkflowReentryPolicy = "allow" | "restart" | "once" | "skip_if_active";
export type WorkflowSendingHoursMode = "global" | "custom" | "always";
export type WorkflowPauseInFlightPolicy = "hold" | "cancel" | "continue";

export interface WorkflowSettings {
  stopOnReply: boolean;
  stopOnBooked: boolean;
  stopOnPurchased: boolean;
  stopOnLost: boolean;
  stopOnNoShow: boolean;
  reentryPolicy: WorkflowReentryPolicy;
  reentryCooldownHours?: number | null;
  respectSendingHours: boolean;
  sendingHoursMode?: WorkflowSendingHoursMode;
  customSendingWindow?: WorkflowSendingWindow | null;
  timeZone?: string | null;
  pauseInFlightPolicy?: WorkflowPauseInFlightPolicy;
}

export function defaultSettingsForTrigger(triggerType: WorkflowTriggerType): WorkflowSettings {
  const def = TRIGGER_MAP[triggerType]?.defaultStopRules ?? {};
  return {
    stopOnReply: def.stopOnReply ?? false,
    stopOnBooked: def.stopOnBooked ?? false,
    stopOnPurchased: def.stopOnPurchased ?? false,
    stopOnLost: def.stopOnLost ?? false,
    stopOnNoShow: def.stopOnNoShow ?? false,
    reentryPolicy: triggerType === "client.initial_qa_completed" ? "once" : "restart",
    reentryCooldownHours: null,
    respectSendingHours: true,
    sendingHoursMode: "global",
    customSendingWindow: null,
    timeZone: null,
    pauseInFlightPolicy: "hold",
  };
}

// ── Conditions ───────────────────────────────────────────────────────────────

export type ConditionField =
  | "has_phone"
  | "has_email"
  | "marketing_consent"
  | "therapy_interest"
  | "lead_source"
  | "lead_campaign"
  | "lead_stage"
  | "has_tag"
  | "lead_score"
  | "offer_name"
  | "custom_field"
  | "contact_type"
  | "assigned_staff_id"
  | "reply_text"
  | "reply_channel"
  | "day_of_week"
  | "time_of_day"
  | "webhook_field";

export type ConditionOperator =
  | "is_true"
  | "is_false"
  | "equals"
  | "not_equals"
  | "contains"
  | "not_contains"
  | "contains_any"
  | "starts_with"
  | "ends_with"
  | "in_list"
  | "not_in_list"
  | "is_empty"
  | "is_not_empty"
  | "greater_than"
  | "less_than"
  | "greater_or_equal"
  | "less_or_equal";

export interface ConditionRule {
  id: string;
  field: ConditionField;
  fieldPath?: string | null;
  operator: ConditionOperator;
  value?: string | null;
}

export const CONDITION_FIELDS: { value: ConditionField; label: string; kind: "boolean" | "text" | "number" }[] = [
  { value: "has_phone", label: "Has phone number", kind: "boolean" },
  { value: "has_email", label: "Has email address", kind: "boolean" },
  { value: "marketing_consent", label: "Agreed to marketing", kind: "boolean" },
  { value: "therapy_interest", label: "Therapy / interest", kind: "text" },
  { value: "lead_source", label: "Lead source", kind: "text" },
  { value: "lead_campaign", label: "Campaign name", kind: "text" },
  { value: "lead_stage", label: "Current lead stage", kind: "text" },
  { value: "has_tag", label: "Contact tag", kind: "text" },
  { value: "lead_score", label: "Lead score", kind: "number" },
  { value: "offer_name", label: "Offer / voucher name", kind: "text" },
  { value: "custom_field", label: "Custom field", kind: "text" },
  { value: "contact_type", label: "Contact type (lead / client)", kind: "text" },
  { value: "assigned_staff_id", label: "Assigned staff member", kind: "text" },
  { value: "reply_text", label: "Reply message text", kind: "text" },
  { value: "reply_channel", label: "Reply channel", kind: "text" },
  { value: "day_of_week", label: "Day of week", kind: "text" },
  { value: "time_of_day", label: "Time of day (HH:mm)", kind: "text" },
  { value: "webhook_field", label: "Webhook payload field", kind: "text" },
];

export const CONDITION_OPERATORS: { value: ConditionOperator; label: string; forKinds: ("boolean" | "text" | "number")[] }[] = [
  { value: "is_true", label: "is true", forKinds: ["boolean"] },
  { value: "is_false", label: "is false", forKinds: ["boolean"] },
  { value: "contains", label: "contains", forKinds: ["text"] },
  { value: "not_contains", label: "does not contain", forKinds: ["text"] },
  { value: "contains_any", label: "matches any keyword (comma-separated)", forKinds: ["text"] },
  { value: "starts_with", label: "starts with", forKinds: ["text"] },
  { value: "ends_with", label: "ends with", forKinds: ["text"] },
  { value: "in_list", label: "is one of (comma-separated)", forKinds: ["text", "number"] },
  { value: "not_in_list", label: "is not one of (comma-separated)", forKinds: ["text", "number"] },
  { value: "equals", label: "equals", forKinds: ["text", "number"] },
  { value: "not_equals", label: "does not equal", forKinds: ["text", "number"] },
  { value: "is_empty", label: "is empty", forKinds: ["text"] },
  { value: "is_not_empty", label: "is not empty", forKinds: ["text"] },
  { value: "greater_than", label: "is greater than", forKinds: ["number"] },
  { value: "less_than", label: "is less than", forKinds: ["number"] },
  { value: "greater_or_equal", label: "is at least (>=)", forKinds: ["number"] },
  { value: "less_or_equal", label: "is at most (<=)", forKinds: ["number"] },
];

// ── Steps ────────────────────────────────────────────────────────────────────

export type WorkflowStepType =
  | "delay"
  | "filter"
  | "branch"
  | "cancel_other_workflows"
  | "trigger_workflow"
  | "send_whatsapp"
  | "send_email"
  | "send_client_chat"
  | "send_client_push"
  | "notify_staff"
  | "move_lead_stage"
  | "assign_staff_owner"
  | "create_task"
  | "add_tag"
  | "remove_tag"
  | "create_or_update_lead"
  | "update_lead_field"
  | "update_custom_field"
  | "send_webhook";

export type StepCategory = "flow" | "messaging" | "crm" | "integrations";

export interface WorkflowStepRetryPolicy {
  maxAttempts: number;
  backoffSeconds: number;
}

export interface WorkflowStepBase {
  id: string;
  label?: string;
  disabled?: boolean;
  onError?: "stop" | "continue";
  retryPolicy?: WorkflowStepRetryPolicy | null;
}

export interface DelayStepConfig {
  mode: "after" | "before_event" | "until_time_of_day";
  value: number;
  unit: IntervalUnit;
  daysOfWeek?: number[];
  timeOfDay?: string;
  respectSendingHours?: boolean;
  skipIfPassed?: boolean;
}

export interface FilterStepConfig {
  match: "all" | "any";
  conditions: ConditionRule[];
}

export interface BranchStepConfig {
  match: "all" | "any";
  conditions: ConditionRule[];
  yesLabel?: string;
  noLabel?: string;
  yesSteps: WorkflowStep[];
  noSteps: WorkflowStep[];
}

export interface SendWhatsAppStepConfig {
  message: string;
  fallbackToEmail?: boolean;
  fallbackSubject?: string | null;
  requireMarketingConsent?: boolean;
  respectSendingHours?: boolean;
}

export interface SendEmailStepConfig {
  subject: string;
  body: string;
  requireMarketingConsent?: boolean;
  includeUnsubscribe?: boolean;
  respectSendingHours?: boolean;
}

export interface SendClientChatStepConfig {
  message: string;
}

export interface SendClientPushStepConfig {
  title: string;
  body: string;
  url?: string;
}

export interface NotifyStaffStepConfig {
  userId?: number | null;
  title: string;
  body: string;
  alsoSendWhatsApp?: boolean;
}

export interface MoveLeadStageStepConfig {
  stageRef: string;
}

export interface AssignStaffOwnerStepConfig {
  mode: "fixed" | "round_robin";
  userId?: number | null;
  userIds?: number[];
}

export interface CancelOtherWorkflowsStepConfig {
  scope: "all_other" | "selected";
  workflowIds?: number[];
}

export interface TriggerWorkflowStepConfig {
  targetWorkflowId: number | null;
}

export interface CreateTaskStepConfig {
  title: string;
  description?: string;
  priority: "high" | "medium" | "low";
  dueInDays?: number | null;
  assigneeUserId?: number | null;
  tags?: string[];
}

export interface TagStepConfig {
  tag: string;
}

export interface CreateOrUpdateLeadStepConfig {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  therapyInterest?: string;
  source?: string;
  campaign?: string;
  notes?: string;
}

export type UpdatableLeadField =
  | "therapy_interest"
  | "notes_append"
  | "do_not_contact"
  | "do_not_call"
  | "source"
  | "campaign"
  | "marketing_consent";

export interface UpdateLeadFieldStepConfig {
  field: UpdatableLeadField;
  value: string;
}

export interface UpdateCustomFieldStepConfig {
  fieldKey: string;
  value: string;
}

export interface SendWebhookStepConfig {
  url: string;
  method?: "POST" | "PUT";
  headers?: { key: string; value: string }[];
  payloadMode: "default" | "custom";
  customBodyJson?: string;
  signingSecret?: string | null;
}

export type WorkflowStep =
  | (WorkflowStepBase & { type: "delay"; config: DelayStepConfig })
  | (WorkflowStepBase & { type: "filter"; config: FilterStepConfig })
  | (WorkflowStepBase & { type: "branch"; config: BranchStepConfig })
  | (WorkflowStepBase & { type: "cancel_other_workflows"; config: CancelOtherWorkflowsStepConfig })
  | (WorkflowStepBase & { type: "trigger_workflow"; config: TriggerWorkflowStepConfig })
  | (WorkflowStepBase & { type: "send_whatsapp"; config: SendWhatsAppStepConfig })
  | (WorkflowStepBase & { type: "send_email"; config: SendEmailStepConfig })
  | (WorkflowStepBase & { type: "send_client_chat"; config: SendClientChatStepConfig })
  | (WorkflowStepBase & { type: "send_client_push"; config: SendClientPushStepConfig })
  | (WorkflowStepBase & { type: "notify_staff"; config: NotifyStaffStepConfig })
  | (WorkflowStepBase & { type: "move_lead_stage"; config: MoveLeadStageStepConfig })
  | (WorkflowStepBase & { type: "assign_staff_owner"; config: AssignStaffOwnerStepConfig })
  | (WorkflowStepBase & { type: "create_task"; config: CreateTaskStepConfig })
  | (WorkflowStepBase & { type: "add_tag"; config: TagStepConfig })
  | (WorkflowStepBase & { type: "remove_tag"; config: TagStepConfig })
  | (WorkflowStepBase & { type: "create_or_update_lead"; config: CreateOrUpdateLeadStepConfig })
  | (WorkflowStepBase & { type: "update_lead_field"; config: UpdateLeadFieldStepConfig })
  | (WorkflowStepBase & { type: "update_custom_field"; config: UpdateCustomFieldStepConfig })
  | (WorkflowStepBase & { type: "send_webhook"; config: SendWebhookStepConfig });

export interface StepCatalogItem {
  type: WorkflowStepType;
  category: StepCategory;
  label: string;
  description: string;
}

export const STEP_CATEGORY_LABELS: Record<StepCategory, string> = {
  flow: "Flow control",
  messaging: "Messaging",
  crm: "CRM & Tasks",
  integrations: "Integrations",
};

export const WORKFLOW_STEP_CATALOG: StepCatalogItem[] = [
  { type: "delay", category: "flow", label: "Wait / Delay", description: "Pause for minutes, hours, days, until a time of day, or before an event." },
  { type: "branch", category: "flow", label: "If / Else Branch", description: "Split into Yes and No paths based on contact or event fields." },
  { type: "filter", category: "flow", label: "Filter (Only continue if)", description: "Stop this run if conditions do not match." },
  { type: "cancel_other_workflows", category: "flow", label: "Stop other workflows", description: "Stop active or waiting runs of other workflows for this contact." },
  { type: "trigger_workflow", category: "flow", label: "Start another workflow", description: "Enrol this contact into another active workflow." },
  { type: "send_whatsapp", category: "messaging", label: "Send WhatsApp", description: "Send a personalised WhatsApp message (with optional email fallback)." },
  { type: "send_email", category: "messaging", label: "Send Email", description: "Send a branded email respecting suppressions and consent." },
  { type: "send_client_chat", category: "messaging", label: "Send client app chat", description: "Post an in-app coach message to the client's chat thread." },
  { type: "send_client_push", category: "messaging", label: "Send mobile push", description: "Send a Web Push notification to the member's phone." },
  { type: "notify_staff", category: "messaging", label: "Notify staff", description: "Send an in-app notification and optional staff WhatsApp alert." },
  { type: "move_lead_stage", category: "crm", label: "Move lead stage", description: "Move the lead card to another column on the leads board." },
  { type: "assign_staff_owner", category: "crm", label: "Assign staff owner", description: "Assign the lead to a fixed staff member or round-robin across a team." },
  { type: "create_task", category: "crm", label: "Create task", description: "Create a follow-up task in Adonis Tasks assigned to your team." },
  { type: "add_tag", category: "crm", label: "Add tag", description: "Tag the lead or client for filtering and downstream workflows." },
  { type: "remove_tag", category: "crm", label: "Remove tag", description: "Remove a tag from the lead or client." },
  { type: "create_or_update_lead", category: "crm", label: "Create or update lead", description: "Add or update a lead record (ideal after an incoming webhook)." },
  { type: "update_lead_field", category: "crm", label: "Update lead field", description: "Update interest, source, campaign, consent, DND/DNC, or append a note." },
  { type: "update_custom_field", category: "crm", label: "Update custom field", description: "Set a custom field value on the lead or client." },
  { type: "send_webhook", category: "integrations", label: "Send webhook (Zapier / Make)", description: "POST JSON data to Zapier, Make, Slack, or any external URL." },
];

export const STEP_CATALOG_MAP: Record<WorkflowStepType, StepCatalogItem> = Object.fromEntries(
  WORKFLOW_STEP_CATALOG.map((s) => [s.type, s]),
) as Record<WorkflowStepType, StepCatalogItem>;

export const ALLOWED_STEP_TYPES: ReadonlySet<string> = new Set(WORKFLOW_STEP_CATALOG.map((s) => s.type));

export interface WorkflowVariableDef {
  token: string;
  label: string;
  group: "contact" | "business" | "event";
}

export const WORKFLOW_VARIABLES: WorkflowVariableDef[] = [
  { token: "{{first_name}}", label: "First name", group: "contact" },
  { token: "{{last_name}}", label: "Last name", group: "contact" },
  { token: "{{full_name}}", label: "Full name", group: "contact" },
  { token: "{{email}}", label: "Email", group: "contact" },
  { token: "{{phone}}", label: "Phone", group: "contact" },
  { token: "{{therapy_interest}}", label: "Interest / therapy", group: "contact" },
  { token: "{{lead_source}}", label: "Lead source", group: "contact" },
  { token: "{{lead_campaign}}", label: "Lead campaign", group: "contact" },
  { token: "{{lead_stage}}", label: "Lead stage", group: "contact" },
  { token: "{{assigned_staff_name}}", label: "Assigned staff name", group: "contact" },
  { token: "{{assigned_staff_email}}", label: "Assigned staff email", group: "contact" },
  { token: "{{custom.<key>}}", label: "Custom field value", group: "contact" },
  { token: "{{business_name}}", label: "Business name", group: "business" },
  { token: "{{business_phone}}", label: "Business phone", group: "business" },
  { token: "{{business_email}}", label: "Business email", group: "business" },
  { token: "{{business_website}}", label: "Business website", group: "business" },
  { token: "{{business_location}}", label: "Business location", group: "business" },
  { token: "{{booking_link}}", label: "Booking / sign-up link", group: "business" },
  { token: "{{call_day}}", label: "Call day", group: "event" },
  { token: "{{call_time}}", label: "Call time", group: "event" },
  { token: "{{treatment}}", label: "Appointment treatment", group: "event" },
  { token: "{{appointment_day}}", label: "Appointment day", group: "event" },
  { token: "{{appointment_time}}", label: "Appointment time", group: "event" },
  { token: "{{deposit_line}}", label: "Deposit status line", group: "event" },
  { token: "{{offer_name}}", label: "Offer / voucher name", group: "event" },
  { token: "{{offer_link}}", label: "Offer / checkout link", group: "event" },
  { token: "{{amount}}", label: "Amount paid", group: "event" },
  { token: "{{reply_text}}", label: "Inbound reply text", group: "event" },
  { token: "{{reply_channel}}", label: "Inbound reply channel", group: "event" },
  { token: "{{tag_added}}", label: "Tag added", group: "event" },
  { token: "{{plan_kind}}", label: "Plan kind (workout / nutrition)", group: "event" },
  { token: "{{today}}", label: "Today's date", group: "event" },
];

export interface WorkflowFolder {
  id: number;
  name: string;
  color: string | null;
  position: number;
  workflowCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkflowDefinition {
  id: number;
  slug: string | null;
  legacyTriggerKey: string | null;
  folderId: number | null;
  name: string;
  description: string;
  status: WorkflowStatus;
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  steps: WorkflowStep[];
  settings: WorkflowSettings;
  webhookToken: string | null;
  templateId: string | null;
  lastWebhookPayload?: Record<string, unknown> | null;
  lastWebhookAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

// ── Step Factory & Utilities ─────────────────────────────────────────────────

export function makeStepId(prefix = "step"): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createBlankStep(type: WorkflowStepType): WorkflowStep {
  const id = makeStepId(type.slice(0, 4));
  switch (type) {
    case "delay":
      return { id, type, config: { mode: "after", value: 1, unit: "days", respectSendingHours: true } };
    case "filter":
      return {
        id,
        type,
        config: {
          match: "all",
          conditions: [{ id: makeStepId("cond"), field: "has_phone", operator: "is_true", value: "" }],
        },
      };
    case "branch":
      return {
        id,
        type,
        config: {
          match: "all",
          conditions: [{ id: makeStepId("cond"), field: "has_phone", operator: "is_true", value: "" }],
          yesLabel: "Yes",
          noLabel: "No",
          yesSteps: [],
          noSteps: [],
        },
      };
    case "cancel_other_workflows":
      return { id, type, config: { scope: "all_other", workflowIds: [] } };
    case "trigger_workflow":
      return { id, type, config: { targetWorkflowId: null } };
    case "send_whatsapp":
      return {
        id,
        type,
        config: {
          message: "Hi {{first_name | there}}, thanks for getting in touch with {{business_name}}. How can we help?",
          fallbackToEmail: false,
          fallbackSubject: "Message from {{business_name}}",
          requireMarketingConsent: false,
          respectSendingHours: true,
        },
      };
    case "send_email":
      return {
        id,
        type,
        config: {
          subject: "Hi {{first_name | there}}, quick note from {{business_name}}",
          body: "Hi {{first_name | there}},\n\nThanks for reaching out to {{business_name}}. Reply anytime if you have questions.\n\nBest,\n{{business_name}}",
          requireMarketingConsent: false,
          includeUnsubscribe: false,
          respectSendingHours: false,
        },
      };
    case "send_client_chat":
      return {
        id,
        type,
        config: {
          message: "Hi {{first_name | there}}, thanks for the update! I'll review it shortly.",
        },
      };
    case "send_client_push":
      return {
        id,
        type,
        config: {
          title: "{{business_name}}",
          body: "Hi {{first_name | there}}, you have a new update in your app.",
          url: "/app",
        },
      };
    case "notify_staff":
      return {
        id,
        type,
        config: {
          userId: null,
          title: "Workflow alert: {{full_name}}",
          body: "{{full_name}} triggered an automation ({{lead_source}}).",
          alsoSendWhatsApp: false,
        },
      };
    case "move_lead_stage":
      return { id, type, config: { stageRef: "key:nurture" } };
    case "assign_staff_owner":
      return { id, type, config: { mode: "fixed", userId: null, userIds: [] } };
    case "create_task":
      return {
        id,
        type,
        config: {
          title: "Follow up with {{full_name}}",
          description: "Lead source: {{lead_source}}\nInterest: {{therapy_interest}}",
          priority: "high",
          dueInDays: 1,
          assigneeUserId: null,
          tags: ["follow-up"],
        },
      };
    case "add_tag":
      return { id, type, config: { tag: "vip" } };
    case "remove_tag":
      return { id, type, config: { tag: "vip" } };
    case "create_or_update_lead":
      return {
        id,
        type,
        config: {
          firstName: "{{webhook.first_name}}",
          lastName: "{{webhook.last_name}}",
          email: "{{webhook.email}}",
          phone: "{{webhook.phone}}",
          therapyInterest: "{{webhook.interest}}",
          source: "webhook",
          campaign: "{{webhook.campaign}}",
          notes: "",
        },
      };
    case "update_lead_field":
      return { id, type, config: { field: "notes_append", value: "Updated by automation." } };
    case "update_custom_field":
      return { id, type, config: { fieldKey: "", value: "" } };
    case "send_webhook":
      return {
        id,
        type,
        config: {
          url: "https://hooks.zapier.com/hooks/catch/",
          method: "POST",
          headers: [],
          payloadMode: "default",
          customBodyJson: "",
        },
      };
  }
}

export function countSteps(steps: WorkflowStep[]): number {
  let n = 0;
  for (const s of steps) {
    n += 1;
    if (s.type === "branch") {
      n += countSteps(s.config.yesSteps) + countSteps(s.config.noSteps);
    }
  }
  return n;
}

export function findStepById(steps: WorkflowStep[], stepId: string): WorkflowStep | null {
  for (const s of steps) {
    if (s.id === stepId) return s;
    if (s.type === "branch") {
      const inYes = findStepById(s.config.yesSteps, stepId);
      if (inYes) return inYes;
      const inNo = findStepById(s.config.noSteps, stepId);
      if (inNo) return inNo;
    }
  }
  return null;
}

/**
 * Given a stepId anywhere in the tree, returns the next step to execute AFTER
 * that step completes (without re-entering the opposite track of a branch).
 */
export function findNextStepAfter(steps: WorkflowStep[], stepId: string): WorkflowStep | null {
  function walk(list: WorkflowStep[], continuation: WorkflowStep | null): { found: boolean; next: WorkflowStep | null } {
    for (let i = 0; i < list.length; i++) {
      const step = list[i];
      const siblingAfter = i + 1 < list.length ? list[i + 1] : continuation;
      if (step.id === stepId) {
        return { found: true, next: siblingAfter };
      }
      if (step.type === "branch") {
        const y = walk(step.config.yesSteps, siblingAfter);
        if (y.found) return y;
        const n = walk(step.config.noSteps, siblingAfter);
        if (n.found) return n;
      }
    }
    return { found: false, next: null };
  }
  return walk(steps, null).next;
}

export function updateStepInTree(
  steps: WorkflowStep[],
  stepId: string,
  updater: (step: WorkflowStep) => WorkflowStep,
): WorkflowStep[] {
  return steps.map((s) => {
    if (s.id === stepId) return updater(s);
    if (s.type === "branch") {
      return {
        ...s,
        config: {
          ...s.config,
          yesSteps: updateStepInTree(s.config.yesSteps, stepId, updater),
          noSteps: updateStepInTree(s.config.noSteps, stepId, updater),
        },
      };
    }
    return s;
  });
}

export function deleteStepInTree(steps: WorkflowStep[], stepId: string): WorkflowStep[] {
  const out: WorkflowStep[] = [];
  for (const s of steps) {
    if (s.id === stepId) continue;
    if (s.type === "branch") {
      out.push({
        ...s,
        config: {
          ...s.config,
          yesSteps: deleteStepInTree(s.config.yesSteps, stepId),
          noSteps: deleteStepInTree(s.config.noSteps, stepId),
        },
      });
    } else {
      out.push(s);
    }
  }
  return out;
}

export function insertStepInTree(
  steps: WorkflowStep[],
  target: { parentBranchId: string | null; track: "root" | "yes" | "no"; index: number },
  newStep: WorkflowStep,
): WorkflowStep[] {
  if (target.parentBranchId == null && target.track === "root") {
    const next = [...steps];
    const idx = Math.max(0, Math.min(target.index, next.length));
    next.splice(idx, 0, newStep);
    return next;
  }
  return steps.map((s) => {
    if (s.type !== "branch") return s;
    if (s.id === target.parentBranchId) {
      if (target.track === "yes") {
        const arr = [...s.config.yesSteps];
        arr.splice(Math.max(0, Math.min(target.index, arr.length)), 0, newStep);
        return { ...s, config: { ...s.config, yesSteps: arr } };
      }
      if (target.track === "no") {
        const arr = [...s.config.noSteps];
        arr.splice(Math.max(0, Math.min(target.index, arr.length)), 0, newStep);
        return { ...s, config: { ...s.config, noSteps: arr } };
      }
    }
    return {
      ...s,
      config: {
        ...s.config,
        yesSteps: insertStepInTree(s.config.yesSteps, target, newStep),
        noSteps: insertStepInTree(s.config.noSteps, target, newStep),
      },
    };
  });
}

export function cloneStepWithFreshIds(step: WorkflowStep): WorkflowStep {
  const id = makeStepId(step.type.slice(0, 4));
  const retryPolicy = step.retryPolicy ? { ...step.retryPolicy } : step.retryPolicy;
  if (step.type === "branch") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        conditions: step.config.conditions.map((c) => ({ ...c, id: makeStepId("cond") })),
        yesSteps: step.config.yesSteps.map(cloneStepWithFreshIds),
        noSteps: step.config.noSteps.map(cloneStepWithFreshIds),
      },
    };
  }
  if (step.type === "filter") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        conditions: step.config.conditions.map((c) => ({ ...c, id: makeStepId("cond") })),
      },
    };
  }
  if (step.type === "send_webhook") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        headers: (step.config.headers ?? []).map((h) => ({ ...h })),
      },
    };
  }
  if (step.type === "create_task") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        tags: step.config.tags ? [...step.config.tags] : undefined,
      },
    };
  }
  if (step.type === "assign_staff_owner") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        userIds: step.config.userIds ? [...step.config.userIds] : undefined,
      },
    };
  }
  if (step.type === "cancel_other_workflows") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        workflowIds: step.config.workflowIds ? [...step.config.workflowIds] : undefined,
      },
    };
  }
  if (step.type === "delay") {
    return {
      ...step,
      id,
      retryPolicy,
      config: {
        ...step.config,
        daysOfWeek: step.config.daysOfWeek ? [...step.config.daysOfWeek] : undefined,
      },
    };
  }
  return { ...step, id, retryPolicy, config: { ...step.config } } as WorkflowStep;
}

export function moveStepInList(
  steps: WorkflowStep[],
  stepId: string,
  direction: "up" | "down",
): WorkflowStep[] {
  const idx = steps.findIndex((s) => s.id === stepId);
  if (idx !== -1) {
    const swap = direction === "up" ? idx - 1 : idx + 1;
    if (swap < 0 || swap >= steps.length) return steps;
    const copy = [...steps];
    const [item] = copy.splice(idx, 1);
    copy.splice(swap, 0, item);
    return copy;
  }
  return steps.map((s) => {
    if (s.type !== "branch") return s;
    return {
      ...s,
      config: {
        ...s.config,
        yesSteps: moveStepInList(s.config.yesSteps, stepId, direction),
        noSteps: moveStepInList(s.config.noSteps, stepId, direction),
      },
    };
  });
}

// ── Template Interpolation & Condition Evaluation ────────────────────────────

export interface WorkflowEvalContext {
  contactType?: "lead" | "client" | "external";
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  therapyInterest?: string | null;
  leadSource?: string | null;
  leadCampaign?: string | null;
  leadStage?: string | null;
  leadStageKey?: string | null;
  leadScore?: number | null;
  marketingConsent?: boolean;
  assignedStaffId?: number | null;
  assignedStaffName?: string | null;
  assignedStaffEmail?: string | null;
  tags?: string[];
  custom?: Record<string, string> | null;
  businessName?: string | null;
  businessPhone?: string | null;
  businessEmail?: string | null;
  businessWebsite?: string | null;
  businessLocation?: string | null;
  bookingLink?: string | null;
  callDay?: string | null;
  callTime?: string | null;
  treatment?: string | null;
  appointmentDay?: string | null;
  appointmentTime?: string | null;
  depositLine?: string | null;
  offerName?: string | null;
  offerLink?: string | null;
  amount?: string | null;
  replyText?: string | null;
  replyChannel?: string | null;
  tagAdded?: string | null;
  planKind?: string | null;
  formSlug?: string | null;
  className?: string | null;
  membershipName?: string | null;
  today?: string | null;
  dayOfWeek?: string | null;
  timeOfDay?: string | null;
  triggerEvent?: string | null;
  workflowName?: string | null;
  runId?: number | null;
  webhook?: Record<string, unknown> | null;
}

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

export function lookupDotPath(obj: unknown, pathStr: string): unknown {
  if (!obj || typeof obj !== "object" || !pathStr) return undefined;
  const parts = pathStr.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const p of parts) {
    if (FORBIDDEN_PATH_SEGMENTS.has(p)) return undefined;
    if (cur == null || typeof cur !== "object") return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function lookupCustomField(custom: Record<string, string> | null | undefined, rawKey: string): string {
  if (!custom || !rawKey) return "";
  if (Object.prototype.hasOwnProperty.call(custom, rawKey)) {
    return (custom[rawKey] ?? "").trim();
  }
  const lower = rawKey.toLowerCase();
  const normalized = lower.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  for (const [k, v] of Object.entries(custom)) {
    const kl = k.toLowerCase();
    if (kl === lower || kl === normalized) return (v ?? "").trim();
  }
  return "";
}

/**
 * Replaces both modern `{{variable}}` (including `{{var | fallback}}`, `{{webhook.foo.bar}}`,
 * and `{{custom.field_key}}`) and legacy `[FIRST_NAME]` tokens so migrated templates keep
 * working seamlessly without leaking raw tokens when optional values are absent.
 */
export function renderWorkflowTemplate(template: string, ctx: WorkflowEvalContext): string {
  if (!template) return "";
  const fullName =
    (ctx.fullName ?? "").trim() ||
    [ctx.firstName ?? "", ctx.lastName ?? ""].map((s) => s.trim()).filter(Boolean).join(" ");
  const flat: Record<string, string> = {
    first_name: (ctx.firstName ?? "").trim(),
    last_name: (ctx.lastName ?? "").trim(),
    full_name: fullName,
    email: (ctx.email ?? "").trim(),
    phone: (ctx.phone ?? "").trim(),
    therapy_interest: (ctx.therapyInterest ?? "").trim(),
    lead_source: (ctx.leadSource ?? "").trim(),
    lead_campaign: (ctx.leadCampaign ?? "").trim(),
    lead_stage: (ctx.leadStage ?? "").trim(),
    assigned_staff_name: (ctx.assignedStaffName ?? "").trim(),
    assigned_staff_email: (ctx.assignedStaffEmail ?? "").trim(),
    business_name: (ctx.businessName ?? "").trim(),
    business_phone: (ctx.businessPhone ?? "").trim(),
    business_email: (ctx.businessEmail ?? "").trim(),
    business_website: (ctx.businessWebsite ?? "").trim(),
    business_location: (ctx.businessLocation ?? "").trim(),
    booking_link: (ctx.bookingLink ?? "").trim(),
    call_day: (ctx.callDay ?? "").trim(),
    call_time: (ctx.callTime ?? "").trim(),
    treatment: (ctx.treatment ?? "").trim(),
    appointment_day: (ctx.appointmentDay ?? "").trim(),
    appointment_time: (ctx.appointmentTime ?? "").trim(),
    // Preserve leading space in deposit_line (e.g. " A €20 deposit has been paid.")
    deposit_line: ctx.depositLine != null ? ctx.depositLine : "",
    offer_name: (ctx.offerName ?? "").trim(),
    offer_link: (ctx.offerLink ?? "").trim(),
    amount: (ctx.amount ?? "").trim(),
    reply_text: (ctx.replyText ?? "").trim(),
    reply_channel: (ctx.replyChannel ?? "").trim(),
    tag_added: (ctx.tagAdded ?? "").trim(),
    plan_kind: (ctx.planKind ?? "").trim(),
    form_slug: (ctx.formSlug ?? "").trim(),
    class_name: (ctx.className ?? "").trim(),
    membership_name: (ctx.membershipName ?? "").trim(),
    today: (ctx.today ?? "").trim(),
    trigger_event: (ctx.triggerEvent ?? "").trim(),
    workflow_name: (ctx.workflowName ?? "").trim(),
    run_id: ctx.runId != null ? String(ctx.runId) : "",
  };

  const resolveKey = (rawKey: string): string | undefined => {
    const key = rawKey.trim();
    const lower = key.toLowerCase();
    if (lower.startsWith("webhook.")) {
      if (!ctx.webhook) return "";
      const val = lookupDotPath(ctx.webhook, key.slice("webhook.".length));
      if (val == null) return "";
      return typeof val === "object" ? JSON.stringify(val) : String(val);
    }
    if (lower.startsWith("custom.")) {
      return lookupCustomField(ctx.custom, key.slice("custom.".length));
    }
    if (Object.prototype.hasOwnProperty.call(flat, lower)) {
      return flat[lower];
    }
    return undefined;
  };

  const afterBraces = template.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([^}]*?))?\s*\}\}/g,
    (whole, key: string, fallback?: string) => {
      const val = resolveKey(key);
      if (val !== undefined && val !== "") return val;
      if (fallback !== undefined) return fallback.trim();
      return val !== undefined ? val : whole;
    },
  );

  return afterBraces.replace(/\[([a-zA-Z_]+)\]/g, (whole, key: string) => {
    const val = resolveKey(key);
    return val !== undefined ? val : whole;
  });
}

function toFiniteNumber(v: unknown): number | null {
  if (v == null || typeof v === "boolean") return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const DAY_ALIASES: Record<string, string> = {
  "0": "sunday",
  sun: "sunday",
  sunday: "sunday",
  "1": "monday",
  mon: "monday",
  monday: "monday",
  "2": "tuesday",
  tue: "tuesday",
  tues: "tuesday",
  tuesday: "tuesday",
  "3": "wednesday",
  wed: "wednesday",
  wednesday: "wednesday",
  "4": "thursday",
  thu: "thursday",
  thur: "thursday",
  thurs: "thursday",
  thursday: "thursday",
  "5": "friday",
  fri: "friday",
  friday: "friday",
  "6": "saturday",
  sat: "saturday",
  saturday: "saturday",
};

function normalizeDayToken(v: string): string {
  const clean = v.trim().toLowerCase();
  return DAY_ALIASES[clean] ?? clean;
}

function readConditionValue(rule: ConditionRule, ctx: WorkflowEvalContext): unknown {
  switch (rule.field) {
    case "has_phone":
      return Boolean((ctx.phone ?? "").trim());
    case "has_email":
      return Boolean((ctx.email ?? "").trim());
    case "marketing_consent":
      return Boolean(ctx.marketingConsent);
    case "therapy_interest":
      return (ctx.therapyInterest ?? "").trim();
    case "lead_source":
      return (ctx.leadSource ?? "").trim();
    case "lead_campaign":
      return (ctx.leadCampaign ?? "").trim();
    case "lead_stage":
      return (ctx.leadStage ?? ctx.leadStageKey ?? "").trim();
    case "has_tag":
      return (ctx.tags ?? []).map((t) => t.toLowerCase());
    case "lead_score":
      return ctx.leadScore ?? null;
    case "offer_name":
      return (ctx.offerName ?? "").trim();
    case "custom_field":
      return lookupCustomField(ctx.custom, (rule.fieldPath ?? "").trim());
    case "contact_type":
      return ctx.contactType ?? "";
    case "assigned_staff_id":
      return ctx.assignedStaffId != null ? String(ctx.assignedStaffId) : "";
    case "reply_text":
      return (ctx.replyText ?? "").trim();
    case "reply_channel":
      return (ctx.replyChannel ?? "").trim();
    case "day_of_week":
      return normalizeDayToken(ctx.dayOfWeek ?? "");
    case "time_of_day":
      return (ctx.timeOfDay ?? "").trim();
    case "webhook_field":
      return lookupDotPath(ctx.webhook ?? {}, (rule.fieldPath ?? "").trim());
  }
}

function splitCsvLower(raw: string): string[] {
  return raw
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
}

export function evaluateConditionRule(rule: ConditionRule, ctx: WorkflowEvalContext): boolean {
  const actual = readConditionValue(rule, ctx);
  const target = (rule.value ?? "").trim();
  const targetLower = rule.field === "day_of_week" ? normalizeDayToken(target) : target.toLowerCase();

  if (rule.field === "has_tag") {
    const tags = Array.isArray(actual) ? (actual as string[]) : [];
    switch (rule.operator) {
      case "is_empty":
      case "is_false":
        return tags.length === 0;
      case "is_not_empty":
      case "is_true":
        return tags.length > 0;
      case "equals":
        return targetLower !== "" && tags.some((t) => t === targetLower);
      case "not_equals":
        return targetLower === "" ? tags.length > 0 : !tags.some((t) => t === targetLower);
      case "contains":
        return targetLower === "" ? tags.length > 0 : tags.some((t) => t.includes(targetLower));
      case "not_contains":
        return targetLower === "" ? tags.length === 0 : !tags.some((t) => t.includes(targetLower));
      case "contains_any": {
        const keywords = splitCsvLower(target);
        if (keywords.length === 0) return tags.length > 0;
        return keywords.some((k) => tags.some((t) => t === k || t.includes(k)));
      }
      case "in_list": {
        const keywords = splitCsvLower(target);
        if (keywords.length === 0) return false;
        return keywords.some((k) => tags.some((t) => t === k));
      }
      case "not_in_list": {
        const keywords = splitCsvLower(target);
        if (keywords.length === 0) return true;
        return !keywords.some((k) => tags.some((t) => t === k));
      }
      case "starts_with":
        return targetLower === "" ? tags.length > 0 : tags.some((t) => t.startsWith(targetLower));
      case "ends_with":
        return targetLower === "" ? tags.length > 0 : tags.some((t) => t.endsWith(targetLower));
      default:
        return targetLower ? tags.some((t) => t === targetLower) : tags.length > 0;
    }
  }

  const actualStr = String(actual ?? "").trim().toLowerCase();

  switch (rule.operator) {
    case "is_true":
      return Boolean(actual) && actualStr !== "false" && actualStr !== "0";
    case "is_false":
      return !actual || actualStr === "false" || actualStr === "0";
    case "is_empty":
      return actual == null || String(actual).trim() === "";
    case "is_not_empty":
      return actual != null && String(actual).trim() !== "";
    case "equals":
      return actualStr === targetLower;
    case "not_equals":
      return actualStr !== targetLower;
    case "contains":
      return targetLower === "" ? true : actualStr.includes(targetLower);
    case "not_contains":
      return targetLower === "" ? false : !actualStr.includes(targetLower);
    case "contains_any": {
      const keywords = splitCsvLower(target).map((k) => (rule.field === "day_of_week" ? normalizeDayToken(k) : k));
      if (keywords.length === 0) return true;
      return keywords.some((k) => actualStr.includes(k));
    }
    case "starts_with":
      return targetLower === "" ? true : actualStr.startsWith(targetLower);
    case "ends_with":
      return targetLower === "" ? true : actualStr.endsWith(targetLower);
    case "in_list": {
      const items = splitCsvLower(target).map((k) => (rule.field === "day_of_week" ? normalizeDayToken(k) : k));
      if (items.length === 0) return false;
      return items.includes(actualStr);
    }
    case "not_in_list": {
      const items = splitCsvLower(target).map((k) => (rule.field === "day_of_week" ? normalizeDayToken(k) : k));
      if (items.length === 0) return true;
      return !items.includes(actualStr);
    }
    case "greater_than": {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(target);
      return a !== null && b !== null && a > b;
    }
    case "less_than": {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(target);
      return a !== null && b !== null && a < b;
    }
    case "greater_or_equal": {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(target);
      return a !== null && b !== null && a >= b;
    }
    case "less_or_equal": {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(target);
      return a !== null && b !== null && a <= b;
    }
  }
}

export function evaluateConditions(
  match: "all" | "any",
  rules: ConditionRule[],
  ctx: WorkflowEvalContext,
): boolean {
  if (!rules || rules.length === 0) return true;
  if (match === "any") return rules.some((r) => evaluateConditionRule(r, ctx));
  return rules.every((r) => evaluateConditionRule(r, ctx));
}

export function delayMsFromConfig(value: number, unit: IntervalUnit): number {
  const n = Math.max(0, Number(value) || 0);
  if (unit === "days") return n * 86_400_000;
  if (unit === "hours") return n * 3_600_000;
  return n * 60_000;
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatDelaySummary(config: DelayStepConfig): string {
  if (config.mode === "until_time_of_day") {
    const time = (config.timeOfDay || "09:00").trim();
    const days = config.daysOfWeek?.length
      ? ` (${config.daysOfWeek.map((d) => SHORT_DAYS[d] ?? "").filter(Boolean).join(", ")})`
      : "";
    return `Wait until ${time}${days}`;
  }
  const n = Math.max(0, Number(config.value) || 0);
  const unit = n === 1 ? config.unit.replace(/s$/, "") : config.unit;
  if (config.mode === "before_event") {
    return `${n} ${unit} before event`;
  }
  return n === 0 ? "Immediately" : `Wait ${n} ${unit}`;
}

export function summarizeStep(step: WorkflowStep): string {
  switch (step.type) {
    case "delay":
      return formatDelaySummary(step.config);
    case "filter": {
      const c = step.config.conditions[0];
      if (!c) return "Continue if conditions match";
      const fieldLabel = CONDITION_FIELDS.find((f) => f.value === c.field)?.label ?? c.field;
      return `Only if ${fieldLabel.toLowerCase()} ${c.operator.replace(/_/g, " ")}${c.value ? ` "${c.value}"` : ""}`;
    }
    case "branch": {
      const c = step.config.conditions[0];
      if (!c) return "Split Yes / No";
      const fieldLabel = CONDITION_FIELDS.find((f) => f.value === c.field)?.label ?? c.field;
      return `If ${fieldLabel.toLowerCase()} ${c.operator.replace(/_/g, " ")}${c.value ? ` "${c.value}"` : ""}`;
    }
    case "cancel_other_workflows":
      return step.config.scope === "selected"
        ? `Stop ${step.config.workflowIds?.length ?? 0} selected workflow(s)`
        : "Stop all other active workflows";
    case "trigger_workflow":
      return step.config.targetWorkflowId ? `Start workflow #${step.config.targetWorkflowId}` : "Choose workflow to start";
    case "send_whatsapp":
      return step.config.message.trim().slice(0, 72) || "Empty WhatsApp message";
    case "send_email":
      return step.config.subject.trim().slice(0, 72) || "Untitled email";
    case "send_client_chat":
      return step.config.message.trim().slice(0, 72) || "Empty client chat message";
    case "send_client_push":
      return step.config.title.trim().slice(0, 72) || "Untitled push notification";
    case "notify_staff":
      return step.config.title.trim().slice(0, 72) || "Notify team";
    case "move_lead_stage":
      return step.config.stageRef ? `Move stage (${step.config.stageRef.replace(/^(key:|role:|stage:|id:)/, "")})` : "Choose stage";
    case "assign_staff_owner":
      return step.config.mode === "round_robin"
        ? `Round-robin across ${step.config.userIds?.length ?? 0} staff`
        : step.config.userId
          ? `Assign to staff #${step.config.userId}`
          : "Choose staff member";
    case "create_task":
      return step.config.title.trim().slice(0, 72) || "Create follow-up task";
    case "add_tag":
      return step.config.tag ? `Add tag "${step.config.tag}"` : "Choose tag";
    case "remove_tag":
      return step.config.tag ? `Remove tag "${step.config.tag}"` : "Choose tag";
    case "create_or_update_lead":
      return "Create or update lead in pipeline";
    case "update_lead_field":
      return `Update ${step.config.field.replace(/_/g, " ")}`;
    case "update_custom_field":
      return step.config.fieldKey ? `Set custom.${step.config.fieldKey}` : "Choose custom field";
    case "send_webhook":
      return step.config.url.trim() || "Configure webhook URL";
  }
}

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function validateWorkflowSteps(steps: WorkflowStep[]): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();

  const walk = (list: WorkflowStep[], depth: number) => {
    if (depth > 6) {
      errors.push("Branch nesting is too deep (maximum 6 levels).");
      return;
    }
    for (const s of list) {
      if (!s || !s.id || !s.type) {
        errors.push("A step is missing an id or type.");
        continue;
      }
      if (!ALLOWED_STEP_TYPES.has(s.type)) {
        errors.push(`Unknown step type "${String((s as { type: unknown }).type)}".`);
        continue;
      }
      if (seenIds.has(s.id)) {
        errors.push(`Duplicate step id "${s.id}".`);
      } else {
        seenIds.add(s.id);
      }

      if (s.retryPolicy) {
        if (!Number.isInteger(s.retryPolicy.maxAttempts) || s.retryPolicy.maxAttempts < 1 || s.retryPolicy.maxAttempts > 5) {
          errors.push(`Step "${s.label || s.id}" retry maxAttempts must be between 1 and 5.`);
        }
        if (!Number.isFinite(s.retryPolicy.backoffSeconds) || s.retryPolicy.backoffSeconds < 0) {
          errors.push(`Step "${s.label || s.id}" retry backoffSeconds must be 0 or greater.`);
        }
      }

      // Muted steps skip content validation so operators can disable unfinished steps safely.
      if (!s.disabled) {
        switch (s.type) {
          case "delay": {
            if (s.config.mode === "until_time_of_day") {
              if (!s.config.timeOfDay || !HHMM_RE.test(s.config.timeOfDay.trim())) {
                errors.push("A Wait until time-of-day step needs a valid HH:mm time.");
              }
            } else {
              const v = Number(s.config.value);
              if (!Number.isFinite(v) || v < 0) {
                errors.push("A Wait / Delay step needs a non-negative duration.");
              }
              if (!["minutes", "hours", "days"].includes(s.config.unit)) {
                errors.push("A Wait / Delay step has an invalid unit.");
              }
            }
            break;
          }
          case "send_whatsapp":
            if (!s.config.message?.trim()) {
              errors.push("A Send WhatsApp step has an empty message.");
            }
            break;
          case "send_email":
            if (!s.config.subject?.trim() || !s.config.body?.trim()) {
              errors.push("A Send Email step needs both a subject and body.");
            }
            break;
          case "send_client_chat":
            if (!s.config.message?.trim()) {
              errors.push("A Send Client Chat step has an empty message.");
            }
            break;
          case "send_client_push":
            if (!s.config.title?.trim() || !s.config.body?.trim()) {
              errors.push("A Send Mobile Push step needs both a title and body.");
            }
            break;
          case "notify_staff":
            if (!s.config.title?.trim()) {
              errors.push("A Notify Staff step needs a title.");
            }
            break;
          case "move_lead_stage":
            if (!s.config.stageRef?.trim()) {
              errors.push("A Move Lead Stage step needs a destination stage.");
            }
            break;
          case "assign_staff_owner":
            if (s.config.mode === "fixed" && !(Number.isInteger(s.config.userId) && (s.config.userId ?? 0) > 0)) {
              errors.push("An Assign Staff Owner step needs a staff member selected.");
            }
            if (
              s.config.mode === "round_robin" &&
              (!Array.isArray(s.config.userIds) || s.config.userIds.filter((id) => Number.isInteger(id) && id > 0).length === 0)
            ) {
              errors.push("A Round-robin Assign Staff step needs at least one staff member.");
            }
            break;
          case "cancel_other_workflows":
            if (
              s.config.scope === "selected" &&
              (!Array.isArray(s.config.workflowIds) || s.config.workflowIds.length === 0)
            ) {
              errors.push("A Stop Other Workflows step set to selected needs at least one workflow.");
            }
            break;
          case "trigger_workflow":
            if (!(Number.isInteger(s.config.targetWorkflowId) && (s.config.targetWorkflowId ?? 0) > 0)) {
              errors.push("A Start Another Workflow step needs a target workflow selected.");
            }
            break;
          case "create_task":
            if (!s.config.title?.trim()) {
              errors.push("A Create Task step needs a title.");
            }
            break;
          case "add_tag":
          case "remove_tag":
            if (!s.config.tag?.trim()) {
              errors.push(`A ${s.type === "add_tag" ? "Add" : "Remove"} Tag step needs a tag name.`);
            }
            break;
          case "update_custom_field":
            if (!s.config.fieldKey?.trim()) {
              errors.push("An Update Custom Field step needs a field selected.");
            }
            break;
          case "send_webhook": {
            const url = (s.config.url ?? "").trim();
            if (!url) {
              errors.push("A Send Webhook step needs a destination URL.");
            } else if (!url.includes("{{") && !/^https?:\/\//i.test(url)) {
              errors.push("A Send Webhook step URL must start with https:// or http://.");
            }
            if (s.config.payloadMode === "custom" && s.config.customBodyJson?.trim() && !s.config.customBodyJson.includes("{{")) {
              try {
                JSON.parse(s.config.customBodyJson);
              } catch {
                errors.push("A Send Webhook step has invalid custom JSON.");
              }
            }
            break;
          }
        }
      }

      if (s.type === "branch") {
        walk(s.config.yesSteps ?? [], depth + 1);
        walk(s.config.noSteps ?? [], depth + 1);
      }
    }
  };

  walk(steps, 0);
  return errors;
}

/**
 * Redacts webhook secrets/tokens and outbound webhook headers/signing secrets
 * when returning workflow definitions to non-admin staff.
 */
export function redactWorkflowSecrets<T extends WorkflowDefinition>(wf: T): T {
  const maskSteps = (list: WorkflowStep[]): WorkflowStep[] =>
    list.map((s) => {
      if (s.type === "branch") {
        return {
          ...s,
          config: {
            ...s.config,
            yesSteps: maskSteps(s.config.yesSteps),
            noSteps: maskSteps(s.config.noSteps),
          },
        };
      }
      if (s.type === "send_webhook") {
        return {
          ...s,
          config: {
            ...s.config,
            headers: (s.config.headers ?? []).map((h) => ({ key: h.key, value: h.value ? "••••••••" : "" })),
            signingSecret: s.config.signingSecret ? "••••••••" : null,
          },
        };
      }
      return s;
    });

  return {
    ...wf,
    webhookToken: wf.webhookToken ? "••••••••" : null,
    triggerConfig: {
      ...wf.triggerConfig,
      secretHeader: wf.triggerConfig.secretHeader ? "••••••••" : null,
    },
    steps: maskSteps(wf.steps),
  };
}

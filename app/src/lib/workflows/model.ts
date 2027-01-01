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
  | "appointment.booked"
  | "appointment.cancelled"
  | "appointment.completed"
  | "appointment.no_show"
  | "offer.purchased"
  | "checkout.abandoned"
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
  appointments: "Appointments",
  sales: "Sales & Offers",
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
    description: "Fires when a lead sends an inbound WhatsApp, email, or DM message.",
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
    type: "appointment.booked",
    group: "appointments",
    label: "Appointment booked",
    shortLabel: "Appointment booked",
    description: "Fires when a 1-to-1 appointment is booked or rescheduled. Supports reminders before the appointment.",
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
  secretHeader?: string | null;
}

export interface WorkflowSettings {
  stopOnReply: boolean;
  stopOnBooked: boolean;
  stopOnPurchased: boolean;
  stopOnLost: boolean;
  stopOnNoShow: boolean;
  reentryPolicy: "allow" | "restart" | "once";
  respectSendingHours: boolean;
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
    respectSendingHours: true,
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
  | "webhook_field";

export type ConditionOperator =
  | "is_true"
  | "is_false"
  | "equals"
  | "not_equals"
  | "contains"
  | "not_contains"
  | "contains_any"
  | "is_empty"
  | "is_not_empty"
  | "greater_than"
  | "less_than";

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
  { value: "webhook_field", label: "Webhook payload field", kind: "text" },
];

export const CONDITION_OPERATORS: { value: ConditionOperator; label: string; forKinds: ("boolean" | "text" | "number")[] }[] = [
  { value: "is_true", label: "is true", forKinds: ["boolean"] },
  { value: "is_false", label: "is false", forKinds: ["boolean"] },
  { value: "contains", label: "contains", forKinds: ["text"] },
  { value: "not_contains", label: "does not contain", forKinds: ["text"] },
  { value: "contains_any", label: "matches any keyword (comma-separated)", forKinds: ["text"] },
  { value: "equals", label: "equals", forKinds: ["text", "number"] },
  { value: "not_equals", label: "does not equal", forKinds: ["text", "number"] },
  { value: "is_empty", label: "is empty", forKinds: ["text"] },
  { value: "is_not_empty", label: "is not empty", forKinds: ["text"] },
  { value: "greater_than", label: "is greater than", forKinds: ["number"] },
  { value: "less_than", label: "is less than", forKinds: ["number"] },
];

// ── Steps ────────────────────────────────────────────────────────────────────

export type WorkflowStepType =
  | "delay"
  | "filter"
  | "branch"
  | "send_whatsapp"
  | "send_email"
  | "notify_staff"
  | "move_lead_stage"
  | "create_task"
  | "add_tag"
  | "remove_tag"
  | "create_or_update_lead"
  | "update_lead_field"
  | "send_webhook";

export type StepCategory = "flow" | "messaging" | "crm" | "integrations";

export interface DelayStepConfig {
  mode: "after" | "before_event";
  value: number;
  unit: IntervalUnit;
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
  respectSendingHours?: boolean;
}

export interface SendEmailStepConfig {
  subject: string;
  body: string;
  requireMarketingConsent?: boolean;
  includeUnsubscribe?: boolean;
  respectSendingHours?: boolean;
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

export interface UpdateLeadFieldStepConfig {
  field: "therapy_interest" | "notes_append" | "do_not_contact";
  value: string;
}

export interface SendWebhookStepConfig {
  url: string;
  method?: "POST" | "PUT";
  headers?: { key: string; value: string }[];
  payloadMode: "default" | "custom";
  customBodyJson?: string;
}

export type WorkflowStep =
  | { id: string; type: "delay"; label?: string; config: DelayStepConfig }
  | { id: string; type: "filter"; label?: string; config: FilterStepConfig }
  | { id: string; type: "branch"; label?: string; config: BranchStepConfig }
  | { id: string; type: "send_whatsapp"; label?: string; config: SendWhatsAppStepConfig }
  | { id: string; type: "send_email"; label?: string; config: SendEmailStepConfig }
  | { id: string; type: "notify_staff"; label?: string; config: NotifyStaffStepConfig }
  | { id: string; type: "move_lead_stage"; label?: string; config: MoveLeadStageStepConfig }
  | { id: string; type: "create_task"; label?: string; config: CreateTaskStepConfig }
  | { id: string; type: "add_tag"; label?: string; config: TagStepConfig }
  | { id: string; type: "remove_tag"; label?: string; config: TagStepConfig }
  | { id: string; type: "create_or_update_lead"; label?: string; config: CreateOrUpdateLeadStepConfig }
  | { id: string; type: "update_lead_field"; label?: string; config: UpdateLeadFieldStepConfig }
  | { id: string; type: "send_webhook"; label?: string; config: SendWebhookStepConfig };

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
  { type: "delay", category: "flow", label: "Wait / Delay", description: "Pause for minutes, hours, days, or until before an appointment." },
  { type: "branch", category: "flow", label: "If / Else Branch", description: "Split into Yes and No paths based on contact or event fields." },
  { type: "filter", category: "flow", label: "Filter (Only continue if)", description: "Stop this run if conditions do not match." },
  { type: "send_whatsapp", category: "messaging", label: "Send WhatsApp", description: "Send a personalised WhatsApp message (with optional email fallback)." },
  { type: "send_email", category: "messaging", label: "Send Email", description: "Send a branded email respecting suppressions and consent." },
  { type: "notify_staff", category: "messaging", label: "Notify staff", description: "Send an in-app notification and optional staff WhatsApp alert." },
  { type: "move_lead_stage", category: "crm", label: "Move lead stage", description: "Move the lead card to another column on the leads board." },
  { type: "create_task", category: "crm", label: "Create task", description: "Create a follow-up task in Adonis Tasks assigned to your team." },
  { type: "add_tag", category: "crm", label: "Add tag", description: "Tag the lead or client for filtering and downstream workflows." },
  { type: "remove_tag", category: "crm", label: "Remove tag", description: "Remove a tag from the lead or client." },
  { type: "create_or_update_lead", category: "crm", label: "Create or update lead", description: "Add or update a lead record (ideal after an incoming webhook)." },
  { type: "update_lead_field", category: "crm", label: "Update lead field", description: "Update therapy interest, append a note, or set do-not-contact." },
  { type: "send_webhook", category: "integrations", label: "Send webhook (Zapier / Make)", description: "POST JSON data to Zapier, Make, Slack, or any external URL." },
];

export const STEP_CATALOG_MAP: Record<WorkflowStepType, StepCatalogItem> = Object.fromEntries(
  WORKFLOW_STEP_CATALOG.map((s) => [s.type, s]),
) as Record<WorkflowStepType, StepCatalogItem>;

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
  { token: "{{lead_stage}}", label: "Lead stage", group: "contact" },
  { token: "{{business_name}}", label: "Business name", group: "business" },
  { token: "{{business_phone}}", label: "Business phone", group: "business" },
  { token: "{{call_day}}", label: "Call day", group: "event" },
  { token: "{{call_time}}", label: "Call time", group: "event" },
  { token: "{{treatment}}", label: "Appointment treatment", group: "event" },
  { token: "{{appointment_day}}", label: "Appointment day", group: "event" },
  { token: "{{appointment_time}}", label: "Appointment time", group: "event" },
  { token: "{{offer_name}}", label: "Offer / voucher name", group: "event" },
  { token: "{{offer_link}}", label: "Offer / checkout link", group: "event" },
  { token: "{{amount}}", label: "Amount paid", group: "event" },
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
    case "send_whatsapp":
      return {
        id,
        type,
        config: {
          message: "Hi {{first_name}}, thanks for getting in touch with {{business_name}}. How can we help?",
          fallbackToEmail: false,
          fallbackSubject: "Message from {{business_name}}",
          respectSendingHours: true,
        },
      };
    case "send_email":
      return {
        id,
        type,
        config: {
          subject: "Hi {{first_name}}, quick note from {{business_name}}",
          body: "Hi {{first_name}},\n\nThanks for reaching out to {{business_name}}. Reply anytime if you have questions.\n\nBest,\n{{business_name}}",
          requireMarketingConsent: false,
          includeUnsubscribe: false,
          respectSendingHours: false,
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
  if (step.type === "branch") {
    return {
      ...step,
      id,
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
      config: {
        ...step.config,
        conditions: step.config.conditions.map((c) => ({ ...c, id: makeStepId("cond") })),
      },
    };
  }
  return { ...step, id, config: { ...step.config } } as WorkflowStep;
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
  tags?: string[];
  businessName?: string | null;
  businessPhone?: string | null;
  callDay?: string | null;
  callTime?: string | null;
  treatment?: string | null;
  appointmentDay?: string | null;
  appointmentTime?: string | null;
  depositLine?: string | null;
  offerName?: string | null;
  offerLink?: string | null;
  amount?: string | null;
  webhook?: Record<string, unknown> | null;
}

export function lookupDotPath(obj: unknown, pathStr: string): unknown {
  if (!obj || typeof obj !== "object" || !pathStr) return undefined;
  const parts = pathStr.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/**
 * Replaces both modern `{{variable}}` (including `{{webhook.foo.bar}}`) and
 * legacy `[FIRST_NAME]` tokens so migrated templates keep working seamlessly.
 */
export function renderWorkflowTemplate(template: string, ctx: WorkflowEvalContext): string {
  if (!template) return "";
  const fullName =
    (ctx.fullName ?? "").trim() ||
    [ctx.firstName ?? "", ctx.lastName ?? ""].map((s) => s.trim()).filter(Boolean).join(" ");
  const flat: Record<string, string | undefined> = {
    first_name: (ctx.firstName ?? "").trim(),
    last_name: (ctx.lastName ?? "").trim(),
    full_name: fullName,
    email: (ctx.email ?? "").trim(),
    phone: (ctx.phone ?? "").trim(),
    therapy_interest: (ctx.therapyInterest ?? "").trim(),
    lead_source: (ctx.leadSource ?? "").trim(),
    lead_campaign: (ctx.leadCampaign ?? "").trim(),
    lead_stage: (ctx.leadStage ?? "").trim(),
    business_name: (ctx.businessName ?? "").trim(),
    business_phone: ctx.businessPhone != null ? ctx.businessPhone.trim() : undefined,
    call_day: ctx.callDay != null ? ctx.callDay.trim() : undefined,
    call_time: ctx.callTime != null ? ctx.callTime.trim() : undefined,
    treatment: ctx.treatment != null ? ctx.treatment.trim() : undefined,
    appointment_day: ctx.appointmentDay != null ? ctx.appointmentDay.trim() : undefined,
    appointment_time: ctx.appointmentTime != null ? ctx.appointmentTime.trim() : undefined,
    deposit_line: ctx.depositLine != null ? ctx.depositLine : undefined,
    offer_name: ctx.offerName != null ? ctx.offerName.trim() : undefined,
    offer_link: ctx.offerLink != null ? ctx.offerLink.trim() : undefined,
    amount: ctx.amount != null ? ctx.amount.trim() : undefined,
  };

  const resolveKey = (rawKey: string): string | undefined => {
    const key = rawKey.trim();
    const lower = key.toLowerCase();
    if (lower.startsWith("webhook.") && ctx.webhook) {
      const val = lookupDotPath(ctx.webhook, key.slice("webhook.".length));
      if (val == null) return "";
      return typeof val === "object" ? JSON.stringify(val) : String(val);
    }
    return flat[lower];
  };

  const afterBraces = template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (whole, key: string) => {
    const val = resolveKey(key);
    return val !== undefined ? val : whole;
  });

  return afterBraces.replace(/\[([a-zA-Z_]+)\]/g, (whole, key: string) => {
    const val = resolveKey(key);
    return val !== undefined ? val : whole;
  });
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
    case "webhook_field":
      return lookupDotPath(ctx.webhook ?? {}, (rule.fieldPath ?? "").trim());
  }
}

export function evaluateConditionRule(rule: ConditionRule, ctx: WorkflowEvalContext): boolean {
  const actual = readConditionValue(rule, ctx);
  const target = (rule.value ?? "").trim();
  const targetLower = target.toLowerCase();

  if (rule.field === "has_tag") {
    const tags = Array.isArray(actual) ? (actual as string[]) : [];
    const has = targetLower ? tags.some((t) => t === targetLower || t.includes(targetLower)) : tags.length > 0;
    if (rule.operator === "not_contains" || rule.operator === "not_equals" || rule.operator === "is_false") return !has;
    if (rule.operator === "is_empty") return tags.length === 0;
    if (rule.operator === "is_not_empty") return tags.length > 0;
    return has;
  }

  switch (rule.operator) {
    case "is_true":
      return Boolean(actual) && String(actual).toLowerCase() !== "false" && String(actual) !== "0";
    case "is_false":
      return !actual || String(actual).toLowerCase() === "false" || String(actual) === "0";
    case "is_empty":
      return actual == null || String(actual).trim() === "";
    case "is_not_empty":
      return actual != null && String(actual).trim() !== "";
    case "equals":
      return String(actual ?? "").trim().toLowerCase() === targetLower;
    case "not_equals":
      return String(actual ?? "").trim().toLowerCase() !== targetLower;
    case "contains":
      return targetLower === "" ? true : String(actual ?? "").toLowerCase().includes(targetLower);
    case "not_contains":
      return targetLower === "" ? false : !String(actual ?? "").toLowerCase().includes(targetLower);
    case "contains_any": {
      const hay = String(actual ?? "").toLowerCase();
      const keywords = targetLower
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      if (keywords.length === 0) return true;
      return keywords.some((k) => hay.includes(k));
    }
    case "greater_than": {
      const a = Number(actual);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case "less_than": {
      const a = Number(actual);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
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

export function formatDelaySummary(config: DelayStepConfig): string {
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
    case "send_whatsapp":
      return step.config.message.trim().slice(0, 72) || "Empty WhatsApp message";
    case "send_email":
      return step.config.subject.trim().slice(0, 72) || "Untitled email";
    case "notify_staff":
      return step.config.title.trim().slice(0, 72) || "Notify team";
    case "move_lead_stage":
      return step.config.stageRef ? `Move stage (${step.config.stageRef.replace(/^(key:|role:|id:)/, "")})` : "Choose stage";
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
    case "send_webhook":
      return step.config.url.trim() || "Configure webhook URL";
  }
}

export function validateWorkflowSteps(steps: WorkflowStep[]): string[] {
  const errors: string[] = [];
  const walk = (list: WorkflowStep[], depth: number) => {
    if (depth > 6) {
      errors.push("Branch nesting is too deep (maximum 6 levels).");
      return;
    }
    for (const s of list) {
      if (!s.id || !s.type) {
        errors.push("A step is missing an id or type.");
        continue;
      }
      if (s.type === "send_whatsapp" && !s.config.message.trim()) {
        errors.push("A Send WhatsApp step has an empty message.");
      }
      if (s.type === "send_email" && (!s.config.subject.trim() || !s.config.body.trim())) {
        errors.push("A Send Email step needs both a subject and body.");
      }
      if (s.type === "send_webhook" && !s.config.url.trim()) {
        errors.push("A Send Webhook step needs a destination URL.");
      }
      if (s.type === "branch") {
        walk(s.config.yesSteps, depth + 1);
        walk(s.config.noSteps, depth + 1);
      }
    }
  };
  walk(steps, 0);
  return errors;
}

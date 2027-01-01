import type {
  WorkflowStep,
  WorkflowTriggerConfig,
  WorkflowTriggerType,
} from "@/lib/workflows/model";
import type { WorkflowBuilderLookups } from "@/lib/workflows/store";

export type ExtendedWorkflowLookups = WorkflowBuilderLookups & {
  customFields?: { id: number; key: string; label: string; sensitive?: boolean }[];
  workflows?: { id: number; name: string; status: string; triggerType: WorkflowTriggerType }[];
  forms?: { id: number; title: string; shareSlug: string | null }[];
  businessPhone?: string;
  defaultSendingWindow?: { start: string; end: string; days: number[] };
  timeZone?: string;
};

export interface StepValidationIssue {
  level: "error" | "warning";
  message: string;
}

const EVENT_TIME_TRIGGERS = new Set<WorkflowTriggerType>([
  "appointment.booked",
  "appointment.rescheduled",
  "lead.call_booked",
  "class.booked",
]);

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function stageRefMatchesLookup(
  ref: string | null | undefined,
  stages: WorkflowBuilderLookups["stages"] | undefined,
): boolean {
  if (!ref || !stages || stages.length === 0) return true;
  return stages.some(
    (s) =>
      s.ref === ref ||
      `stage:${s.id}` === ref ||
      `id:${s.id}` === ref ||
      (s.systemKey && `key:${s.systemKey}` === ref) ||
      (s.role && `role:${s.role}` === ref),
  );
}

export function resolveStageName(
  ref: string | null | undefined,
  stages: WorkflowBuilderLookups["stages"] | undefined,
): string | null {
  if (!ref || !stages) return null;
  const st = stages.find(
    (s) =>
      s.ref === ref ||
      `stage:${s.id}` === ref ||
      `id:${s.id}` === ref ||
      (s.systemKey && `key:${s.systemKey}` === ref) ||
      (s.role && `role:${s.role}` === ref),
  );
  return st ? st.name : null;
}

export function isValidJsonTemplate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    // Allow mustache tokens like {{first_name}} inside JSON strings or values
    if (!trimmed.includes("{{")) return false;
    try {
      const sanitized = trimmed.replace(/\{\{[^}]+\}\}/g, "placeholder");
      JSON.parse(sanitized);
      return true;
    } catch {
      return false;
    }
  }
}

export function validateTriggerConfig(
  triggerType: WorkflowTriggerType,
  triggerConfig: WorkflowTriggerConfig,
  lookups: ExtendedWorkflowLookups | null,
): StepValidationIssue | null {
  if (triggerType === "lead.stage_changed" && triggerConfig.stageRef) {
    if (!stageRefMatchesLookup(triggerConfig.stageRef, lookups?.stages)) {
      return {
        level: "warning",
        message: `Stage "${triggerConfig.stageRef}" no longer exists on your pipeline.`,
      };
    }
  }
  return null;
}

export function validateSingleStep(
  step: WorkflowStep,
  triggerType: WorkflowTriggerType,
  lookups: ExtendedWorkflowLookups | null,
): StepValidationIssue | null {
  if (step.disabled) return null;

  switch (step.type) {
    case "delay": {
      if (step.config.mode === "until_time_of_day") {
        if (!step.config.timeOfDay || !HHMM_RE.test(step.config.timeOfDay.trim())) {
          return { level: "error", message: "Set a valid time of day (HH:mm)." };
        }
        return null;
      }
      if (!Number.isFinite(Number(step.config.value)) || Number(step.config.value) < 0) {
        return { level: "error", message: "Delay duration must be 0 or greater." };
      }
      if (step.config.mode === "before_event" && !EVENT_TIME_TRIGGERS.has(triggerType)) {
        return {
          level: "warning",
          message: `"Before event" timing only applies to appointment, call, or class triggers.`,
        };
      }
      return null;
    }
    case "filter":
    case "branch": {
      if (!step.config.conditions || step.config.conditions.length === 0) {
        return { level: "warning", message: "Add at least one condition." };
      }
      for (const c of step.config.conditions) {
        if (c.field === "webhook_field" && !c.fieldPath?.trim()) {
          return { level: "warning", message: "Set a webhook JSON path for condition." };
        }
        if (c.field === "custom_field" && !c.fieldPath?.trim()) {
          return { level: "warning", message: "Choose a custom field for condition." };
        }
        const noVal = ["is_true", "is_false", "is_empty", "is_not_empty"].includes(c.operator);
        if (!noVal && !(c.value ?? "").trim()) {
          return { level: "warning", message: "One or more conditions has an empty value." };
        }
      }
      return null;
    }
    case "send_whatsapp": {
      if (!step.config.message?.trim()) {
        return { level: "error", message: "WhatsApp message is empty." };
      }
      if (step.config.fallbackToEmail && !step.config.fallbackSubject?.trim()) {
        return { level: "warning", message: "Fallback email subject is empty." };
      }
      return null;
    }
    case "send_email": {
      if (!step.config.subject?.trim()) {
        return { level: "error", message: "Email subject is empty." };
      }
      if (!step.config.body?.trim()) {
        return { level: "error", message: "Email body is empty." };
      }
      return null;
    }
    case "send_client_chat": {
      if (!step.config.message?.trim()) {
        return { level: "error", message: "Client chat message is empty." };
      }
      return null;
    }
    case "send_client_push": {
      if (!step.config.title?.trim() || !step.config.body?.trim()) {
        return { level: "error", message: "Push notification needs both title and body." };
      }
      return null;
    }
    case "notify_staff": {
      if (!step.config.title?.trim()) {
        return { level: "error", message: "Staff alert title is empty." };
      }
      return null;
    }
    case "move_lead_stage": {
      if (!step.config.stageRef?.trim()) {
        return { level: "error", message: "Choose a destination pipeline stage." };
      }
      if (!stageRefMatchesLookup(step.config.stageRef, lookups?.stages)) {
        return { level: "warning", message: "Selected stage no longer exists on your pipeline." };
      }
      return null;
    }
    case "assign_staff_owner": {
      if (step.config.mode === "fixed" && !(Number(step.config.userId) > 0)) {
        return { level: "error", message: "Select a staff member to assign." };
      }
      if (step.config.mode === "round_robin" && (!step.config.userIds || step.config.userIds.length === 0)) {
        return { level: "error", message: "Select at least one staff member for round-robin." };
      }
      return null;
    }
    case "cancel_other_workflows": {
      if (step.config.scope === "selected" && (!step.config.workflowIds || step.config.workflowIds.length === 0)) {
        return { level: "error", message: "Select at least one workflow to stop." };
      }
      return null;
    }
    case "trigger_workflow": {
      if (!(Number(step.config.targetWorkflowId) > 0)) {
        return { level: "error", message: "Choose a target workflow to start." };
      }
      return null;
    }
    case "create_task": {
      if (!step.config.title?.trim()) {
        return { level: "error", message: "Task title is empty." };
      }
      return null;
    }
    case "add_tag":
    case "remove_tag": {
      if (!step.config.tag?.trim()) {
        return { level: "error", message: "Enter a tag name." };
      }
      return null;
    }
    case "update_custom_field": {
      if (!step.config.fieldKey?.trim()) {
        return { level: "error", message: "Choose a custom field." };
      }
      return null;
    }
    case "send_webhook": {
      const url = (step.config.url ?? "").trim();
      if (!url) {
        return { level: "error", message: "Destination webhook URL is required." };
      }
      if (/^https:\/\/hooks\.zapier\.com\/hooks\/catch\/?$/i.test(url)) {
        return { level: "warning", message: "Replace placeholder Zapier URL with your real webhook URL." };
      }
      if (!url.includes("{{") && !/^https?:\/\//i.test(url)) {
        return { level: "error", message: "Webhook URL must start with https:// or http://." };
      }
      if (step.config.payloadMode === "custom" && step.config.customBodyJson?.trim()) {
        if (!isValidJsonTemplate(step.config.customBodyJson)) {
          return { level: "error", message: "Custom JSON body is not valid JSON." };
        }
      }
      return null;
    }
    case "create_or_update_lead":
    case "update_lead_field":
      return null;
  }
}

export function countNestedStepsInBranch(step: WorkflowStep): number {
  if (step.type !== "branch") return 0;
  const walk = (list: WorkflowStep[]): number => {
    let n = 0;
    for (const s of list) {
      n += 1;
      if (s.type === "branch") {
        n += walk(s.config.yesSteps) + walk(s.config.noSteps);
      }
    }
    return n;
  };
  return walk(step.config.yesSteps) + walk(step.config.noSteps);
}

export function flattenStepIds(steps: WorkflowStep[]): string[] {
  const out: string[] = [];
  const walk = (list: WorkflowStep[]) => {
    for (const s of list) {
      out.push(s.id);
      if (s.type === "branch") {
        walk(s.config.yesSteps);
        walk(s.config.noSteps);
      }
    }
  };
  walk(steps);
  return out;
}

export function findDepthOfBranch(steps: WorkflowStep[], branchId: string | null): number {
  if (!branchId) return 0;
  const walk = (list: WorkflowStep[], depth: number): number => {
    for (const s of list) {
      if (s.id === branchId) return depth + 1;
      if (s.type === "branch") {
        const y = walk(s.config.yesSteps, depth + 1);
        if (y >= 0) return y;
        const n = walk(s.config.noSteps, depth + 1);
        if (n >= 0) return n;
      }
    }
    return -1;
  };
  return Math.max(0, walk(steps, 0));
}

export function extractWebhookLeafPaths(payload: Record<string, unknown> | null | undefined, maxPaths = 24): string[] {
  if (!payload || typeof payload !== "object") return [];
  const paths: string[] = [];
  const walk = (obj: unknown, prefix: string, depth: number) => {
    if (paths.length >= maxPaths || depth > 3 || obj == null || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      if (prefix) paths.push(prefix);
      return;
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (paths.length >= maxPaths) break;
      const next = prefix ? `${prefix}.${k}` : k;
      if (v != null && typeof v === "object" && !Array.isArray(v)) {
        walk(v, next, depth + 1);
      } else {
        paths.push(next);
      }
    }
  };
  walk(payload, "", 0);
  return paths;
}

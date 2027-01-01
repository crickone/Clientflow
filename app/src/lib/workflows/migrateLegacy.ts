import "server-only";

import { asc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import {
  DEFAULT_MESSAGES,
  KEEP_ON_BOOKING,
  KEEP_ON_REPLY,
  LEAD_SEQUENCE_KEYS,
  TRIGGER_CATALOG,
  delayToMs,
  isMessageLive,
  type Channel,
  type IntervalUnit,
} from "@/lib/automationModel";
import { flowDefaults, isTriggerEnabled, NURTURE_FLOW } from "@/lib/leadFlows/flowModel";
import { defaultMessagesFor } from "@/lib/leadFlows/presets";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { readKey, setKey } from "@/lib/settings";

import {
  defaultSettingsForTrigger,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "./model";
import { rowToWorkflow, WORKFLOWS_MIGRATED_KEY } from "./store";

const WORKFLOWS_REPAIRED_V1_KEY = "workflows_repaired_v1_at";
const APPOINTMENT_REMINDER_WINDOW = { start: "08:00", end: "21:00", days: [0, 1, 2, 3, 4, 5, 6] };

interface LegacyMessage {
  position: number;
  channel: Channel;
  subject: string | null;
  template: string;
  delayValue: number;
  delayUnit: IntervalUnit;
  matchInterest: string | null;
}

function msToDelayParts(ms: number): { value: number; unit: IntervalUnit } {
  if (ms <= 0) return { value: 0, unit: "minutes" };
  if (ms % 86_400_000 === 0) return { value: ms / 86_400_000, unit: "days" };
  if (ms % 3_600_000 === 0) return { value: ms / 3_600_000, unit: "hours" };
  return { value: Math.max(1, Math.round(ms / 60_000)), unit: "minutes" };
}

function messageToStep(key: string, idx: number, m: LegacyMessage): WorkflowStep {
  const isNurture = key === NURTURE_FLOW;
  const isCallBooked = key === "lead_call_booked";
  const isApptConfirm = key === "appointment_confirmed";
  const isApptReminder = key === "appointment_reminder";
  const isAppointment = isApptConfirm || isApptReminder;

  if (m.channel === "chat") {
    return {
      id: `mig_${key}_msg_${idx}`,
      type: "send_client_chat",
      label: `App chat #${idx + 1}`,
      config: {
        message: m.template,
      },
    };
  }

  if (m.channel === "push") {
    return {
      id: `mig_${key}_msg_${idx}`,
      type: "send_client_push",
      label: `Push #${idx + 1}`,
      config: {
        title: m.subject || "{{business_name}}",
        body: m.template,
        url: "/app",
      },
    };
  }

  if (m.channel === "whatsapp") {
    return {
      id: `mig_${key}_msg_${idx}`,
      type: "send_whatsapp",
      label: `WhatsApp #${idx + 1}`,
      config: {
        message: m.template,
        fallbackToEmail: isCallBooked || isAppointment,
        fallbackSubject: m.subject || "Message from {{business_name}}",
        requireMarketingConsent: isNurture,
        // Instant confirmations send immediately 24/7; reminders respect the 08:00-21:00 guard.
        respectSendingHours: !isApptConfirm,
      },
    };
  }

  return {
    id: `mig_${key}_msg_${idx}`,
    type: "send_email",
    label: `Email #${idx + 1}`,
    config: {
      subject: m.subject || "Message from {{business_name}}",
      body: m.template,
      requireMarketingConsent: isNurture,
      includeUnsubscribe: isNurture,
      respectSendingHours: false,
    },
  };
}

function makeNurtureConsentFilterStep(): WorkflowStep {
  return {
    id: "mig_lead_nurture_consent_filter",
    type: "filter",
    label: "Agreed to marketing",
    config: {
      match: "all",
      conditions: [
        {
          id: "mig_lead_nurture_consent_cond",
          field: "marketing_consent",
          operator: "is_true",
          value: "",
        },
      ],
    },
  };
}

function buildStepsForLegacyTrigger(
  key: string,
  messages: LegacyMessage[],
  finish: { column: string; afterMs: number } | null,
): WorkflowStep[] {
  const steps: WorkflowStep[] = [];
  const isBeforeEvent = key === "lead_call_booked" || key === "appointment_reminder";

  // GDPR guard: Long-term nurture must ONLY run for leads who granted marketing consent
  if (key === NURTURE_FLOW) {
    steps.push(makeNurtureConsentFilterStep());
  }

  // Group consecutive messages that share the same delayMs and use matchInterest into a branch step.
  let prevDelayMs = 0;
  let i = 0;
  while (i < messages.length) {
    const cur = messages[i];
    const curDelayMs = delayToMs(cur.delayValue, cur.delayUnit);

    // Collect variants at the exact same delay if any carry matchInterest
    const group: LegacyMessage[] = [cur];
    let j = i + 1;
    while (
      j < messages.length &&
      delayToMs(messages[j].delayValue, messages[j].delayUnit) === curDelayMs &&
      (cur.matchInterest || messages[j].matchInterest)
    ) {
      group.push(messages[j]);
      j++;
    }

    if (isBeforeEvent) {
      if (cur.delayValue > 0) {
        steps.push({
          id: `mig_${key}_delay_${i}`,
          type: "delay",
          label: `${cur.delayValue} ${cur.delayUnit} before`,
          config: {
            mode: "before_event",
            value: cur.delayValue,
            unit: cur.delayUnit,
            skipIfPassed: true,
            // Preserve sending-hours guard on both lead_call_booked and appointment_reminder
            respectSendingHours: true,
          },
        });
      }
    } else {
      const deltaMs = Math.max(0, curDelayMs - prevDelayMs);
      if (deltaMs > 0) {
        const parts = msToDelayParts(deltaMs);
        steps.push({
          id: `mig_${key}_delay_${i}`,
          type: "delay",
          label: `Wait ${parts.value} ${parts.unit}`,
          config: {
            mode: "after",
            value: parts.value,
            unit: parts.unit,
            respectSendingHours: true,
          },
        });
      }
      prevDelayMs = Math.max(prevDelayMs, curDelayMs);
    }

    if (group.length > 1 && group.some((g) => g.matchInterest && g.matchInterest !== "other")) {
      // Build nested If/Else branches for interest variants
      const specifics = group.filter((g) => g.matchInterest && g.matchInterest.toLowerCase() !== "other");
      const fallback = group.find((g) => !g.matchInterest || g.matchInterest.toLowerCase() === "other");
      let fallbackSteps: WorkflowStep[] = fallback ? [messageToStep(key, fallback.position, fallback)] : [];
      for (let s = specifics.length - 1; s >= 0; s--) {
        const spec = specifics[s];
        const branch: WorkflowStep = {
          id: `mig_${key}_branch_${i}_${s}`,
          type: "branch",
          label: `Interest matches "${spec.matchInterest}"`,
          config: {
            match: "all",
            conditions: [
              {
                id: `mig_${key}_cond_${i}_${s}`,
                field: "therapy_interest",
                operator: "contains_any",
                value: spec.matchInterest ?? "",
              },
            ],
            yesLabel: spec.matchInterest ?? "Matches",
            noLabel: "Other",
            yesSteps: [messageToStep(key, spec.position, spec)],
            noSteps: fallbackSteps,
          },
        };
        fallbackSteps = [branch];
      }
      steps.push(...fallbackSteps);
    } else {
      for (const m of group) {
        steps.push(messageToStep(key, m.position, m));
      }
    }

    i = j;
  }

  if (finish && finish.column) {
    const finishDeltaMs = Math.max(0, finish.afterMs - prevDelayMs);
    if (finishDeltaMs > 0) {
      const parts = msToDelayParts(finishDeltaMs);
      steps.push({
        id: `mig_${key}_finish_delay`,
        type: "delay",
        label: `Wait ${parts.value} ${parts.unit}`,
        config: { mode: "after", value: parts.value, unit: parts.unit, respectSendingHours: false },
      });
    }
    steps.push({
      id: `mig_${key}_finish_move`,
      type: "move_lead_stage",
      label: "Move lead stage",
      config: { stageRef: finish.column },
    });
  }

  return steps;
}

function mapLegacyTriggerToSpec(
  key: string,
  startColumnOverride: string | null | undefined,
): { triggerType: WorkflowTriggerType; triggerConfig: WorkflowTriggerConfig; settings: WorkflowSettings } {
  const leadSet = new Set<string>(LEAD_SEQUENCE_KEYS);
  const defaults = flowDefaults(key);
  const effectiveStart =
    startColumnOverride == null ? defaults.startColumn : startColumnOverride.trim() || null;

  let triggerType: WorkflowTriggerType = "lead.created";
  const triggerConfig: WorkflowTriggerConfig = {};

  switch (key) {
    case "new_lead":
      triggerType = "lead.created";
      triggerConfig.source = "website_or_facebook";
      break;
    case "campaign_signup":
      triggerType = "lead.created";
      triggerConfig.source = "landing";
      break;
    case "lead_no_answer":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "key:no_answer";
      break;
    case "lead_call_back":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "key:call_back";
      break;
    case "lead_call_booked":
      triggerType = "lead.call_booked";
      break;
    case "lead_thinking":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "key:thinking";
      break;
    case "lead_nurture":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "key:nurture";
      break;
    case "lead_booked":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "role:booked";
      break;
    case "lead_no_show":
      triggerType = "lead.stage_changed";
      triggerConfig.stageRef = effectiveStart ?? "role:no_show";
      break;
    case "checkout_abandoned":
      triggerType = "checkout.abandoned";
      break;
    case "appointment_confirmed":
    case "appointment_reminder":
      triggerType = "appointment.booked";
      break;
    case "new_client_created":
      triggerType = "client.created";
      break;
    case "client_check_in":
      triggerType = "client.checkin_submitted";
      break;
    case "initial_qa_form":
      triggerType = "client.initial_qa_completed";
      break;
    case "workout_plan_added":
      triggerType = "client.plan_assigned";
      triggerConfig.planKind = "workout";
      break;
    case "nutrition_plan_added":
      triggerType = "client.plan_assigned";
      triggerConfig.planKind = "nutrition";
      break;
    case "client_birthday":
      triggerType = "client.birthday";
      break;
  }

  const settings = defaultSettingsForTrigger(triggerType);
  if (leadSet.has(key)) {
    settings.stopOnReply = !KEEP_ON_REPLY.includes(key);
    settings.stopOnBooked = !KEEP_ON_BOOKING.includes(key);
    settings.stopOnPurchased = true;
    settings.stopOnLost = true;
    settings.stopOnNoShow = KEEP_ON_BOOKING.includes(key);
    settings.reentryPolicy = "restart";
    settings.respectSendingHours = true;
    settings.sendingHoursMode = "global";
  } else if (key === "appointment_confirmed") {
    settings.respectSendingHours = false;
    settings.sendingHoursMode = "always";
    settings.stopOnNoShow = true;
    settings.reentryPolicy = "allow";
  } else if (key === "appointment_reminder") {
    // Preserve legacy 08:00-21:00 quiet-hours guard on reminders
    settings.respectSendingHours = true;
    settings.sendingHoursMode = "custom";
    settings.customSendingWindow = { ...APPOINTMENT_REMINDER_WINDOW };
    settings.stopOnNoShow = true;
    settings.reentryPolicy = "allow";
  }

  return { triggerType, triggerConfig, settings };
}

function setMarketingConsentOnWhatsAppSteps(steps: WorkflowStep[]): { changed: boolean; steps: WorkflowStep[] } {
  let changed = false;
  const next = steps.map((s): WorkflowStep => {
    if (s.type === "send_whatsapp" && !s.config.requireMarketingConsent) {
      changed = true;
      return { ...s, config: { ...s.config, requireMarketingConsent: true } };
    }
    if (s.type === "branch") {
      const y = setMarketingConsentOnWhatsAppSteps(s.config.yesSteps);
      const n = setMarketingConsentOnWhatsAppSteps(s.config.noSteps);
      if (y.changed || n.changed) {
        changed = true;
        return { ...s, config: { ...s.config, yesSteps: y.steps, noSteps: n.steps } };
      }
    }
    return s;
  });
  return { changed, steps: next };
}

/**
 * Idempotently patches already-migrated workflows that hit pre-fix migration defects:
 * 1. `client_check_in` & `initial_qa_form` migrated with 0 steps -> adds `send_client_chat`.
 * 2. `lead_nurture` missing top-level `marketing_consent` filter or WA consent guard -> prepends filter + guards WA steps.
 * 3. `appointment_reminder` missing quiet hours guard -> enables 08:00-21:00 window on migrated steps.
 */
export function repairMigratedWorkflows(): { repairedKeys: string[] } {
  const repairedKeys: string[] = [];
  const now = Date.now();

  // 1. Repair 0-step client_check_in and initial_qa_form
  for (const key of ["client_check_in", "initial_qa_form"] as const) {
    const row = db.select().from(schema.workflows).where(eq(schema.workflows.legacyTriggerKey, key)).get();
    if (!row) continue;
    const wf = rowToWorkflow(row);
    if (wf.steps.length > 0) continue;

    const savedMsgs = db
      .select()
      .from(schema.automationMessages)
      .where(eq(schema.automationMessages.triggerKey, key))
      .orderBy(asc(schema.automationMessages.position))
      .all();

    const rawMsgs: LegacyMessage[] =
      savedMsgs.length > 0
        ? savedMsgs.map((m, idx) => ({
            position: m.position ?? idx,
            channel: m.channel as Channel,
            subject: m.subject ?? null,
            template: m.template ?? "",
            delayValue: m.delayValue,
            delayUnit: m.delayUnit as IntervalUnit,
            matchInterest: m.matchInterest ?? null,
          }))
        : (DEFAULT_MESSAGES[key] ?? []).map((m, idx) => ({
            position: idx,
            channel: m.channel,
            subject: m.subject ?? null,
            template: m.template ?? "",
            delayValue: m.delayValue,
            delayUnit: m.delayUnit,
            matchInterest: m.matchInterest ?? null,
          }));

    const liveMsgs = rawMsgs.filter((m) => m.template.trim() && (m.channel === "chat" || m.channel === "email" || m.channel === "whatsapp"));
    const steps = buildStepsForLegacyTrigger(key, liveMsgs, null);
    if (steps.length > 0) {
      db.update(schema.workflows)
        .set({ stepsJson: JSON.stringify(steps), updatedAt: now })
        .where(eq(schema.workflows.id, row.id))
        .run();
      repairedKeys.push(key);
    }
  }

  // 2. Repair lead_nurture GDPR marketing_consent filter & WA consent flags
  const nurtureRow = db
    .select()
    .from(schema.workflows)
    .where(eq(schema.workflows.legacyTriggerKey, NURTURE_FLOW))
    .get();
  if (nurtureRow) {
    const wf = rowToWorkflow(nurtureRow);
    const hasConsentFilter = wf.steps.some(
      (s) =>
        s.type === "filter" &&
        s.config.conditions.some((c) => c.field === "marketing_consent" && c.operator === "is_true"),
    );
    const waFixed = setMarketingConsentOnWhatsAppSteps(wf.steps);
    let nextSteps = waFixed.steps;
    let changed = waFixed.changed;
    if (!hasConsentFilter) {
      nextSteps = [makeNurtureConsentFilterStep(), ...nextSteps];
      changed = true;
    }
    if (changed) {
      db.update(schema.workflows)
        .set({ stepsJson: JSON.stringify(nextSteps), updatedAt: now })
        .where(eq(schema.workflows.id, nurtureRow.id))
        .run();
      repairedKeys.push(NURTURE_FLOW);
    }
  }

  // 3. Repair appointment_reminder quiet-hours parity (only if still carrying pre-fix defaults)
  const remRow = db
    .select()
    .from(schema.workflows)
    .where(eq(schema.workflows.legacyTriggerKey, "appointment_reminder"))
    .get();
  if (remRow) {
    const wf = rowToWorkflow(remRow);
    let parsedRawSettings: Partial<WorkflowSettings> = {};
    try {
      parsedRawSettings = JSON.parse(remRow.settingsJson || "{}") as Partial<WorkflowSettings>;
    } catch {
      parsedRawSettings = {};
    }
    if (parsedRawSettings.respectSendingHours === false && parsedRawSettings.sendingHoursMode == null) {
      const nextSettings: WorkflowSettings = {
        ...wf.settings,
        respectSendingHours: true,
        sendingHoursMode: "custom",
        customSendingWindow: { ...APPOINTMENT_REMINDER_WINDOW },
      };
      const nextSteps = wf.steps.map((s): WorkflowStep => {
        if (s.id.startsWith("mig_appointment_reminder_") && (s.type === "delay" || s.type === "send_whatsapp")) {
          return { ...s, config: { ...s.config, respectSendingHours: true } } as WorkflowStep;
        }
        return s;
      });
      db.update(schema.workflows)
        .set({ settingsJson: JSON.stringify(nextSettings), stepsJson: JSON.stringify(nextSteps), updatedAt: now })
        .where(eq(schema.workflows.id, remRow.id))
        .run();
      repairedKeys.push("appointment_reminder");
    }
  }

  return { repairedKeys };
}

/**
 * Idempotently migrates all active legacy TRIGGER_CATALOG entries into the
 * unified `workflows` table (once per tenant). Safe to call on every page load:
 * persists `workflows_migrated_at` in `settings` so deleting all workflows never
 * re-seeds legacy triggers, and runs one-time `repairMigratedWorkflows()` on
 * previously migrated tenants.
 */
export function ensureLegacyAutomationsMigrated(): number {
  const migratedAt = readKey<number | null>(WORKFLOWS_MIGRATED_KEY, null);
  if (migratedAt != null) {
    if (readKey<number | null>(WORKFLOWS_REPAIRED_V1_KEY, null) == null) {
      repairMigratedWorkflows();
      setKey(WORKFLOWS_REPAIRED_V1_KEY, Date.now());
    }
    return 0;
  }

  const existingKeys = new Set(
    db
      .select({ key: schema.workflows.legacyTriggerKey })
      .from(schema.workflows)
      .all()
      .map((r) => r.key)
      .filter((k): k is string => Boolean(k)),
  );

  // If this tenant already migrated before `workflows_migrated_at` existed, stamp the flag
  // and run the idempotent repair pass once.
  const anyWorkflow = db.select({ id: schema.workflows.id }).from(schema.workflows).limit(1).get();
  if (anyWorkflow && existingKeys.size > 0) {
    const now = Date.now();
    setKey(WORKFLOWS_MIGRATED_KEY, now);
    if (readKey<number | null>(WORKFLOWS_REPAIRED_V1_KEY, null) == null) {
      repairMigratedWorkflows();
      setKey(WORKFLOWS_REPAIRED_V1_KEY, now);
    }
    return 0;
  }

  const triggerRows = new Map(
    db.select().from(schema.automationTriggers).all().map((t) => [t.key, t]),
  );
  const allSavedMsgs = db
    .select()
    .from(schema.automationMessages)
    .orderBy(asc(schema.automationMessages.position))
    .all();
  const msgsByTrigger = new Map<string, typeof allSavedMsgs>();
  for (const m of allSavedMsgs) {
    const arr = msgsByTrigger.get(m.triggerKey) ?? [];
    arr.push(m);
    msgsByTrigger.set(m.triggerKey, arr);
  }

  const tenantSlug = flowTenant()?.slug;
  const leadSet = new Set<string>(LEAD_SEQUENCE_KEYS);
  const now = Date.now();
  let migrated = 0;

  const activeCatalog = TRIGGER_CATALOG.filter((t) => t.status === "active");

  db.transaction((tx) => {
    for (const def of activeCatalog) {
      if (existingKeys.has(def.key)) continue;
      const savedState = triggerRows.get(def.key);
      const savedMsgs = msgsByTrigger.get(def.key) ?? [];
      const enabled = leadSet.has(def.key)
        ? isTriggerEnabled(def.key, savedState)
        : Boolean(savedState?.enabled);

      const rawMsgs: LegacyMessage[] =
        savedMsgs.length > 0
          ? savedMsgs.map((m, idx) => ({
              position: m.position ?? idx,
              channel: m.channel as Channel,
              subject: m.subject ?? null,
              template: m.template ?? "",
              delayValue: m.delayValue,
              delayUnit: m.delayUnit as IntervalUnit,
              matchInterest: m.matchInterest ?? null,
            }))
          : (leadSet.has(def.key)
              ? defaultMessagesFor(def.key, tenantSlug)
              : DEFAULT_MESSAGES[def.key] ?? []
            ).map((m, idx) => ({
              position: idx,
              channel: m.channel,
              subject: m.subject ?? null,
              template: m.template ?? "",
              delayValue: m.delayValue,
              delayUnit: m.delayUnit,
              matchInterest: m.matchInterest ?? null,
            }));

      const liveMsgs = rawMsgs.filter((m) => {
        if (!m.template.trim()) return false;
        if (def.key === "appointment_confirmed" || def.key === "appointment_reminder") {
          return m.channel === "whatsapp" || m.channel === "email";
        }
        if (def.key === "client_check_in" || def.key === "initial_qa_form") {
          return m.channel === "chat" || m.channel === "email" || m.channel === "whatsapp";
        }
        return isMessageLive(m, def.key);
      });

      const d = flowDefaults(def.key);
      const finishCol =
        savedState?.finishColumn == null ? d.finishColumn : savedState.finishColumn.trim() || null;
      const finish =
        leadSet.has(def.key) && finishCol
          ? {
              column: finishCol,
              afterMs:
                savedState?.finishAfterValue != null
                  ? delayToMs(savedState.finishAfterValue, (savedState.finishAfterUnit ?? "days") as IntervalUnit)
                  : d.finishAfter
                    ? delayToMs(d.finishAfter.value, d.finishAfter.unit)
                    : 0,
            }
          : null;

      const steps = buildStepsForLegacyTrigger(def.key, liveMsgs, finish);
      const mapped = mapLegacyTriggerToSpec(def.key, savedState?.startColumn);

      tx.insert(schema.workflows)
        .values({
          slug: def.key,
          legacyTriggerKey: def.key,
          name: def.label,
          description: def.description,
          status: enabled ? "active" : "paused",
          triggerType: mapped.triggerType,
          triggerConfigJson: JSON.stringify(mapped.triggerConfig),
          stepsJson: JSON.stringify(steps),
          settingsJson: JSON.stringify(mapped.settings),
          webhookToken: null,
          templateId: null,
          createdAt: now,
          updatedAt: savedState?.updatedAt ? savedState.updatedAt.getTime() : now,
        })
        .run();
      migrated++;
    }
  });

  setKey(WORKFLOWS_MIGRATED_KEY, now);
  setKey(WORKFLOWS_REPAIRED_V1_KEY, now);
  return migrated;
}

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

import {
  defaultSettingsForTrigger,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "./model";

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
  const isAppointment = key === "appointment_confirmed" || key === "appointment_reminder";
  if (m.channel === "whatsapp") {
    return {
      id: `mig_${key}_msg_${idx}`,
      type: "send_whatsapp",
      label: `WhatsApp #${idx + 1}`,
      config: {
        message: m.template,
        fallbackToEmail: isCallBooked || isAppointment,
        fallbackSubject: m.subject || "Message from {{business_name}}",
        respectSendingHours: !isAppointment,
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

function buildStepsForLegacyTrigger(
  key: string,
  messages: LegacyMessage[],
  finish: { column: string; afterMs: number } | null,
): WorkflowStep[] {
  const steps: WorkflowStep[] = [];
  const isBeforeEvent = key === "lead_call_booked" || key === "appointment_reminder";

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
            respectSendingHours: key === "lead_call_booked",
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
  } else if (key === "appointment_confirmed" || key === "appointment_reminder") {
    settings.respectSendingHours = false;
    settings.stopOnNoShow = true;
    settings.reentryPolicy = "allow";
  }

  return { triggerType, triggerConfig, settings };
}

/**
 * Idempotently migrates all active legacy TRIGGER_CATALOG entries into the
 * unified `workflows` table (once per tenant). Safe to call on every page load:
 * skips any trigger that already has a migrated workflow row, and never touches
 * workflows the user has created or edited.
 */
export function ensureLegacyAutomationsMigrated(): number {
  const existingKeys = new Set(
    db
      .select({ key: schema.workflows.legacyTriggerKey })
      .from(schema.workflows)
      .all()
      .map((r) => r.key)
      .filter((k): k is string => Boolean(k)),
  );

  // If this tenant already migrated at least once, do not re-seed triggers a user deliberately deleted.
  const anyWorkflow = db.select({ id: schema.workflows.id }).from(schema.workflows).limit(1).get();
  if (anyWorkflow && existingKeys.size > 0) return 0;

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

  return migrated;
}

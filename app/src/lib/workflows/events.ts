import "server-only";

import { and, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { columnMatches } from "@/lib/leadFlows/flowModel";
import { flowTenant } from "@/lib/leadFlows/tenant";
import type { StageRecord } from "@/lib/pipeline/roles";

import {
  currentWorkflowDepth,
  startWorkflowRun,
  stopWorkflowRunsForContact,
  type WorkflowRunContextData,
} from "./engine";
import { type WorkflowDefinition, type WorkflowTriggerType } from "./model";
import { rowToWorkflow } from "./store";

export interface WorkflowEvent {
  type: WorkflowTriggerType;
  leadId?: number | null;
  clientId?: number | null;
  /** Optional entity key for deduplication / cancellation (e.g. "appointment:42"). */
  entityKey?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  source?: string | null;
  campaign?: string | null;
  /** True for enquiries/follow-up imports that should match new_lead "website_or_facebook". */
  isEnquiry?: boolean;
  stage?: Pick<StageRecord, "id" | "role" | "systemKey"> | null;
  channel?: string | null;
  tagSlug?: string | null;
  therapyIds?: number[];
  offerId?: number | null;
  planKind?: "workout" | "nutrition" | null;
  formSlug?: string | null;
  workflowId?: number | null;
  context?: WorkflowRunContextData;
  now?: number;
}

const ENQUIRY_SOURCES = new Set([
  "website",
  "facebook",
  "form",
  "meta",
  "messenger",
  "instagram",
  "inbound_integration",
]);

function matchesTriggerConfig(wf: WorkflowDefinition, ev: WorkflowEvent): boolean {
  const cfg = wf.triggerConfig ?? {};
  switch (ev.type) {
    case "lead.created": {
      const srcFilter = (cfg.source ?? "").trim().toLowerCase();
      const actualSrc = (ev.source ?? "").trim().toLowerCase();
      if (srcFilter && srcFilter !== "any") {
        if (srcFilter === "website_or_facebook") {
          if (!ENQUIRY_SOURCES.has(actualSrc) && !ev.isEnquiry) return false;
        } else if (srcFilter === "enquiry_or_campaign") {
          if (!ENQUIRY_SOURCES.has(actualSrc) && !ev.isEnquiry && !(ev.campaign ?? "").trim()) return false;
        } else if (actualSrc !== srcFilter) {
          return false;
        }
      }
      const campFilter = (cfg.campaignContains ?? "").trim().toLowerCase();
      if (campFilter && !(ev.campaign ?? "").toLowerCase().includes(campFilter)) {
        return false;
      }
      return true;
    }

    case "lead.stage_changed": {
      const stageRef = (cfg.stageRef ?? "").trim();
      if (!stageRef) return true; // any stage
      if (!ev.stage) return false;
      return columnMatches(stageRef, ev.stage);
    }

    case "lead.replied": {
      const ch = (cfg.channel ?? "").trim().toLowerCase();
      if (ch && ch !== "any" && (ev.channel ?? "").trim().toLowerCase() !== ch) return false;
      return true;
    }

    case "lead.tag_added": {
      const slug = (cfg.tagSlug ?? "").trim().toLowerCase();
      if (slug && (ev.tagSlug ?? "").trim().toLowerCase() !== slug) return false;
      return true;
    }

    case "form.submitted": {
      const wanted = (cfg.formSlug ?? "").trim().toLowerCase();
      if (wanted && wanted !== "any" && (ev.formSlug ?? "").trim().toLowerCase() !== wanted) return false;
      return true;
    }

    case "appointment.booked":
    case "appointment.rescheduled":
    case "appointment.cancelled":
    case "appointment.completed":
    case "appointment.no_show":
    case "class.booked":
    case "class.cancelled":
    case "class.no_show": {
      if (cfg.therapyId != null) {
        if (!ev.therapyIds || !ev.therapyIds.includes(cfg.therapyId)) return false;
      }
      return true;
    }

    case "offer.purchased":
    case "checkout.abandoned": {
      if (cfg.offerId != null && ev.offerId !== cfg.offerId) return false;
      return true;
    }

    case "client.plan_assigned": {
      if (cfg.planKind && cfg.planKind !== "any" && ev.planKind !== cfg.planKind) return false;
      return true;
    }

    case "webhook.received": {
      return ev.workflowId != null && wf.id === ev.workflowId;
    }

    default:
      return true;
  }
}

function preferClientContactType(triggerType: WorkflowTriggerType): boolean {
  return (
    triggerType.startsWith("appointment.") ||
    triggerType.startsWith("client.") ||
    triggerType.startsWith("class.") ||
    triggerType.startsWith("membership.") ||
    triggerType === "payment.failed"
  );
}

/**
 * Single event bus for all Adonis workflows. Captures the ambient tenant ID
 * synchronously before any `await` so fire-and-forget callers inside HTTP routes
 * never lose tenant context after Next.js tears down `cookies()`.
 * Fail-soft: never throws to callers.
 */
export async function emitWorkflowEvent(ev: WorkflowEvent): Promise<number[]> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return [];

  return runWithTenant(tenantId, async () => {
    try {
      // 1. Apply auto-stop rules on existing active runs BEFORE starting new ones
      if (ev.type === "lead.replied") {
        stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnReply", "Contact replied");
      } else if (ev.type === "appointment.booked" || ev.type === "lead.call_booked") {
        stopWorkflowRunsForContact(
          { leadId: ev.leadId, clientId: ev.clientId },
          "stopOnBooked",
          ev.type === "lead.call_booked" ? "Call booked" : "Booked an appointment",
        );
      } else if (ev.type === "offer.purchased") {
        stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnPurchased", "Completed a purchase");
      } else if (ev.type === "appointment.no_show" || ev.type === "class.no_show") {
        stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnNoShow", "Marked no-show");
      } else if (ev.type === "lead.stage_changed" && ev.stage) {
        if (ev.stage.role === "booked") {
          stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnBooked", "Moved to booked stage");
        } else if (ev.stage.role === "lost") {
          stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnLost", "Marked lost");
        } else if (ev.stage.role === "no_show") {
          stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnNoShow", "Marked no-show");
        } else if (ev.stage.role === "won" || ev.stage.role === "repeat") {
          stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnPurchased", "Won / purchased");
        }
      }

      // 2. Find matching active workflows
      const rows =
        ev.workflowId != null
          ? db
              .select()
              .from(schema.workflows)
              .where(and(eq(schema.workflows.id, ev.workflowId), eq(schema.workflows.status, "active")))
              .all()
          : db
              .select()
              .from(schema.workflows)
              .where(and(eq(schema.workflows.triggerType, ev.type), eq(schema.workflows.status, "active")))
              .all();

      if (rows.length === 0) return [];

      const contactType: "lead" | "client" | "external" = preferClientContactType(ev.type)
        ? ev.clientId != null
          ? "client"
          : ev.leadId != null
            ? "lead"
            : "external"
        : ev.leadId != null
          ? "lead"
          : ev.clientId != null
            ? "client"
            : "external";

      const startedRunIds: number[] = [];
      const depth = currentWorkflowDepth();

      const mergedContext: WorkflowRunContextData = {
        ...(ev.context ?? {}),
        depth,
        ...(ev.channel != null && ev.context?.replyChannel == null ? { replyChannel: ev.channel } : {}),
        ...(ev.tagSlug != null && ev.context?.tagSlug == null ? { tagSlug: ev.tagSlug } : {}),
        ...(ev.planKind != null && ev.context?.planKind == null ? { planKind: ev.planKind } : {}),
        ...(ev.formSlug != null && ev.context?.formSlug == null ? { formSlug: ev.formSlug } : {}),
      };

      for (const row of rows) {
        const wf = rowToWorkflow(row);
        if (!matchesTriggerConfig(wf, ev)) continue;
        const res = await startWorkflowRun(wf, {
          contactType,
          leadId: ev.leadId ?? null,
          clientId: ev.clientId ?? null,
          entityKey: ev.entityKey ?? null,
          contactName: ev.contactName ?? null,
          contactEmail: ev.contactEmail ?? null,
          contactPhone: ev.contactPhone ?? null,
          triggerEvent: ev.type,
          context: mergedContext,
          now: ev.now,
        });
        if (res.runId != null) startedRunIds.push(res.runId);
      }

      return startedRunIds;
    } catch (err) {
      console.error(`[workflows] emitWorkflowEvent(${ev.type}) failed:`, err);
      return [];
    }
  });
}

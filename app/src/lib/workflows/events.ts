import "server-only";

import { and, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { columnMatches } from "@/lib/leadFlows/flowModel";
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
  source?: string | null;
  campaign?: string | null;
  stage?: Pick<StageRecord, "id" | "role" | "systemKey"> | null;
  channel?: string | null;
  tagSlug?: string | null;
  therapyIds?: number[];
  offerId?: number | null;
  planKind?: "workout" | "nutrition" | null;
  workflowId?: number | null;
  context?: WorkflowRunContextData;
  now?: number;
}

function matchesTriggerConfig(wf: WorkflowDefinition, ev: WorkflowEvent): boolean {
  const cfg = wf.triggerConfig ?? {};
  switch (ev.type) {
    case "lead.created": {
      const srcFilter = (cfg.source ?? "").trim().toLowerCase();
      const actualSrc = (ev.source ?? "").trim().toLowerCase();
      if (srcFilter && srcFilter !== "any") {
        if (srcFilter === "website_or_facebook") {
          if (!["website", "facebook", "form"].includes(actualSrc)) return false;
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

    case "appointment.booked":
    case "appointment.cancelled":
    case "appointment.completed":
    case "appointment.no_show": {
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

/**
 * Single event bus for all Adonis workflows. Fail-soft: never throws to callers
 * (leads, appointments, payments, inbox) so business actions never fail because
 * of an automation error.
 */
export async function emitWorkflowEvent(ev: WorkflowEvent): Promise<number[]> {
  try {
    // 1. Apply auto-stop rules on existing active runs BEFORE starting new ones
    if (ev.type === "lead.replied") {
      stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnReply", "Contact replied");
    } else if (ev.type === "appointment.booked") {
      stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnBooked", "Booked an appointment");
    } else if (ev.type === "offer.purchased") {
      stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnPurchased", "Completed a purchase");
    } else if (ev.type === "appointment.no_show") {
      stopWorkflowRunsForContact({ leadId: ev.leadId, clientId: ev.clientId }, "stopOnNoShow", "Marked no-show");
    } else if (ev.type === "lead.stage_changed" && ev.stage) {
      if (ev.stage.role === "booked") {
        stopWorkflowRunsForContact({ leadId: ev.leadId }, "stopOnBooked", "Moved to booked stage");
      } else if (ev.stage.role === "lost") {
        stopWorkflowRunsForContact({ leadId: ev.leadId }, "stopOnLost", "Marked lost");
      } else if (ev.stage.role === "no_show") {
        stopWorkflowRunsForContact({ leadId: ev.leadId }, "stopOnNoShow", "Marked no-show");
      } else if (ev.stage.role === "won" || ev.stage.role === "repeat") {
        stopWorkflowRunsForContact({ leadId: ev.leadId }, "stopOnPurchased", "Won / purchased");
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

    const contactType: "lead" | "client" | "external" =
      ev.leadId != null ? "lead" : ev.clientId != null ? "client" : "external";

    const startedRunIds: number[] = [];
    const depth = currentWorkflowDepth();

    for (const row of rows) {
      const wf = rowToWorkflow(row);
      if (!matchesTriggerConfig(wf, ev)) continue;
      const res = await startWorkflowRun(wf, {
        contactType,
        leadId: ev.leadId ?? null,
        clientId: ev.clientId ?? null,
        triggerEvent: ev.type,
        context: { ...(ev.context ?? {}), depth },
        now: ev.now,
      });
      if (res.runId != null) startedRunIds.push(res.runId);
    }

    return startedRunIds;
  } catch (err) {
    console.error(`[workflows] emitWorkflowEvent(${ev.type}) failed:`, err);
    return [];
  }
}

import type { TenantDb } from "@/lib/db/tenant";
import type { StageRecord, StageRole } from "./roles";

/** Canonical actor recorded on lead_stage_events and pipeline.stage activity entries. */
export type StageActor = "user" | "agent" | "automation" | "system";

/** Accepts TenantDb or a Drizzle SQLite transaction handle. */
export type PipelineDb = Pick<TenantDb, "select" | "insert" | "update" | "delete" | "transaction">;

export interface PipelineRecord {
  id: number;
  name: string;
  campaignId: number | null;
  isDefault: boolean;
}

export interface LeadReply {
  text: string;
  messageId?: number;
  /** Which table messageId lives in (a lead's reply may be stored on its linked client). */
  messageOwner?: "lead" | "client";
  channel?: string;
}

export type CrmMilestoneRole = "booked" | "attended" | "won" | "repeat";

export interface CrmStageAdapter {
  notifyLead(input: {
    conn: PipelineDb;
    tenantId: number | null;
    leadId: number;
    stage: { role?: StageRole | null; name?: string | null } | null | undefined;
    at?: number;
  }): void;
  notifyClientMilestone(input: {
    conn: PipelineDb;
    tenantId: number | null;
    clientId: number;
    role: CrmMilestoneRole;
    forLeadId?: number;
    at?: number;
  }): void;
}

export interface AutomationStageAdapter {
  onStageEntered(input: {
    tenantId: number | null;
    leadId: number;
    fromStage: StageRecord | null;
    toStage: StageRecord;
    actor: StageActor;
    startFlow: boolean;
    reenter: boolean;
    reason?: string | null;
  }): void;
  stopLeadSequences(input: {
    tenantId: number | null;
    leadId: number;
    reason: string;
    scope: "all" | "purchased" | "thinking_only";
  }): void;
  onLeadReplied(input: {
    tenantId: number | null;
    leadId: number;
    inThinkingStage: boolean;
    reply?: LeadReply;
  }): { awaitingTriage: boolean };
  takeThinkingReplyCheck(input: {
    leadId: number;
    messageId: number;
    messageOwner: "lead" | "client";
  }): { text: string } | null;
  queueThinkingNurtureMove(leadId: number): void;
  alertHotLead(leadId: number, replyText: string | null): void;
}

export interface PipelineActivityEvent {
  conn: PipelineDb;
  type: "pipeline.stage";
  message: string;
  actor: StageActor;
  leadId: number;
  clientId?: number | null;
  pipelineId?: number | null;
  fromStageId?: number | null;
  fromStageName?: string | null;
  toStageId?: number | null;
  toStageName?: string | null;
  reason?: string | null;
  detail?: string | null;
  source?: string | null;
  at?: number;
}

export interface PipelineActivityAdapter {
  record(event: PipelineActivityEvent): void;
}

export interface PipelinePorts {
  db?: PipelineDb | (() => PipelineDb);
  tenantId?: number | null | (() => number | null);
  clock?: () => number;
  crmStage?: CrmStageAdapter;
  automation?: AutomationStageAdapter;
  activity?: PipelineActivityAdapter;
  /**
   * Optional collector for callers running inside an outer SQLite transaction
   * (such as GoHighLevel import) that flush post-commit effects after commit.
   */
  deferEffects?: Array<() => void>;
}

import type {
  OutreachCallStatus,
  OutreachCampaignStatus,
  OutreachMessageStatus,
  OutreachProspectStatus,
  OutreachSuppressionReason,
} from "./store";

/**
 * Single canonical state machine for Corporate Outreach prospects, messages,
 * and campaigns. Every store guard, workflow, runner, enricher, and drafter
 * reads its transition and eligibility rules from here.
 */

/**
 * Prospect statuses indicating the prospect has already been contacted or
 * reached a final disposition. Protects channel, email override, enrichment
 * overwrite, and cross-campaign prior-contact detection.
 */
export const CONTACTED_OR_TERMINAL_STATUSES = [
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
] as const satisfies readonly OutreachProspectStatus[];

const CONTACTED_OR_TERMINAL_SET = new Set<string>(CONTACTED_OR_TERMINAL_STATUSES);

/** Terminal dispositions that must never be overwritten to "unsubscribed". */
export const TERMINAL_PROSPECT_STATUSES = [
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
] as const satisfies readonly OutreachProspectStatus[];

const TERMINAL_PROSPECT_SET = new Set<string>(TERMINAL_PROSPECT_STATUSES);

/**
 * Prospect statuses where email sequence mutations (editing drafts, approving,
 * or dispatching queued steps) are blocked and queued steps should be cancelled.
 */
export const EMAIL_SEQUENCE_BLOCKED_STATUSES = [
  "skipped",
  "call_list",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
] as const satisfies readonly OutreachProspectStatus[];

const EMAIL_SEQUENCE_BLOCKED_SET = new Set<string>(
  EMAIL_SEQUENCE_BLOCKED_STATUSES,
);

/** Prospect statuses eligible to be skipped (cancelling pending messages). */
export const SKIPPABLE_PROSPECT_STATUSES = [
  "discovered",
  "selected",
  "drafted",
  "approved",
  "call_list",
] as const satisfies readonly OutreachProspectStatus[];

const SKIPPABLE_PROSPECT_SET = new Set<string>(SKIPPABLE_PROSPECT_STATUSES);

/**
 * Prospect statuses eligible to be selected for email outreach.
 * Policy (Q4=A): "skipped" prospects must be restored explicitly first.
 */
export const SELECTABLE_PROSPECT_STATUSES = [
  "discovered",
] as const satisfies readonly OutreachProspectStatus[];

const SELECTABLE_PROSPECT_SET = new Set<string>(SELECTABLE_PROSPECT_STATUSES);

/** Initial pre-draft statuses where website enrichment may adjust channel/status. */
export const INITIAL_ENRICHABLE_PROSPECT_STATUSES = [
  "discovered",
  "selected",
  "call_list",
] as const satisfies readonly OutreachProspectStatus[];

const INITIAL_ENRICHABLE_SET = new Set<string>(
  INITIAL_ENRICHABLE_PROSPECT_STATUSES,
);

/** Prospect statuses eligible for the outbound runner to dispatch queued emails. */
export const SEND_ELIGIBLE_PROSPECT_STATUSES = [
  "approved",
  "sending",
  "sent",
] as const satisfies readonly OutreachProspectStatus[];

const SEND_ELIGIBLE_SET = new Set<string>(SEND_ELIGIBLE_PROSPECT_STATUSES);

/**
 * Prospect statuses eligible for fresh batch drafting (never includes "skipped").
 */
export const BATCH_FRESH_DRAFT_STATUSES = [
  "discovered",
  "selected",
] as const satisfies readonly OutreachProspectStatus[];

/**
 * Prospect statuses eligible for batch force-redraft (never includes "approved"
 * or "skipped").
 */
export const BATCH_FORCE_REDRAFT_STATUSES = [
  "discovered",
  "selected",
  "drafted",
] as const satisfies readonly OutreachProspectStatus[];

/**
 * Prospect statuses eligible for explicit single-prospect draft / regeneration
 * (never includes "skipped", "call_list", or contacted/terminal states).
 */
export const SINGLE_DRAFTABLE_PROSPECT_STATUSES = [
  "discovered",
  "selected",
  "drafted",
  "approved",
] as const satisfies readonly OutreachProspectStatus[];

/** Unsent message statuses that can be edited or cancelled. */
export const PENDING_MESSAGE_STATUSES = [
  "draft",
  "approved",
  "queued",
] as const satisfies readonly OutreachMessageStatus[];

const PENDING_MESSAGE_SET = new Set<string>(PENDING_MESSAGE_STATUSES);

export const VALID_CAMPAIGN_STATUSES = [
  "draft",
  "active",
  "paused",
  "complete",
] as const satisfies readonly OutreachCampaignStatus[];

const VALID_CAMPAIGN_STATUS_SET = new Set<string>(VALID_CAMPAIGN_STATUSES);

export const SETTABLE_CAMPAIGN_SENDING_STATUSES = [
  "active",
  "paused",
  "complete",
] as const satisfies readonly OutreachCampaignStatus[];

const SETTABLE_CAMPAIGN_SENDING_STATUS_SET = new Set<string>(
  SETTABLE_CAMPAIGN_SENDING_STATUSES,
);

export const VALID_CALL_STATUSES = [
  "to_call",
  "left_message",
  "spoke",
  "interested",
  "not_interested",
] as const satisfies readonly OutreachCallStatus[];

const VALID_CALL_STATUS_SET = new Set<string>(VALID_CALL_STATUSES);

export const VALID_SUPPRESSION_REASONS = [
  "unsubscribed",
  "replied_no",
  "bounced",
  "manual",
] as const satisfies readonly OutreachSuppressionReason[];

const VALID_SUPPRESSION_REASON_SET = new Set<string>(VALID_SUPPRESSION_REASONS);

// ── Predicates & Transition Guards ─────────────────────────────────────────

export function isContactedOrTerminalStatus(status: string): boolean {
  return CONTACTED_OR_TERMINAL_SET.has(status);
}

export function isTerminalProspectStatus(status: string): boolean {
  return TERMINAL_PROSPECT_SET.has(status);
}

export function isEmailSequenceBlockedStatus(status: string): boolean {
  return EMAIL_SEQUENCE_BLOCKED_SET.has(status);
}

export function isInitialEnrichableProspectStatus(status: string): boolean {
  return INITIAL_ENRICHABLE_SET.has(status);
}

export function isPendingMessageStatus(status: string): boolean {
  return PENDING_MESSAGE_SET.has(status);
}

export function canSelectProspect(status: string): boolean {
  return SELECTABLE_PROSPECT_SET.has(status);
}

export function canSkipProspect(status: string): boolean {
  return SKIPPABLE_PROSPECT_SET.has(status);
}

export function canRestoreProspect(status: string): boolean {
  return status === "skipped";
}

export function canChangeProspectChannel(status: string): boolean {
  return !CONTACTED_OR_TERMINAL_SET.has(status);
}

export function canOverrideProspectEmail(prospect: {
  status: string;
  lastContactedAt: number | null;
}): boolean {
  return (
    !CONTACTED_OR_TERMINAL_SET.has(prospect.status) &&
    prospect.lastContactedAt == null
  );
}

/**
 * Policy (Q4=A): "skipped" prospects are NEVER draftable or redraftable until
 * explicitly restored via the restore workflow. "call_list" and contacted or
 * terminal prospects are likewise rejected.
 */
export function canDraftProspect(
  status: string,
  opts?: { allowDrafted?: boolean; allowApproved?: boolean },
): boolean {
  if (status === "discovered" || status === "selected") return true;
  if (opts?.allowDrafted && status === "drafted") return true;
  if (opts?.allowApproved && status === "approved") return true;
  return false;
}

export function canApproveProspectStatus(status: string): boolean {
  return !EMAIL_SEQUENCE_BLOCKED_SET.has(status);
}

export function canEditDraftMessage(
  prospectStatus: string,
  messageStatus: string,
): boolean {
  return (
    !EMAIL_SEQUENCE_BLOCKED_SET.has(prospectStatus) &&
    PENDING_MESSAGE_SET.has(messageStatus)
  );
}

export function canSendToProspect(status: string): boolean {
  return SEND_ELIGIBLE_SET.has(status);
}

export function shouldCancelQueuedForProspect(status: string): boolean {
  return EMAIL_SEQUENCE_BLOCKED_SET.has(status);
}

export function isValidCampaignStatus(
  status: string,
): status is OutreachCampaignStatus {
  return VALID_CAMPAIGN_STATUS_SET.has(status);
}

export function isSettableCampaignSendingStatus(
  status: string,
): status is OutreachCampaignStatus {
  return SETTABLE_CAMPAIGN_SENDING_STATUS_SET.has(status);
}

export function isValidCallStatus(status: string): status is OutreachCallStatus {
  return VALID_CALL_STATUS_SET.has(status);
}

export function isValidSuppressionReason(
  reason: string,
): reason is OutreachSuppressionReason {
  return VALID_SUPPRESSION_REASON_SET.has(reason);
}

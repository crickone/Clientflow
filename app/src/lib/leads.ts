import "server-only";
import { and, desc, eq, gte, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { activityLog, leadMessages, leadSourceRefs, leads, pipelineStages, type Lead, type LeadMessage } from "./db/schema";
import type { MessageMedia } from "./inbox/mediaModel";
import { normalizePhone } from "./whatsapp/phone";
import { splitFullName } from "./humanName";
import { listStages, resolveEntryStageId, resolveStageIdByRole } from "./pipeline/stageRepo";
import { recordStageEvent, type StageActor } from "./pipeline/stageEvents";
import { defaultPipelineId, getPipeline } from "./pipeline/pipelineRepo";
import { enrolLeadInNurture, enrolLeadInSequence, sequenceEnabled } from "./automations/nurture";
import { emitWorkflowEvent } from "./workflows/events";
import { stopLeadSequenceWorkflowRuns } from "./workflows/engine";
import { getCurrentTenantDb } from "./db/tenant";
import { getCallFlow } from "./voice/flow";
import { enqueueCall } from "./voice/queue";
import { WON_ROLES, type StageRecord, type StageRole } from "./pipeline/roles";
import { firstContactTimes, isBeforeFigures, leadFiguresSince } from "./firstContact";
import { notifyNewLead } from "./notifications/notify";
import { setLeadMarketingConsent } from "./leadFlows/consent";
import { defaultAssigneeForNewLead } from "./leadFlows/assignment";
import { alertNewLead } from "./leadFlows/alerts";
import type { ConsentSource } from "./leadFlows/consentModel";
import { currentStageRecord, stageColumns, writeStageId } from "./pipeline/stage";
import { notifyCrmStage } from "./pipeline/crmStage";
import { logActivity } from "./queries";
import { emailKey, findSamePerson, firstNamesCompatible, phoneTail, type PersonKeys } from "./people/samePersonModel";
import { DM_LEAD_SOURCES, SAME_ENQUIRY_WINDOW_MS } from "./leads/sameEnquiryModel";
import { enquirySourceLabel, isContactDerivedRef, isPairedReenquiry, isParkedColumn, reenquiryMove } from "./leads/reenquiryModel";
import { stopFlows } from "./leadFlows/runs";
import { applyColumnEntry } from "./leadFlows/columnEntry";
import { LEAD_IMPORT_SOURCE } from "./leadImport";

export type LeadStatus = "new" | "contacted" | "replied" | "booked" | "lost";

import { parseArrival, pickBetterArrival, type Arrival } from "@/lib/arrival";

export interface NormalizedLeadInput {
  source?: string;
  sourceLeadId?: string | null;
  campaign?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  therapyInterest?: string | null;
  /** They agreed to marketing on the form or in the integration that sent them; how. Omitted = not asked. */
  marketingConsent?: ConsentSource | null;
  notes?: string | null;
  rawPayload?: unknown;
  /** How they arrived the visit they got in touch (lib/arrival.ts). Kept on create only. */
  arrival?: Arrival | null;
  /** The board the lead enters. Omitted = the default pipeline. */
  pipelineId?: number | null;
  /** Who created the lead, for the stage history. Omitted = system. */
  actor?: StageActor;
  /**
   * Only in the Inbox: a direct message from someone new. Stored off the
   * board, with no stage, no follow-ups, no call and no new-lead alert, until
   * someone adds them as a lead (addToPipeline).
   */
  inboxOnly?: boolean;
}

/**
 * A row of a lead-list import (lib/leads/intake.ts importedEnquiry). Its
 * source is always LEAD_IMPORT_SOURCE.
 */
export interface ImportedLeadInput {
  campaign?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  therapyInterest?: string | null;
  notes?: string | null;
  /** When the lead was first added (the list's Date added). New leads only. */
  createdAt?: Date | null;
  /** The client this person already is (lib/people same-person rule). Set on a new lead, or on a lead with none. */
  clientId?: number | null;
  actor?: StageActor;
}

/**
 * How a lead-list import places its rows:
 *  - The same person already a lead (`findLead`, the import's own index,
 *    loaded once: lib/people personIndex, the same rule as
 *    findSamePersonLead): their empty fields are filled and nothing else
 *    happens (the card stays where it is, nothing is noted, sent or
 *    announced). An Inbox-only conversation goes on the board in the chosen
 *    column, as a new lead would.
 *  - A new lead: in `place` (the board and column, looked up once for the
 *    whole file, importPlacement), with no new-lead alerts. No follow-ups,
 *    call or sequence unless `followUps`; with it, the lead starts what a
 *    new lead in that column starts.
 * Without `followUps` a lead it puts on the board is marked import_quiet
 * (never "waiting", lib/firstContact).
 */
export interface ImportBulk {
  followUps: boolean;
  place: ImportPlacement;
  findLead: (want: PersonKeys) => Lead | undefined;
}

/** Where a lead-list import puts its leads, looked up once per import (importPlacement). */
export interface ImportPlacement {
  pipelineId: number;
  /** The chosen column. */
  stage: StageRecord;
  /** The board's entry column: follow-ups there are the new-lead ones. */
  entryStageId: number | null;
  /** The default assignee for a new lead (lib/leadFlows/assignment). */
  assigneeId: number | null;
}

/** The board and column for an import, or null when there is no such board or the column is not on it. */
export function importPlacement(pipelineId: number, stageId: number): ImportPlacement | null {
  if (!getPipeline(pipelineId)) return null;
  const stage = listStages(pipelineId).find((s) => s.id === stageId);
  if (!stage) return null;
  return { pipelineId, stage, entryStageId: resolveEntryStageId(pipelineId), assigneeId: defaultAssigneeForNewLead() };
}

export interface UpsertLeadResult {
  lead: Lead;
  /** A new lead was inserted (and welcomed). */
  created: boolean;
  /**
   * The same person was already a lead and their card was put back in play:
   * onto the board from the Inbox, or moved to the entry column of the new
   * enquiry's board. upsertLead has already sent the new-enquiry alerts and
   * started the entry column's flow; a caller treats it as a new enquiry for
   * its own extras (a sequence of its own, a Messenger join), never welcoming
   * it a second time.
   */
  reopened: boolean;
  /** An existing lead was reused because it is the same person (lib/people/samePersonModel). */
  samePerson: boolean;
  /** A bulk import's same-person match: something was filled in on it. */
  filled?: boolean;
}

/**
 * The lead store's create-or-reopen step for one enquiry. App code reaches it
 * through Enquiry intake (lib/leads/intake.ts enquiryArrived), which decides
 * the source, board and everything around it; tests use it to make a lead.
 *
 * Idempotent: if `(source, sourceLeadId)` already exists (on the lead, or as
 * an earlier enquiry of it in lead_source_refs) we don't create a duplicate —
 * we just return the existing one. This is what makes the same Zapier event
 * firing twice a no-op.
 *
 * Then one card per person: when an existing lead (Inbox-only ones too) is
 * the same person (same email or phone AND a compatible first name, see
 * lib/people/samePersonModel.ts), that lead is reused instead of a second
 * one being inserted (reuseSamePersonLead). Someone else sharing the email
 * or phone (a partner, a family member) gets their own lead.
 *
 * `skipRecentDmLeads`: a lead ad's own Messenger copy from the last 24 hours
 * is not reused here, because intake joins it the other way round right
 * after (lib/leads/mergeDmLead.ts joinRecentDmLead keeps the form lead).
 */
export function upsertLead(input: NormalizedLeadInput, opts: { skipRecentDmLeads?: boolean } = {}): UpsertLeadResult {
  const source = input.source?.trim() || "manual";
  const sourceLeadId = input.sourceLeadId?.trim() || null;
  const { firstName, lastName } = namesOf(input);

  if (sourceLeadId) {
    const existing = leadForSourceId(source, sourceLeadId, firstName);
    if (existing) {
      if (input.marketingConsent && existing.marketingConsentAt == null) recordIntakeConsent(existing.id, input.marketingConsent, { liftUnsubscribe: false });
      return { lead: existing, created: false, reopened: false, samePerson: false };
    }
  }

  // A lead lands on the board it was asked for (a campaign's own pipeline,
  // from its landing page) or on the default board. An id that names no
  // board falls back to the default rather than stranding the lead on a
  // board that does not exist.
  const requestedPipeline = input.pipelineId ?? null;
  const boardAsked = requestedPipeline != null && getPipeline(requestedPipeline) != null;
  const pipelineId = boardAsked ? requestedPipeline : defaultPipelineId();

  // The same person already a lead: their card, never a second one.
  const same = findSamePersonLead({ firstName, email: input.email, phone: input.phone }, { skipRecentDmLeads: opts.skipRecentDmLeads === true });
  if (same) return reuseSamePersonLead(same, input, { source, sourceLeadId, firstName, lastName, pipelineId, boardAsked });

  const stage = input.inboxOnly ? null : entryStage(pipelineId);
  const lead = insertLead({
    source,
    sourceLeadId,
    campaign: nz(input.campaign),
    firstName: nz(firstName),
    lastName: nz(lastName),
    email: nz(input.email),
    phone: nz(input.phone),
    therapyInterest: nz(input.therapyInterest),
    notes: nz(input.notes),
    rawPayload: input.rawPayload ? JSON.stringify(input.rawPayload) : null,
    arrival: input.arrival ? JSON.stringify(input.arrival) : null,
    assignedUserId: input.inboxOnly ? null : defaultAssigneeForNewLead(),
    pipelineId,
    ...(stage ? { stageId: stage.id } : {}),
    inboxOnly: input.inboxOnly === true,
  });
  const consentSource: ConsentSource | null =
    input.marketingConsent !== undefined
      ? input.marketingConsent
      : input.inboxOnly
        ? null
        : source === "manual"
          ? "staff"
          : source === "api"
            ? "api"
            : "form";
  if (consentSource) recordIntakeConsent(lead.id, consentSource, { liftUnsubscribe: false });
  if (!lead.inboxOnly) {
    welcomeLead(lead, input.actor);
    // A lead-ads lead's first column is its first conversion-lead stage (pipeline/crmStage.ts).
    notifyCrmStage(lead.id, stage);
  }
  return { lead, created: true, reopened: false, samePerson: false };
}

export interface VoucherSaleLeadInput {
  orderId: number;
  pipelineId: number;
  campaign: string;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  clientId?: number | null;
  notes?: string | null;
  arrival?: Arrival | null;
  createdAt?: Date | null;
}

/**
 * Place a paid online gift voucher buyer quietly into a campaign board's Sale
 * (won) column. Never fires new-lead welcome flows, call flows, or duplicate
 * new-lead alerts, and marks new cards `importQuiet` so they never show up as
 * uncontacted enquiries waiting on SLA.
 */
export function upsertVoucherSaleLead(input: VoucherSaleLeadInput): UpsertLeadResult {
  const source = "voucher";
  const sourceLeadId = `voucher:${input.orderId}`;
  const { firstName, lastName } = namesOf({ fullName: input.fullName });

  const existingById = leadForSourceId(source, sourceLeadId, firstName);
  if (existingById) {
    return { lead: existingById, created: false, reopened: false, samePerson: false };
  }

  const pipelineId = getPipeline(input.pipelineId) ? input.pipelineId : defaultPipelineId();
  const stages = listStages(pipelineId);
  const wonStageId = resolveStageIdByRole("won", pipelineId) ?? resolveEntryStageId(pipelineId);
  const wonStage = stages.find((s) => s.id === wonStageId);
  const note = nz(input.notes);

  const same = findSamePersonLead({ firstName, email: input.email, phone: input.phone });
  if (same) {
    const id = same.id;
    fillLeadContact(id, { firstName: nz(firstName), lastName: nz(lastName), email: nz(input.email), phone: nz(input.phone) });
    const patch: Partial<typeof leads.$inferInsert> = {};
    if (same.clientId == null && input.clientId != null) patch.clientId = input.clientId;
    if (input.arrival) {
      const better = pickBetterArrival(parseArrival(same.arrival), input.arrival);
      const nextJson = better ? JSON.stringify(better) : null;
      if (nextJson && nextJson !== same.arrival) patch.arrival = nextJson;
    }
    if (Object.keys(patch).length) {
      db.update(leads).set({ ...patch, updatedAt: new Date() }).where(eq(leads.id, id)).run();
    }
    if (note) appendLeadNotes(id, note);
    if (same.source !== "checkout") recordSourceRef(source, sourceLeadId, id);

    const curStage = currentStageRecord(id);
    const onThisBoard = same.pipelineId === pipelineId;
    const canMoveFromOtherBoard = !onThisBoard && (same.inboxOnly || curStage == null || isParkedColumn(curStage, { forCampaign: true }));
    const alreadyWonHere = onThisBoard && !same.inboxOnly && curStage?.role != null && WON_ROLES.has(curStage.role);

    if ((onThisBoard || canMoveFromOtherBoard) && wonStageId != null && !alreadyWonHere) {
      stopFlows(id, "voucher sale", "all");
      try {
        stopLeadSequenceWorkflowRuns(id, "Voucher sale");
      } catch (err) {
        console.error(`[leads] could not stop workflow runs on voucher sale for lead #${id}:`, err);
      }
      const fromStageId = same.inboxOnly ? null : same.stageId;
      db.update(leads)
        .set({
          inboxOnly: false,
          pipelineId,
          campaign: nz(input.campaign) ?? same.campaign,
          ...(same.source === "checkout" ? { source, sourceLeadId } : {}),
          assignedUserId: same.assignedUserId ?? defaultAssigneeForNewLead(),
          ...stageColumns(wonStageId, wonStage),
          ...(same.status === "lost" ? { status: "new" as const } : {}),
          importQuiet: true,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, id))
        .run();
      recordStageEvent(db, { leadId: id, pipelineId, fromStageId, toStageId: wonStageId, actor: "system" });
      if (wonStage) notifyCrmStage(id, wonStage);
      void logActivity("pipeline.stage", `Bought a gift voucher online: moved to ${wonStage?.name ?? "Sale"}`, { leadId: id });
    } else if (same.source === "checkout") {
      recordSourceRef(source, sourceLeadId, id);
    }
    return { lead: getLead(id) ?? same, created: false, reopened: false, samePerson: true };
  }

  const lead = insertLead({
    source,
    sourceLeadId,
    campaign: nz(input.campaign),
    firstName: nz(firstName),
    lastName: nz(lastName),
    email: nz(input.email),
    phone: nz(input.phone),
    notes: note,
    rawPayload: null,
    arrival: input.arrival ? JSON.stringify(input.arrival) : null,
    assignedUserId: defaultAssigneeForNewLead(),
    pipelineId,
    ...(wonStageId != null ? stageColumns(wonStageId, wonStage) : {}),
    inboxOnly: false,
    importQuiet: true,
    ...(input.clientId != null ? { clientId: input.clientId } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
  if (wonStageId != null) {
    recordStageEvent(db, { leadId: lead.id, pipelineId, fromStageId: null, toStageId: wonStageId, actor: "system" });
  }
  return { lead, created: true, reopened: false, samePerson: false };
}

export interface CorporateOutreachLeadInput {
  outreachProspectId: number;
  pipelineId: number;
  campaign?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  actor?: StageActor;
  createdAt?: Date | null;
}

/**
 * Place a promoted B2B corporate outreach prospect quietly onto its Corporate & B2B
 * pipeline board. Idempotent on ("corporate_outreach", "outreach:<prospectId>") and
 * never fires consumer auto-welcomes, consumer nurture blasts, or outbound AI calls.
 */
export function upsertCorporateOutreachLead(input: CorporateOutreachLeadInput): UpsertLeadResult {
  const source = "corporate_outreach";
  const sourceLeadId = `outreach:${input.outreachProspectId}`;
  const { firstName, lastName } = namesOf(input);

  const existingById = leadForSourceId(source, sourceLeadId, firstName);
  if (existingById) {
    return { lead: existingById, created: false, reopened: false, samePerson: false };
  }

  const pipelineId = getPipeline(input.pipelineId) ? input.pipelineId : defaultPipelineId();
  const stage = entryStage(pipelineId);
  const note = nz(input.notes);
  const actor = input.actor ?? "system";

  const same = findSamePersonLead(
    { firstName, email: input.email, phone: input.phone },
    { pipelineIdOrInboxOnly: pipelineId },
  );
  if (same && (same.pipelineId === pipelineId || same.inboxOnly)) {
    const id = same.id;
    fillLeadContact(id, { firstName: nz(firstName), lastName: nz(lastName), email: nz(input.email), phone: nz(input.phone) });
    if (note) appendLeadNotes(id, note);
    recordSourceRef(source, sourceLeadId, id);

    if (same.inboxOnly) {
      db.update(leads)
        .set({
          inboxOnly: false,
          pipelineId,
          campaign: nz(input.campaign) ?? same.campaign,
          assignedUserId: same.assignedUserId ?? defaultAssigneeForNewLead(),
          ...(stage ? stageColumns(stage.id, stage) : {}),
          importQuiet: true,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, id))
        .run();
      if (stage) {
        recordStageEvent(db, { leadId: id, pipelineId, fromStageId: null, toStageId: stage.id, actor });
      }
      return { lead: getLead(id) ?? same, created: false, reopened: true, samePerson: true };
    }
    return { lead: getLead(id) ?? same, created: false, reopened: false, samePerson: true };
  }

  const lead = insertLead({
    source,
    sourceLeadId,
    campaign: nz(input.campaign),
    firstName: nz(firstName),
    lastName: nz(lastName),
    email: nz(input.email),
    phone: nz(input.phone),
    notes: note,
    rawPayload: null,
    arrival: null,
    assignedUserId: defaultAssigneeForNewLead(),
    pipelineId,
    ...(stage ? stageColumns(stage.id, stage) : {}),
    inboxOnly: false,
    importQuiet: true,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
  if (stage) {
    recordStageEvent(db, { leadId: lead.id, pipelineId, fromStageId: null, toStageId: stage.id, actor });
  }
  return { lead, created: true, reopened: false, samePerson: false };
}

/**
 * One row of a lead-list import (lib/leads/intake.ts importedEnquiry): the
 * same person already a lead is filled in, anyone else is a new lead in the
 * chosen column (see ImportBulk).
 */
export function upsertImportedLead(input: ImportedLeadInput, bulk: ImportBulk): UpsertLeadResult {
  const { firstName, lastName } = namesOf(input);
  const same = bulk.findLead({ firstName, email: input.email, phone: input.phone });
  if (same) return fillFromImport(same, input, bulk, { firstName, lastName });

  const { place } = bulk;
  const lead = insertLead({
    source: LEAD_IMPORT_SOURCE,
    sourceLeadId: null,
    campaign: nz(input.campaign),
    firstName: nz(firstName),
    lastName: nz(lastName),
    email: nz(input.email),
    phone: nz(input.phone),
    therapyInterest: nz(input.therapyInterest),
    notes: nz(input.notes),
    rawPayload: null,
    arrival: null,
    assignedUserId: place.assigneeId,
    pipelineId: place.pipelineId,
    // The chosen column, written as the board's stage writer writes it (pipeline/stage.ts stageColumns).
    ...stageColumns(place.stage.id, place.stage),
    inboxOnly: false,
    ...(bulk.followUps ? {} : { importQuiet: true }),
    ...(input.clientId != null ? { clientId: input.clientId } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
  placeImportedLead(lead, null, input.actor, bulk);
  // A lead-ads lead's first column is its first conversion-lead stage. A backdated import older than 7 days is not sent.
  notifyCrmStage(lead.id, place.stage, input.createdAt ? input.createdAt.getTime() : undefined);
  return { lead, created: true, reopened: false, samePerson: false };
}

/** First and last name: a lone full name is split server-side, so an integration can send one "Full name" field. An explicit first name wins. */
function namesOf(input: { firstName?: string | null; lastName?: string | null; fullName?: string | null }): { firstName?: string | null; lastName?: string | null } {
  if (!nz(input.firstName) && nz(input.fullName)) return splitFullName(input.fullName);
  return { firstName: input.firstName, lastName: input.lastName };
}

function insertLead(values: typeof leads.$inferInsert): Lead {
  return db.insert(leads).values(values).returning().all()[0];
}

/** The board's entry column, or null when it has none. */
function entryStage(pipelineId: number): StageRecord | null {
  const entryId = resolveEntryStageId(pipelineId);
  return listStages(pipelineId).find((s) => s.id === entryId) ?? null;
}

/**
 * An import row for someone already a lead (see ImportBulk): empty fields
 * filled, never overwritten, and updated_at left alone (a bulk fill is not
 * activity on the lead). An Inbox-only conversation goes on the board in the
 * chosen column.
 */
function fillFromImport(
  existing: Lead,
  input: ImportedLeadInput,
  bulk: ImportBulk,
  ctx: { firstName?: string | null; lastName?: string | null },
): UpsertLeadResult {
  const id = existing.id;
  let filled = fillLeadContact(id, { firstName: nz(ctx.firstName), lastName: nz(ctx.lastName), email: nz(input.email), phone: nz(input.phone) }, { touch: false });
  const blanks: Partial<typeof leads.$inferInsert> = {};
  if (!nz(existing.therapyInterest) && nz(input.therapyInterest)) blanks.therapyInterest = nz(input.therapyInterest);
  if (!nz(existing.campaign) && nz(input.campaign)) blanks.campaign = nz(input.campaign);
  if (!nz(existing.notes) && nz(input.notes)) blanks.notes = nz(input.notes);
  if (existing.clientId == null && input.clientId != null) blanks.clientId = input.clientId;
  if (Object.keys(blanks).length) {
    db.update(leads).set(blanks).where(eq(leads.id, id)).run();
    filled = true;
  }
  let reopened = false;
  if (existing.inboxOnly) {
    const { place } = bulk;
    const [onBoardNow] = db
      .update(leads)
      .set({
        inboxOnly: false,
        pipelineId: place.pipelineId,
        ...stageColumns(place.stage.id, place.stage),
        assignedUserId: existing.assignedUserId ?? place.assigneeId,
        ...(bulk.followUps ? {} : { importQuiet: true }),
        updatedAt: new Date(),
      })
      .where(eq(leads.id, id))
      .returning()
      .all();
    if (onBoardNow) placeImportedLead(onBoardNow, existing.stageId, input.actor, bulk);
    if (onBoardNow) notifyCrmStage(id, place.stage);
    reopened = true;
  }
  return { lead: getLead(id) ?? existing, created: false, reopened, samePerson: true, filled: filled || reopened };
}

/**
 * An imported lead just put on the board: its column in the stage history,
 * and, only when the import asked for follow-ups, what a new lead in that
 * column starts. In the entry column: the call flow and the new-lead
 * sequence (as welcomeLead). In another column: that column's own flow, if
 * it has one. Never the new-lead alerts: the import sends one summary.
 */
function placeImportedLead(lead: Lead, fromStageId: number | null, actor: StageActor | undefined, bulk: ImportBulk): void {
  if (lead.stageId == null) return;
  recordStageEvent(db, { leadId: lead.id, pipelineId: lead.pipelineId, fromStageId, toStageId: lead.stageId, actor: actor ?? "system" });
  if (!bulk.followUps) return;
  const { stage, entryStageId } = bulk.place;
  if (lead.stageId === entryStageId) {
    enrolInCallFlow(lead);
    enrolInNurture(lead, { enquiry: true });
    void emitWorkflowEvent({
      type: "lead.created",
      leadId: lead.id,
      source: lead.source,
      campaign: lead.campaign,
      isEnquiry: true,
    });
    return;
  }
  try {
    applyColumnEntry(lead.id, stage, "system");
  } catch (err) {
    console.error(`[leads] follow-up flow for imported lead #${lead.id} not started:`, err);
  }
  void emitWorkflowEvent({
    type: "lead.stage_changed",
    leadId: lead.id,
    stage,
  });
}

/**
 * The lead `(source, sourceLeadId)` already is: on the lead itself, else as an
 * earlier enquiry of it (lead_source_refs). An id built from contact details
 * (lib/leads/reenquiryModel isContactDerivedRef: "website:<email>") is shared
 * by a household, so it only counts when the first names are compatible; else
 * undefined, and upsertLead goes on to the same-person search.
 */
function leadForSourceId(source: string, sourceLeadId: string, firstName: string | null | undefined): Lead | undefined {
  const fits = (l: Lead) => !isContactDerivedRef(sourceLeadId) || firstNamesCompatible(firstName, l.firstName);
  const own = db
    .select()
    .from(leads)
    .where(and(eq(leads.source, source), eq(leads.sourceLeadId, sourceLeadId)))
    .orderBy(leads.id)
    .all()
    .find(fits);
  if (own) return own;
  const ref = leadBySourceRef(source, sourceLeadId);
  return ref && fits(ref) ? ref : undefined;
}

/** The lead an earlier enquiry `(source, sourceLeadId)` joined (lead_source_refs), or undefined. */
function leadBySourceRef(source: string, sourceLeadId: string): Lead | undefined {
  const ref = db
    .select({ leadId: leadSourceRefs.leadId })
    .from(leadSourceRefs)
    .where(and(eq(leadSourceRefs.source, source), eq(leadSourceRefs.sourceLeadId, sourceLeadId)))
    .get();
  return ref ? getLead(ref.leadId) : undefined;
}

/**
 * Remember that `(source, sourceLeadId)` is this lead, so a repeat delivery of
 * it is a no-op. Only provider ids: an id built from contact details names an
 * email or phone, not a person, and kept here it would send the next person
 * sharing it to this lead.
 */
function recordSourceRef(source: string | null, sourceLeadId: string | null, leadId: number): void {
  if (!source || !sourceLeadId || isContactDerivedRef(sourceLeadId)) return;
  db.insert(leadSourceRefs).values({ source, sourceLeadId, leadId }).onConflictDoNothing().run();
}

/**
 * A reopened lead carries the enquiry that reopened it: the new
 * `(source, sourceLeadId)` goes on the lead (Meta conversion events use the
 * current lead-ad id) and its old pair is kept in lead_source_refs. Nothing
 * changes when the enquiry carries no id.
 */
function adoptEnquiryRef(lead: Lead, source: string, sourceLeadId: string | null, opts: { tellMeta?: boolean } = {}): void {
  if (!sourceLeadId) return;
  if (lead.source === source && lead.sourceLeadId === sourceLeadId) return;
  recordSourceRef(lead.source, lead.sourceLeadId, lead.id);
  db.update(leads).set({ source, sourceLeadId, updatedAt: new Date() }).where(eq(leads.id, lead.id)).run();
  // The card now carries a lead ad's id: its column is that lead's stage
  // (pipeline/crmStage.ts). Not when the caller moves it next (that move tells Meta).
  if (opts.tellMeta !== false && !lead.inboxOnly) notifyCrmStage(lead.id, currentStageRecord(lead.id));
}

/**
 * A known lead enquired again (a Messenger form copy that names the same
 * person, lib/leads/mergeDmLead.ts): the re-enquiry path upsertLead takes for
 * a same-person match, on this lead. Null when the lead is gone.
 */
export function reenquireLead(leadId: number, input: NormalizedLeadInput): UpsertLeadResult | null {
  const existing = getLead(leadId);
  if (!existing) return null;
  const source = input.source?.trim() || "manual";
  const sourceLeadId = input.sourceLeadId?.trim() || null;
  let firstName = input.firstName;
  let lastName = input.lastName;
  if (!nz(firstName) && nz(input.fullName)) ({ firstName, lastName } = splitFullName(input.fullName));
  const requestedPipeline = input.pipelineId ?? null;
  const boardAsked = requestedPipeline != null && getPipeline(requestedPipeline) != null;
  const pipelineId = boardAsked ? requestedPipeline : defaultPipelineId();
  return reuseSamePersonLead(existing, { ...input, inboxOnly: false }, { source, sourceLeadId, firstName, lastName, pipelineId, boardAsked });
}

/** Phone digits in SQL: the stored number with its usual separators taken out. */
const phoneDigitsSql = sql`replace(replace(replace(replace(replace(replace(coalesce(${leads.phone}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')`;

/**
 * The existing lead that is the same person (lib/people/samePersonModel.ts),
 * or undefined. Leads on the board are preferred over Inbox-only
 * conversations, then the newest.
 */
export function findSamePersonLead(
  want: { firstName?: string | null; email?: string | null; phone?: string | null },
  opts: { skipRecentDmLeads?: boolean; excludeId?: number; pipelineIdOrInboxOnly?: number; now?: number } = {},
): Lead | undefined {
  const email = emailKey(want.email);
  const tail = phoneTail(want.phone);
  if (!email && !tail) return undefined;
  const conds: SQL[] = [];
  if (email) conds.push(sql`lower(trim(${leads.email})) = ${email}`);
  if (tail) conds.push(sql`${phoneDigitsSql} like ${`%${tail}`}`);
  const now = opts.now ?? Date.now();
  const rows = db
    .select()
    .from(leads)
    .where(or(...conds))
    .orderBy(leads.inboxOnly, desc(leads.id))
    .all()
    .filter((l) => l.id !== opts.excludeId)
    .filter((l) => opts.pipelineIdOrInboxOnly == null || l.pipelineId === opts.pipelineIdOrInboxOnly || l.inboxOnly)
    .filter(
      (l) =>
        !opts.skipRecentDmLeads ||
        !((DM_LEAD_SOURCES as readonly string[]).includes(l.source ?? "") && now - l.createdAt.getTime() <= SAME_ENQUIRY_WINDOW_MS),
    );
  return findSamePerson(want, rows) ?? undefined;
}

/** Sources that are a person asking to be contacted about a campaign or offer. */
const CAMPAIGN_SOURCES = new Set(["facebook", "meta", "landing", "offer", "checkout"]);

/**
 * The same person enquired again: their existing card is reused.
 *  - Empty fields are filled from the new enquiry (nothing is overwritten)
 *    and its notes are added under a dated "Enquired again" line.
 *  - An Inbox-only conversation goes on the board as this enquiry's lead
 *    (its source, campaign and board), with a new lead's welcome.
 *  - A card that is not being worked (lib/leads/reenquiryModel.ts), or that
 *    is on another board than the one this enquiry asked for, moves to the
 *    entry column of the enquiry's board, takes its campaign, and the team is
 *    told as for a new lead.
 *  - An open card stays where it is; the enquiry is logged on it.
 * An Inbox-only intake (a message from someone) only fills empty fields.
 */
function reuseSamePersonLead(
  existing: Lead,
  input: NormalizedLeadInput,
  ctx: { source: string; sourceLeadId: string | null; firstName?: string | null; lastName?: string | null; pipelineId: number; boardAsked: boolean },
): UpsertLeadResult {
  const id = existing.id;
  const fresh = () => getLead(id) ?? existing;
  fillLeadContact(id, { firstName: nz(ctx.firstName), lastName: nz(ctx.lastName), email: nz(input.email), phone: nz(input.phone) });
  const blanks: Partial<typeof leads.$inferInsert> = {};
  if (!nz(existing.therapyInterest) && nz(input.therapyInterest)) blanks.therapyInterest = nz(input.therapyInterest);
  if (input.arrival) {
    const better = pickBetterArrival(parseArrival(existing.arrival), input.arrival);
    const nextJson = better ? JSON.stringify(better) : null;
    if (nextJson && nextJson !== existing.arrival) blanks.arrival = nextJson;
  }
  if (Object.keys(blanks).length) db.update(leads).set(blanks).where(eq(leads.id, id)).run();
  if (input.marketingConsent && existing.marketingConsentAt == null) recordIntakeConsent(id, input.marketingConsent, { liftUnsubscribe: false });

  // A message from someone already known: their card, nothing else changes.
  if (input.inboxOnly) {
    recordSourceRef(ctx.source, ctx.sourceLeadId, id);
    return { lead: fresh(), created: false, reopened: false, samePerson: true };
  }

  const label = enquirySourceLabel(ctx.source);
  const notes = nz(input.notes);
  // An Inbox-only conversation never enquired before: this is its first enquiry.
  const firstEnquiry = existing.inboxOnly && existing.stageId == null;
  // A lead ad and its Messenger copy are one enquiry: the second half is not noted or logged again.
  const paired = !firstEnquiry && pairedWithLoggedEnquiry(id, ctx.source);
  if (!paired) {
    appendLeadNotes(id, `Enquired ${firstEnquiry ? "" : "again "}via ${label} on ${new Date().toISOString().slice(0, 10)}${notes ? `: ${notes.replace(/\s*\n\s*/g, " · ")}` : ""}`);
  }
  const campaign = nz(input.campaign);
  const actor = input.actor ?? "system";
  const forCampaign = ctx.boardAsked || (CAMPAIGN_SOURCES.has(ctx.source) && campaign != null);

  // Only in the Inbox so far: this enquiry makes it a lead, with a new lead's welcome.
  if (firstEnquiry) {
    const sourceLeadId = ctx.sourceLeadId ?? existing.sourceLeadId;
    // The conversation's own pair (a Messenger "<page>:<psid>") stays findable when the lead takes another source.
    if (existing.source !== ctx.source || existing.sourceLeadId !== sourceLeadId) recordSourceRef(existing.source, existing.sourceLeadId, id);
    db.update(leads)
      .set({ source: ctx.source, sourceLeadId, campaign: campaign ?? existing.campaign, pipelineId: ctx.pipelineId, updatedAt: new Date() })
      .where(eq(leads.id, id))
      .run();
    addToPipeline(id, actor);
    void logActivity("lead.reenquiry", `Enquired via ${label}: added to the board from the Inbox`, { leadId: id, source: ctx.source });
    return { lead: fresh(), created: false, reopened: true, samePerson: true };
  }
  // Taken off the board earlier: back in its own column first, then as any card on the board.
  const wasInboxOnly = existing.inboxOnly;
  if (wasInboxOnly) addToPipeline(id, actor);

  const lead = fresh();
  const stage = currentStageRecord(id);
  const otherBoard = ctx.boardAsked && lead.pipelineId !== ctx.pipelineId;
  const entryId = resolveEntryStageId(ctx.pipelineId);
  const move = reenquiryMove({ stage, otherBoard, forCampaign }) === "move" && !(lead.pipelineId === ctx.pipelineId && lead.stageId === entryId);
  if (!move || entryId == null) {
    if (wasInboxOnly) {
      adoptEnquiryRef(lead, ctx.source, ctx.sourceLeadId);
      enrolInCallFlow(fresh());
    } else if (ctx.source === "facebook" && ctx.sourceLeadId && !(lead.source === "facebook" && lead.sourceLeadId)) {
      // A lead ad on a card with no lead-ad id of its own (its Messenger copy
      // came first and reopened it): the card takes the leadgen id, so Meta
      // conversion events (lib/facebook/capi.ts queueCrmStage) are sent for it.
      adoptEnquiryRef(lead, ctx.source, ctx.sourceLeadId);
    } else recordSourceRef(ctx.source, ctx.sourceLeadId, id);
    if (!paired) void logActivity("lead.reenquiry", `Enquired again via ${label}`, { leadId: id, source: ctx.source });
    return { lead: fresh(), created: false, reopened: wasInboxOnly, samePerson: true };
  }
  adoptEnquiryRef(lead, ctx.source, ctx.sourceLeadId, { tellMeta: false });
  // Its parked flows end here (Long-term nurture, a lost lead's last messages):
  // the entry column's flow and the new-lead sequence start below.
  stopFlows(id, "enquired again", "all");
  try {
    stopLeadSequenceWorkflowRuns(id, "Enquired again");
  } catch (err) {
    console.error(`[leads] could not stop workflow runs on re-enquiry for lead #${id}:`, err);
  }

  db.update(leads)
    .set({
      pipelineId: ctx.pipelineId,
      campaign: campaign ?? lead.campaign,
      importQuiet: false,
      ...(lead.status === "lost" ? { status: "new" as const } : {}),
      assignedUserId: lead.assignedUserId ?? defaultAssigneeForNewLead(),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, id))
    .run();
  const entryName = entryStageName(ctx.pipelineId, entryId);
  // The entry column's flow starts here (lib/leadFlows/columnEntry.ts), as for a lead that just came in.
  writeStageId(id, entryId, `Enquired again via ${label}: moved to ${entryName}`, "system");
  if (!paired) void logActivity("lead.reenquiry", `Enquired again via ${label}`, { leadId: id, source: ctx.source, movedTo: entryName });
  const moved = fresh();
  // Told and followed up as a new enquiry: the alerts name this enquiry's
  // source; a follow-up sequence already running is not started twice.
  const asEnquiry = { ...moved, source: ctx.source };
  // The call flow as for a new lead; a call already queued for them is not queued twice (lib/voice/queue.ts).
  enrolInCallFlow(moved);
  enrolInNurture(asEnquiry);
  if (asEnquiry.source !== "corporate_outreach") {
    const isEnquiry =
      Boolean(asEnquiry.campaign) &&
      !["landing", "offer", "checkout", "voucher"].includes(asEnquiry.source ?? "");
    void emitWorkflowEvent({
      type: "lead.created",
      leadId: moved.id,
      source: asEnquiry.source,
      campaign: asEnquiry.campaign,
      ...(isEnquiry ? { isEnquiry: true } : {}),
    });
  }
  notifyNewLead(asEnquiry, input.actor, { again: true });
  alertNewLead(asEnquiry, input.actor, { again: true });
  return { lead: moved, created: false, reopened: true, samePerson: true };
}

/**
 * True when this enquiry is the other half of one already logged on the lead
 * in the last 24 hours (a lead ad and its Messenger or Instagram copy,
 * lib/leads/reenquiryModel isPairedReenquiry).
 */
function pairedWithLoggedEnquiry(leadId: number, source: string, now = Date.now()): boolean {
  const since = new Date(now - SAME_ENQUIRY_WINDOW_MS);
  return db
    .select({ meta: activityLog.meta, createdAt: activityLog.createdAt })
    .from(activityLog)
    .where(and(eq(activityLog.type, "lead.reenquiry"), gte(activityLog.createdAt, since), sql`json_extract(${activityLog.meta}, '$.leadId') = ${leadId}`))
    .all()
    .some((a) => {
      let earlier: string | null = null;
      try {
        earlier = (JSON.parse(a.meta ?? "{}") as { source?: string }).source ?? null;
      } catch {
        return false;
      }
      return isPairedReenquiry(source, { source: earlier, at: a.createdAt.getTime() }, now, SAME_ENQUIRY_WINDOW_MS);
    });
}

function entryStageName(pipelineId: number, stageId: number): string {
  return db.select({ name: pipelineStages.name }).from(pipelineStages).where(and(eq(pipelineStages.id, stageId), eq(pipelineStages.pipelineId, pipelineId))).get()?.name ?? "the first column";
}

/**
 * What a lead gets the moment it is on the board: its first stage in the
 * history, the call flow, its follow-up sequence, and the team told.
 */
function welcomeLead(lead: Lead, actor?: StageActor): void {
  if (lead.stageId != null) {
    recordStageEvent(db, { leadId: lead.id, pipelineId: lead.pipelineId, fromStageId: null, toStageId: lead.stageId, actor: actor ?? "system" });
  }
  enrolInCallFlow(lead);
  enrolInNurture(lead);
  if (lead.source !== "corporate_outreach") {
    const isEnquiry =
      Boolean(lead.campaign) &&
      !["landing", "offer", "checkout", "voucher"].includes(lead.source ?? "");
    void emitWorkflowEvent({
      type: "lead.created",
      leadId: lead.id,
      source: lead.source,
      campaign: lead.campaign,
      ...(isEnquiry ? { isEnquiry: true } : {}),
    });
  }
  // Tell the team (not for a lead that came in on a message, which already
  // notified, or one a staff member typed in). Never throws.
  notifyNewLead(lead, actor);
  // The assignee's own alert and the WhatsApp alert (lib/leadFlows/alerts). Never throws.
  alertNewLead(lead, actor);
}

/** True when the lead is only an Inbox conversation, not on the board. */
export function isInboxOnly(leadId: number): boolean {
  return db.select({ v: leads.inboxOnly }).from(leads).where(eq(leads.id, leadId)).get()?.v === true;
}

/** Leads on the board: everyone except Inbox-only conversations. For any query that counts or lists leads. */
export const onBoard = eq(leads.inboxOnly, false);

/**
 * Put an Inbox-only conversation on the board as a lead: on its board's first
 * column (or the column it was in before it was taken off), with a new
 * lead's welcome. Safe to call twice: a lead already on the board is left as it is.
 */
export function addToPipeline(leadId: number, actor: StageActor = "user"): { lead: Lead; added: boolean } | null {
  const cur = db.select().from(leads).where(eq(leads.id, leadId)).get();
  if (!cur) return null;
  if (!cur.inboxOnly) return { lead: cur, added: false };
  const pipelineId = getPipeline(cur.pipelineId) ? cur.pipelineId : defaultPipelineId();
  const stageId = cur.stageId ?? resolveEntryStageId(pipelineId) ?? null;
  const [lead] = db
    .update(leads)
    .set({ inboxOnly: false, pipelineId, stageId, assignedUserId: cur.assignedUserId ?? defaultAssigneeForNewLead(), createdAt: cur.stageId == null ? new Date() : cur.createdAt, updatedAt: new Date() })
    .where(eq(leads.id, leadId))
    .returning()
    .all();
  // A card taken off the board and put back keeps its history; a new one is welcomed.
  if (cur.stageId == null) welcomeLead(lead, actor);
  // On the board: in a stage again (a lead-ads lead tells Meta, pipeline/crmStage.ts).
  if (stageId != null) notifyCrmStage(leadId, listStages(pipelineId).find((s) => s.id === stageId));
  return { lead, added: true };
}

/**
 * Start the campaign nurture sequence for a lead that came in on a campaign.
 * Same shape and reasoning as enrolInCallFlow below: every source of a lead
 * funnels through upsertLead, and the sequence is the SAME for every
 * campaign, so the one place to start it is here. Only leads with a campaign
 * qualify -- a walk-in added by hand is not in a campaign funnel. Fail-soft:
 * the lead is the money path, the follow-up is not.
 */
function enrolInNurture(lead: Lead, opts: { enquiry?: boolean } = {}): void {
  try {
    // Corporate outreach prospects are handled via 1-to-1 B2B outreach, never consumer nurture.
    if (lead.source === "corporate_outreach") return;
    if (!opts.enquiry) {
      // A campaign landing-page sign-up has its own sequence; a buyer is a
      // customer, not a lead to chase.
      if (lead.source === "landing") return void enrolLeadInNurture(lead);
      // A buyer is a customer; an unfinished checkout has its own sequence
      // (lib/offers/fulfil.ts recoverAbandonedCheckout, lib/vouchers/fulfil.ts).
      if (lead.source === "offer" || lead.source === "checkout" || lead.source === "voucher") return;
    }
    // An enquiry (website form, Facebook lead ad, a public form, or a lead
    // posted in with a campaign) gets the New lead sequence when the business
    // has switched it on, and the campaign sequence as before when not. A
    // walk-in typed in by hand is neither, so nothing is sent to them. An
    // imported list whose follow-ups were asked for (opts.enquiry) is treated
    // as enquiries.
    const enquiry = opts.enquiry === true || ["website", "facebook", "form"].includes(lead.source ?? "") || Boolean(lead.campaign);
    if (!enquiry) return;
    if (sequenceEnabled("new_lead")) enrolLeadInSequence(lead, "new_lead");
    else if (lead.campaign) enrolLeadInNurture(lead);
  } catch (err) {
    console.error(`[leads] nurture enrolment failed for lead #${lead.id}:`, err);
  }
}

/**
 * Hand a brand-new lead to the voice call flow, if this tenant has armed one.
 *
 * Here rather than at each caller because EVERY source of a new lead — the
 * inbound API, Facebook lead ads, the manual form — funnels through
 * `upsertLead`, and a source that quietly skipped enrolment would look like the
 * dialler was broken. Called when a lead is created, and when the same person
 * enquires again and their card is reopened (reuseSamePersonLead). Re-posting
 * the same enquiry returns early above and must not re-queue a call; a lead
 * with a call still pending keeps that one (one pending row per lead).
 *
 * Fail-soft on purpose. Lead capture is the money path; a voice-queue problem
 * (a locked DB, a bad config) must never cost the tenant the lead itself.
 */
function enrolInCallFlow(lead: Lead): void {
  try {
    if (lead.source === "corporate_outreach") return;
    const flow = getCallFlow();
    if (!flow.enabled) return;
    if (!lead.phone || lead.doNotCall || lead.doNotContact) return;
    enqueueCall(
      getCurrentTenantDb(),
      lead.id,
      Date.now() + flow.triggerDelayMinutes * 60_000,
    );
  } catch (err) {
    console.error("[voice] could not enrol a new lead in the call flow:", err);
  }
}

/** Fail-soft: a consent problem never costs the lead. */
function recordIntakeConsent(leadId: number, source: ConsentSource, options?: { liftUnsubscribe?: boolean }): void {
  try {
    setLeadMarketingConsent(leadId, true, source, options);
  } catch (err) {
    console.error(`[leads] marketing consent not recorded for lead #${leadId}:`, err);
  }
}

function nz(v: string | null | undefined) {
  if (v == null) return null;
  const s = v.trim();
  return s ? s : null;
}

export function listLeads(opts: {
  q?: string;
  status?: LeadStatus | "all";
} = {}) {
  const { q, status = "all" } = opts;
  const where: (SQL | undefined)[] = [onBoard];
  if (status !== "all") where.push(eq(leads.status, status));
  if (q) {
    const like_ = `%${q.toLowerCase()}%`;
    where.push(
      or(
        like(sql`lower(coalesce(${leads.firstName}, '') || ' ' || coalesce(${leads.lastName}, ''))`, like_),
        like(sql`lower(coalesce(${leads.email}, ''))`, like_),
        like(sql`coalesce(${leads.phone}, '')`, `%${q}%`),
        like(sql`lower(coalesce(${leads.therapyInterest}, ''))`, like_),
        like(sql`lower(coalesce(${leads.campaign}, ''))`, like_),
      ),
    );
  }
  return db
    .select()
    .from(leads)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(leads.createdAt))
    .all();
}

export function getLead(id: number) {
  return db.select().from(leads).where(eq(leads.id, id)).get();
}

export function getLeadMessages(leadId: number): LeadMessage[] {
  return db
    .select()
    .from(leadMessages)
    .where(eq(leadMessages.leadId, leadId))
    .orderBy(leadMessages.createdAt)
    .all();
}

export function addMessage(input: {
  leadId: number;
  direction: "outbound" | "inbound" | "note";
  channel?: "email" | "sms" | "whatsapp" | "messenger" | "instagram" | "call" | "manual" | "system" | null;
  content: string;
  aiGenerated?: boolean;
  providerMessageId?: string | null;
  status?: "queued" | "sent" | "delivered" | "read" | "failed" | null;
  sentAt?: Date | null;
  /** Files sent or received with it, stored as the media JSON. */
  media?: MessageMedia[] | null;
  /** Why it did not go, on a failed outbound row. */
  error?: string | null;
}) {
  return db
    .insert(leadMessages)
    .values({
      leadId: input.leadId,
      direction: input.direction,
      channel: input.channel ?? null,
      content: input.content,
      aiGenerated: input.aiGenerated ?? false,
      providerMessageId: input.providerMessageId ?? null,
      status: input.status ?? null,
      sentAt: input.sentAt ?? null,
      media: input.media?.length ? JSON.stringify(input.media) : null,
      error: input.error ?? null,
    })
    .returning()
    .all()[0];
}

/** Find a lead message by its provider message id (for status webhooks). */
export function findLeadMessageByProviderId(providerMessageId: string) {
  return db
    .select()
    .from(leadMessages)
    .where(eq(leadMessages.providerMessageId, providerMessageId))
    .get();
}

export function setLeadMessageStatus(
  id: number,
  status: "queued" | "sent" | "delivered" | "read" | "failed",
) {
  db.update(leadMessages).set({ status }).where(eq(leadMessages.id, id)).run();
}

/** Find a lead by normalized phone match (for inbound routing). */
/**
 * The lead a phone number belongs to. When one person has several cards, the
 * one on the board wins over an Inbox-only conversation, then the newest, so
 * their messages land where staff are working with them.
 */
export function findLeadByPhone(normalized: string): Lead | undefined {
  if (!normalized) return undefined;
  const rows = db
    .select({ id: leads.id, phone: leads.phone })
    .from(leads)
    .where(sql`${leads.phone} IS NOT NULL`)
    .orderBy(leads.inboxOnly, desc(leads.id))
    .all();
  const hit = rows.find((l) => normalizePhone(l.phone) === normalized);
  if (!hit) return undefined;
  return db.select().from(leads).where(eq(leads.id, hit.id)).get();
}

export function setLeadStatus(id: number, status: LeadStatus) {
  db.update(leads)
    .set({ status, updatedAt: new Date() })
    .where(eq(leads.id, id))
    .run();
}

/**
 * Fill a lead's name, email or phone only where it is still empty: details
 * read later (a form answer in a DM, a profile lookup that finally worked)
 * never overwrite what the lead or a staff member already set. True when
 * something was filled.
 */
export function fillLeadContact(
  leadId: number,
  d: { firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null },
  opts: { touch?: boolean } = {},
): boolean {
  const cur = db.select({ firstName: leads.firstName, lastName: leads.lastName, email: leads.email, phone: leads.phone }).from(leads).where(eq(leads.id, leadId)).get();
  if (!cur) return false;
  const set: Partial<{ firstName: string; lastName: string; email: string; phone: string }> = {};
  const empty = (v: string | null) => !v || !v.trim();
  // A name is filled as a pair: a lead that has a first name keeps its own last name too.
  if (empty(cur.firstName) && empty(cur.lastName) && d.firstName) {
    set.firstName = d.firstName;
    if (d.lastName) set.lastName = d.lastName;
  }
  if (empty(cur.email) && d.email) set.email = d.email;
  if (empty(cur.phone) && d.phone) set.phone = d.phone;
  if (Object.keys(set).length === 0) return false;
  // touch false (a bulk import): updated_at stays, so the fill is not read as activity on the lead.
  db.update(leads).set(opts.touch === false ? set : { ...set, updatedAt: new Date() }).where(eq(leads.id, leadId)).run();
  return true;
}

/** Append a line to a lead's notes — a repeat enquiry from the same contact adds to the one card rather than being dropped. */
export function appendLeadNotes(leadId: number, line: string): void {
  const existing = db.select({ notes: leads.notes }).from(leads).where(eq(leads.id, leadId)).get();
  const notes = existing?.notes ? `${existing.notes}\n${line}` : line;
  db.update(leads).set({ notes, updatedAt: new Date() }).where(eq(leads.id, leadId)).run();
}

/** A board lead: the full row plus its first contact (lib/firstContact, epoch ms, or null). */
export type LeadWithSla = Lead & {
  firstContactAt: number | null;
  /** Came in before the business started running leads here (setting lead_figures_since): no "waiting", not in the figures. */
  beforeFigures?: boolean;
  stage: { id: number; name: string; colour: string; position: number; role: StageRole | null } | null;
};

/**
 * All leads for the pipeline board, each with its first contact
 * (lib/firstContact firstContactTimes, one query) and `beforeFigures`, so a
 * card is everything lib/firstContact's isWaiting needs. A left-join resolves
 * each lead's `stage` (pipeline_stages row): null when a lead has no
 * stage_id. Ordered newest-first; the board buckets by stage client-side.
 */
export function listLeadsForBoard(pipelineId?: number): LeadWithSla[] {
  const firstContact = firstContactTimes(pipelineId != null ? { pipelineId } : undefined);
  const since = leadFiguresSince();
  // Explicit column projection skips multi-KB raw_payload / arrival JSON blobs at the SQLite layer
  // so the board never pulls thousands of overflow pages off disk.
  const rows = db
    .select({
      id: leads.id,
      source: leads.source,
      sourceLeadId: leads.sourceLeadId,
      campaign: leads.campaign,
      firstName: leads.firstName,
      lastName: leads.lastName,
      email: leads.email,
      phone: leads.phone,
      therapyInterest: leads.therapyInterest,
      notes: leads.notes,
      status: leads.status,
      pipelineId: leads.pipelineId,
      pipelineStage: leads.pipelineStage,
      stageId: leads.stageId,
      doNotCall: leads.doNotCall,
      doNotContact: leads.doNotContact,
      inboxOnly: leads.inboxOnly,
      importQuiet: leads.importQuiet,
      clientId: leads.clientId,
      assignedUserId: leads.assignedUserId,
      leadScore: leads.leadScore,
      leadNextStep: leads.leadNextStep,
      leadScoredAt: leads.leadScoredAt,
      hotReason: leads.hotReason,
      marketingConsentAt: leads.marketingConsentAt,
      marketingConsentSource: leads.marketingConsentSource,
      createdAt: leads.createdAt,
      updatedAt: leads.updatedAt,
      sId: pipelineStages.id,
      sName: pipelineStages.name,
      sColour: pipelineStages.colour,
      sPos: pipelineStages.position,
      sRole: pipelineStages.role,
    })
    .from(leads)
    .leftJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(pipelineId == null ? onBoard : and(onBoard, eq(leads.pipelineId, pipelineId)))
    .orderBy(desc(leads.createdAt))
    .all();

  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    sourceLeadId: r.sourceLeadId,
    campaign: r.campaign,
    firstName: r.firstName,
    lastName: r.lastName,
    email: r.email,
    phone: r.phone,
    therapyInterest: r.therapyInterest,
    notes: r.notes,
    rawPayload: null,
    arrival: null,
    status: r.status,
    pipelineId: r.pipelineId,
    pipelineStage: r.pipelineStage,
    stageId: r.stageId,
    doNotCall: r.doNotCall,
    doNotContact: r.doNotContact,
    inboxOnly: r.inboxOnly,
    importQuiet: r.importQuiet,
    clientId: r.clientId,
    assignedUserId: r.assignedUserId,
    leadScore: r.leadScore,
    leadNextStep: r.leadNextStep,
    leadScoredAt: r.leadScoredAt,
    hotReason: r.hotReason,
    marketingConsentAt: r.marketingConsentAt,
    marketingConsentSource: r.marketingConsentSource,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    firstContactAt: firstContact.get(r.id) ?? null,
    ...(isBeforeFigures(r.createdAt.getTime(), since) ? { beforeFigures: true } : {}),
    stage:
      r.sId != null
        ? {
            id: r.sId,
            name: r.sName!,
            colour: r.sColour!,
            position: r.sPos!,
            role: r.sRole as StageRole | null,
          }
        : null,
  }));
}

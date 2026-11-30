import "server-only";

import { and, eq, gte, notInArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  automationQueue,
  conversationTags,
  ghlImportPeople,
  leadCalls,
  leadFlowRuns,
  leadMessages,
  leadSourceRefs,
  leadStageEvents,
  leads,
  notifications,
  personLinkDecisions,
  socialContacts,
  type Lead,
} from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { fillLeadContact, findSamePersonLead, getLead, reenquireLead } from "@/lib/leads";
import { conversationHref } from "@/lib/notifications/model";
import { logActivity } from "@/lib/queries";
import { DM_LEAD_SOURCES, SAME_ENQUIRY_WINDOW_MS, sameEnquiryLead, type EnquiryCandidate, type EnquiryContact, type SameEnquiryOptions } from "./sameEnquiryModel";

/**
 * One lead per enquiry when a Meta lead ad also arrives as a Messenger (or
 * Instagram) message with the same answers. Whichever comes second joins the
 * first: the form lead is the one kept (it carries the Meta campaign and the
 * leadgen id), and the DM lead's conversation (its social contact, messages,
 * tags and read markers) moves onto it. The DM lead is then removed when
 * nothing a person did hangs off it. The rule for "same enquiry" is
 * sameEnquiryModel.ts.
 */

type Tx = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];
type Q = TenantDb | Tx;

export interface ContactFill {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface DmMoveResult {
  fromLeadId: number;
  toLeadId: number;
  messages: number;
  contacts: number;
  dropped: boolean;
  /** Why the old lead was kept, when it was asked to go. */
  keptBecause: string[];
}

const count = (row: { n: number } | undefined) => Number(row?.n ?? 0);

/**
 * What stops a lead from being removed: anything a person did with it, or a
 * record that must keep pointing at it. Automatic things (its entry on the
 * board, an automatic move, a follow-up not yet sent, a queued AI call) do
 * not count; they go with it.
 */
export function dmLeadKeepReasons(leadId: number, q: Q = db): string[] {
  const lead = q.select({ clientId: leads.clientId }).from(leads).where(eq(leads.id, leadId)).get();
  if (!lead) return ["the lead is gone"];
  const out: string[] = [];
  if (lead.clientId != null) out.push("it is linked to a client");
  if (count(q.select({ n: sql<number>`count(*)` }).from(leadStageEvents).where(and(eq(leadStageEvents.leadId, leadId), notInArray(leadStageEvents.actor, ["system", "automation"]))).get()))
    out.push("it was moved on the board by a person");
  if (count(q.select({ n: sql<number>`count(*)` }).from(leadCalls).where(eq(leadCalls.leadId, leadId)).get())) out.push("a call is logged on it");
  if (count(q.get<{ n: number }>(sql`SELECT count(*) AS n FROM voice_calls WHERE lead_id = ${leadId}`))) out.push("an AI call was made to it");
  if (count(q.select({ n: sql<number>`count(*)` }).from(personLinkDecisions).where(eq(personLinkDecisions.leadId, leadId)).get())) out.push("staff linked it to a client");
  if (count(q.select({ n: sql<number>`count(*)` }).from(ghlImportPeople).where(eq(ghlImportPeople.leadId, leadId)).get())) out.push("it came from the GoHighLevel import");
  if (count(q.select({ n: sql<number>`count(*)` }).from(automationQueue).where(and(eq(automationQueue.leadId, leadId), eq(automationQueue.status, "sent"))).get()))
    out.push("a follow-up was already sent from it");
  return out;
}

/**
 * Move the DM conversation from one lead to another, in one transaction:
 * social contacts, messages, conversation tags, read markers and the
 * notifications that link to it. Empty contact fields on the kept lead are
 * filled from `fill`, then from the old lead. With `drop`, the old lead is
 * removed when dmLeadKeepReasons finds nothing (its automatic stage history,
 * unsent follow-ups and queued calls go with it).
 */
export function moveDmConversation(input: { fromLeadId: number; toLeadId: number; fill?: ContactFill | null; drop: boolean }): DmMoveResult {
  const { fromLeadId, toLeadId } = input;
  if (fromLeadId === toLeadId) throw new Error("A lead cannot be merged into itself.");
  const result = db.transaction((tx) => {
    const from = tx.select().from(leads).where(eq(leads.id, fromLeadId)).get();
    const to = tx.select().from(leads).where(eq(leads.id, toLeadId)).get();
    if (!from || !to) throw new Error(`Lead #${from ? toLeadId : fromLeadId} not found.`);

    const contacts = tx
      .update(socialContacts)
      .set({ ownerId: toLeadId })
      .where(and(eq(socialContacts.ownerType, "lead"), eq(socialContacts.ownerId, fromLeadId)))
      .run().changes;
    const messages = tx.update(leadMessages).set({ leadId: toLeadId }).where(eq(leadMessages.leadId, fromLeadId)).run().changes;
    // Earlier enquiries of the old lead are the kept lead's now (a repeat delivery stays a no-op).
    tx.update(leadSourceRefs).set({ leadId: toLeadId }).where(eq(leadSourceRefs.leadId, fromLeadId)).run();

    // A tag the kept lead already has is not added twice.
    tx.run(sql`DELETE FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ${fromLeadId}
      AND tag_id IN (SELECT tag_id FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ${toLeadId})`);
    tx.update(conversationTags).set({ ownerId: toLeadId }).where(and(eq(conversationTags.ownerType, "lead"), eq(conversationTags.ownerId, fromLeadId))).run();
    // Read markers: the later of the two per channel.
    tx.run(sql`INSERT INTO conversation_reads (owner_type, owner_id, channel, read_at)
      SELECT 'lead', ${toLeadId}, channel, read_at FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ${fromLeadId}
      ON CONFLICT(owner_type, owner_id, channel) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)`);
    tx.run(sql`DELETE FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ${fromLeadId}`);
    tx.update(notifications).set({ href: conversationHref("lead", toLeadId) }).where(eq(notifications.href, conversationHref("lead", fromLeadId))).run();
    tx.update(notifications).set({ href: `/leads/${toLeadId}` }).where(eq(notifications.href, `/leads/${fromLeadId}`)).run();

    // Same connection, so these writes are inside the transaction too.
    if (input.fill) fillLeadContact(toLeadId, input.fill);
    fillLeadContact(toLeadId, { firstName: from.firstName, lastName: from.lastName, email: from.email, phone: from.phone });
    tx.update(leads).set({ updatedAt: new Date() }).where(eq(leads.id, toLeadId)).run();

    let dropped = false;
    let keptBecause: string[] = [];
    if (input.drop) {
      keptBecause = dmLeadKeepReasons(fromLeadId, tx);
      if (keptBecause.length === 0) {
        tx.delete(automationQueue).where(eq(automationQueue.leadId, fromLeadId)).run();
        tx.delete(leadFlowRuns).where(eq(leadFlowRuns.leadId, fromLeadId)).run();
        tx.delete(leadStageEvents).where(eq(leadStageEvents.leadId, fromLeadId)).run();
        tx.run(sql`DELETE FROM voice_call_queue WHERE lead_id = ${fromLeadId}`);
        tx.delete(leads).where(eq(leads.id, fromLeadId)).run();
        dropped = true;
      }
    }
    return { fromLeadId, toLeadId, messages, contacts, dropped, keptBecause };
  });
  void logActivity(
    "lead.merged",
    result.dropped ? `Duplicate lead #${fromLeadId} joined to this lead (same enquiry)` : `Conversation from lead #${fromLeadId} joined to this lead (same enquiry)`,
    { leadId: toLeadId, fromLeadId },
  );
  return result;
}

/**
 * The lead from the last 24 hours that is the same enquiry as `want`, or null.
 * A lead the GoHighLevel import wrote is never a match: the import stamps
 * createdAt with the import time when a row has none, so an old contact could
 * look recent.
 */
export function findSameEnquiryLead(want: EnquiryContact, opts: Omit<SameEnquiryOptions, "now"> & { now?: number } = {}): EnquiryCandidate | null {
  const now = opts.now ?? Date.now();
  const rows = db
    .select({ id: leads.id, email: leads.email, phone: leads.phone, inboxOnly: leads.inboxOnly, createdAt: leads.createdAt, source: leads.source })
    .from(leads)
    .where(and(gte(leads.createdAt, new Date(now - SAME_ENQUIRY_WINDOW_MS)), sql`NOT EXISTS (SELECT 1 FROM ghl_import_people WHERE ghl_import_people.lead_id = ${leads.id})`))
    .all();
  return sameEnquiryLead(want, rows, { ...opts, now });
}

/**
 * Messenger / Instagram side: a form copy arrived on an Inbox-only DM lead.
 * When a lead on the board from the last 24 hours is the same enquiry, the
 * conversation joins it (and the DM lead goes when this message created it).
 * Null when there is no such lead: the caller puts the DM lead on the board.
 */
export function joinFormCopyToEnquiry(dmLeadId: number, form: ContactFill, opts: { createdNow: boolean; now?: number }): DmMoveResult | null {
  const match = findSameEnquiryLead(form, { excludeId: dmLeadId, now: opts.now });
  if (!match) return null;
  return moveDmConversation({ fromLeadId: dmLeadId, toLeadId: match.id, fill: form, drop: opts.createdNow });
}

export interface SamePersonJoin extends DmMoveResult {
  /** The kept lead was put back in play as a new enquiry (lib/leads reenquireLead). */
  reopened: boolean;
}

/**
 * Messenger / Instagram side, when no lead from the last 24 hours is the same
 * enquiry (joinFormCopyToEnquiry): a form copy that names the same person as
 * any existing lead (lib/people/samePersonModel: shared email or phone and a
 * compatible first name; GoHighLevel imports and older leads included) joins
 * that lead instead of becoming a second card. The lead is then treated as an
 * enquiry again, through the same path upsertLead uses (reenquireLead): a
 * parked card moves to its board's entry column and the team is told, an open
 * card stays where it is with the enquiry logged. Null when no lead is the
 * same person: the caller puts the DM lead on the board.
 */
export function joinFormCopyToSamePerson(
  dmLeadId: number,
  form: ContactFill,
  opts: { createdNow: boolean; channel: "messenger" | "instagram" },
): SamePersonJoin | null {
  // A form without a name is checked with the name the conversation already has.
  const firstName = form.firstName ?? getLead(dmLeadId)?.firstName ?? null;
  const match = findSamePersonLead({ firstName, email: form.email, phone: form.phone }, { excludeId: dmLeadId });
  if (!match) return null;
  const moved = moveDmConversation({ fromLeadId: dmLeadId, toLeadId: match.id, fill: form, drop: opts.createdNow });
  const label = opts.channel === "instagram" ? "Instagram" : "Messenger";
  let reopened = false;
  try {
    reopened =
      reenquireLead(match.id, {
        source: opts.channel,
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        phone: form.phone,
        notes: `Sent their details in a ${label} form.`,
      })?.reopened ?? false;
  } catch (err) {
    // The conversation has already moved: a failed reopen must not send the caller down the new-card path.
    console.error(`[leads] lead #${match.id} joined a ${label} form copy but was not reopened:`, err instanceof Error ? err.message : "error");
  }
  return { ...moved, reopened };
}

/**
 * Lead-ad side: a new form lead just came in. When a Messenger or Instagram
 * lead from the last 24 hours (on the board or Inbox-only) is the same
 * enquiry, its conversation moves onto the form lead and it is removed.
 * Left alone when a person has already worked it (dmLeadKeepReasons).
 */
export function joinRecentDmLead(formLead: Pick<Lead, "id" | "email" | "phone">, opts: { now?: number } = {}): DmMoveResult | null {
  const match = findSameEnquiryLead(formLead, { excludeId: formLead.id, includeInboxOnly: true, sources: DM_LEAD_SOURCES, now: opts.now });
  if (!match) return null;
  const keep = dmLeadKeepReasons(match.id);
  if (keep.length) {
    console.log(`[leads] form lead #${formLead.id} matches DM lead #${match.id}, left separate: ${keep.join("; ")}`);
    return null;
  }
  return moveDmConversation({ fromLeadId: match.id, toLeadId: formLead.id, drop: true });
}

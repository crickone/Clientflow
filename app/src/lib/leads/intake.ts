import "server-only";

import { and, desc, eq, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads, type Lead } from "@/lib/db/schema";
import { boundTenantId } from "@/lib/db/tenant";
import type { Arrival } from "@/lib/arrival";
import { mergeArrivalJson, resolveInheritedArrival } from "@/lib/attribution";
import { marketingCampaignForMetaCampaign } from "@/lib/ads/metaCampaignLinks";
import { leadFormArrival } from "@/lib/ads/campaignLinkModel";
import { queueWebsiteLead } from "@/lib/facebook/capi";
import type { AdContext } from "@/lib/facebook/capiModel";
import type { ConsentSource } from "@/lib/leadFlows/consentModel";
import {
  addToPipeline,
  appendLeadNotes,
  fillLeadContact,
  getLead,
  importPlacement,
  isInboxOnly,
  upsertCorporateOutreachLead,
  upsertImportedLead,
  upsertLead,
  upsertOnlineBookingLead,
  upsertVoucherSaleLead,
  type ImportPlacement,
  type NormalizedLeadInput,
  type UpsertLeadResult,
} from "@/lib/leads";
import { firstNamesCompatible, type PersonKeys } from "@/lib/people/samePersonModel";
import { findSameClient } from "@/lib/people/clients";
import { extractRawPayloadAnswers } from "@/lib/customFields/model";
import { copyLeadCustomFieldsToClient, saveEntityCustomFieldMap } from "@/lib/customFields/store";
import { defaultPipelineId, pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import { reopenLostLead } from "@/lib/pipeline/stage";
import type { StageActor } from "@/lib/pipeline";
import { logActivity } from "@/lib/queries";
import { joinFormCopyToEnquiry, joinFormCopyToSamePerson, joinRecentDmLead, type DmMoveResult } from "./mergeDmLead";

/**
 * Enquiry intake (CONTEXT.md): the one module that takes "an enquiry arrived
 * from channel X" and decides everything that follows. Its interface is
 * enquiryArrived (one enquiry), importedEnquiry (a row of a bulk list, same
 * same-person rule, no per-lead alerts) and conversationToBoard (staff put an
 * Inbox conversation on the board). Behind it:
 *
 *  - the channel's lead source and source id (a Meta leadgen id, a website
 *    form's "website:<email>", an order's "offer:<id>", ...);
 *  - the marketing-campaign link of a lead ad (a Meta campaign linked to a
 *    marketing campaign puts the lead on that campaign's board, D7);
 *  - create, or the same person's card reused and reopened (lib/leads
 *    upsertLead: one card per person, lib/people/samePersonModel), with the
 *    welcome, alerts, flows and AI call flow it starts, and lead_source_refs;
 *  - the Messenger/Instagram copy of a lead ad, joined either way round
 *    (./mergeDmLead.ts: the 24 hour pairing first, then the same person);
 *  - a website repeat enquiry noted and a lost card reopened;
 *  - one "lead.new" activity wording per channel (newLeadEntry);
 *  - the Meta Lead event for a website form or campaign sign-up: a new lead,
 *    or the same person on file enquiring again, under its own event id;
 *  - Inbox-only leads for a direct message from someone new.
 *
 * Callers never call upsertLead, joinRecentDmLead, reopenLostLead or
 * queueWebsiteLead for an enquiry themselves, and never write "lead.new".
 */

export type EnquiryChannel =
  | "lead_ad"
  | "website_form"
  | "campaign_signup"
  | "checkout"
  | "online_order"
  | "voucher_checkout"
  | "voucher_sale"
  | "dm"
  | "inbound_integration"
  | "manual"
  | "adonis"
  | "contacts"
  | "inbox"
  | "demo_request"
  | "corporate_outreach";

/** Who got in touch, as they gave it. A lone fullName is split into first and last name. */
export interface EnquiryPerson {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
}

interface EnquiryCommon {
  person: EnquiryPerson;
  /** The campaign name the card carries. */
  campaign?: string | null;
  /** A marketing campaign: the lead goes on its board. Omitted = the default board. */
  campaignId?: number | null;
  therapyInterest?: string | null;
  notes?: string | null;
  /** They agreed to marketing, and how. Omitted = not asked. */
  consent?: ConsentSource | null;
  /** How they arrived the visit they got in touch (lib/arrival.ts). Kept on a new card only. */
  arrival?: Arrival | null;
  /** The provider's payload, kept on a new card for debugging. A lead ad's campaign_id/ad_id are read from it. */
  raw?: unknown;
  /** Who added the lead, for the stage history. Omitted = the channel's own (system, or user for staff channels). */
  actor?: StageActor;
  /** Now, for tests. */
  at?: number;
}

/**
 * One enquiry. The channel names what else it carries:
 *  - lead_ad: Meta's leadgen id (repeat deliveries of it are no-ops);
 *  - inbound_integration: the integration's own source name and id (Make, Zapier);
 *  - website_form / campaign_signup: the visitor's ad context for the Meta Lead event;
 *  - checkout / online_order: the offer and the order;
 *  - dm: a new conversation (Inbox-only), or with `conversation` a form the
 *    person sent inside one (a lead ad's Messenger copy);
 *  - contacts: which Contacts list the person came from.
 */
export type Enquiry = EnquiryCommon &
  (
    | { channel: "lead_ad"; metaLeadId: string }
    | { channel: "inbound_integration"; source?: string | null; providerRef?: string | null }
    | { channel: "website_form"; site: { id: number; programme?: string | null; about?: string | null }; adContext: AdContext }
    | { channel: "campaign_signup"; campaignId: number; adContext: AdContext }
    | { channel: "checkout"; offerId: number }
    | { channel: "online_order"; orderId: number; client: { id: number; firstName: string | null } }
    | { channel: "voucher_checkout"; orderId: number }
    | { channel: "voucher_sale"; orderId: number; campaignId: number; clientId?: number | null }
    | {
        channel: "dm";
        platform: "messenger" | "instagram" | "whatsapp";
        /** The conversation's own id ("<page>:<psid>"). */
        providerRef?: string | null;
        /** A form sent inside this conversation (its lead), and whether this message started it. */
        conversation?: { leadId: number; createdNow: boolean };
      }
    | { channel: "manual" }
    | { channel: "adonis"; source?: string | null }
    | { channel: "contacts"; from: "whatsapp" | "mailing" }
    | { channel: "inbox" }
    | { channel: "demo_request"; business?: string | null }
    | { channel: "corporate_outreach"; outreachProspectId: number; pipelineId: number }
  );

/**
 * What became of the enquiry:
 *  - created: a new lead on the board (welcomed: alerts, flows, call flow);
 *  - reopened: the same person's card put back in play as a new enquiry;
 *  - same_person: the same person's card, left where it is (the enquiry noted);
 *  - repeat_delivery: this exact enquiry was seen before (same source id): nothing changed;
 *  - inbox_only: a new Inbox conversation, off the board.
 */
export type EnquiryOutcome = "created" | "reopened" | "same_person" | "repeat_delivery" | "inbox_only";

export interface EnquiryResult {
  lead: Lead;
  outcome: EnquiryOutcome;
  /** A DM form copy that joined an existing lead: its conversation moved there. */
  joined?: DmMoveResult;
}

/** An enquiry arrived. Never throws for the follow-ups: the lead is the money path. */
export async function enquiryArrived(e: Enquiry): Promise<EnquiryResult> {
  const now = e.at ?? Date.now();
  if (e.channel === "dm" && e.conversation) return formCopyArrived(e, e.conversation);
  if (e.channel === "online_order") {
    const known = buyerCardOnBoard(e);
    if (known) return known;
  }
  if (e.channel === "voucher_sale") {
    const pipelineId = campaignBoard(e.campaignId) ?? defaultPipelineId();
    const res = upsertVoucherSaleLead({
      orderId: e.orderId,
      pipelineId,
      campaign: e.campaign ?? "Online gift voucher",
      fullName: e.person.fullName ?? ([e.person.firstName, e.person.lastName].filter(Boolean).join(" ") || null),
      email: e.person.email ?? null,
      phone: e.person.phone ?? null,
      clientId: e.clientId ?? null,
      notes: e.notes ?? null,
      arrival: e.arrival ?? null,
      createdAt: e.at != null ? new Date(e.at) : null,
    });
    return { lead: res.lead, outcome: outcomeOf(res, false) };
  }
  if (e.channel === "corporate_outreach") {
    const res = upsertCorporateOutreachLead({
      outreachProspectId: e.outreachProspectId,
      pipelineId: e.pipelineId,
      campaign: e.campaign ?? null,
      firstName: e.person.firstName ?? null,
      lastName: e.person.lastName ?? null,
      fullName: e.person.fullName ?? null,
      email: e.person.email ?? null,
      phone: e.person.phone ?? null,
      notes: e.notes ?? null,
      actor: e.actor ?? "system",
      createdAt: e.at != null ? new Date(e.at) : null,
    });
    const entry = newLeadEntry(e, res.lead, {
      created: res.created,
      reopened: res.reopened,
      samePerson: res.samePerson,
    });
    if (entry) await logNewLead(entry.message, entry.meta);
    return { lead: res.lead, outcome: outcomeOf(res, res.reopened) };
  }

  const input = leadInputFor(e, now);
  const pairsWithDmCopy = isLeadAdSource(e, input);
  const res = upsertLead(input, { skipRecentDmLeads: pairsWithDmCopy });
  const { lead, created, samePerson } = res;
  let reopened = res.reopened;

  // The buyer's card is theirs: linked to the client the order was made for.
  if (e.channel === "online_order") {
    db.update(leads).set({ clientId: e.client.id }).where(eq(leads.id, lead.id)).run();
    try {
      copyLeadCustomFieldsToClient(lead.id, e.client.id, "lead_copy");
    } catch (err) {
      console.error(`[intake] lead #${lead.id}: custom field copy to client #${e.client.id} failed:`, err);
    }
  }

  // Dynamically capture any custom lead form questions (e.g. Meta Lead Ads
  // `field_data` -> `raw.answers`) as tenant custom fields on the lead, and
  // mirror them onto a linked or matching existing client without overwriting
  // manual staff edits. Never throws: the lead is already saved.
  const formAnswers = extractRawPayloadAnswers(e.raw);
  if (Object.keys(formAnswers).length > 0) {
    try {
      const cfSource = isLeadAdSource(e, input) ? "facebook" : "import";
      const written = saveEntityCustomFieldMap("lead", lead.id, formAnswers, cfSource);
      if (written > 0) {
        const targetClientId =
          lead.clientId ??
          findSameClient({ firstName: lead.firstName, email: lead.email, phone: lead.phone })?.id ??
          null;
        if (targetClientId != null) {
          copyLeadCustomFieldsToClient(lead.id, targetClientId, cfSource === "facebook" ? "facebook" : "lead_copy");
        }
      }
    } catch (err) {
      console.error(`[intake] lead #${lead.id}: custom field capture failed:`, err);
    }
  }
  if (e.channel === "website_form" && !created && !samePerson) {
    // The same form again (the same contact key): nothing the visitor typed
    // is lost, and a card the business wrote off is put back on the board
    // (lib/pipeline/stage.ts carries which roles qualify).
    appendLeadNotes(lead.id, `Repeat enquiry ${new Date(now).toISOString().slice(0, 10)}: ${(e.notes ?? "").replace(/\n/g, " · ")}`);
    reopened = reopenLostLead(lead.id, `Reopened by a repeat website enquiry from ${e.person.fullName ?? ""}`);
  }

  const entry = newLeadEntry(e, lead, { created, reopened, samePerson });
  if (entry) await logNewLead(entry.message, entry.meta);

  // Meta also sends a lead ad as a Messenger message. When that came in first
  // it is a lead of its own: it joins this one. Never costs the lead.
  if (pairsWithDmCopy && (created || reopened)) {
    try {
      joinRecentDmLead(lead, { now });
    } catch (err) {
      console.error(`[intake] lead #${lead.id}: joining its Messenger lead failed:`, err);
    }
  }

  sendMetaLeadEvent(e, lead, { created, samePerson }, now);
  return { lead, outcome: outcomeOf(res, reopened) };
}

/** The "lead.new" activity entry. Never throws: the lead is already saved. */
async function logNewLead(message: string, meta: object): Promise<void> {
  try {
    await logActivity("lead.new", message, meta);
  } catch (err) {
    console.error("[intake] lead.new activity entry failed:", err instanceof Error ? err.message : "error");
  }
}

function outcomeOf(res: UpsertLeadResult, reopened: boolean): EnquiryOutcome {
  if (res.created) return res.lead.inboxOnly ? "inbox_only" : "created";
  if (reopened) return "reopened";
  return res.samePerson ? "same_person" : "repeat_delivery";
}

/** The board a marketing campaign's leads go on, or null (the default board). */
function campaignBoard(campaignId: number | null | undefined): number | null {
  return campaignId != null ? pipelineForCampaign(campaignId)?.id ?? null : null;
}

/** A lead ad (direct, or posted in by an integration as source "facebook"): it pairs with a Messenger copy. */
function isLeadAdSource(e: Enquiry, input: NormalizedLeadInput): boolean {
  return e.channel === "lead_ad" || (e.channel === "inbound_integration" && (input.source ?? "").trim() === "facebook");
}

/** The lead store's input for one enquiry: the channel's source, source id, board and fields. */
function leadInputFor(e: Enquiry, now: number): NormalizedLeadInput {
  const p = e.person;
  const base: NormalizedLeadInput = {
    campaign: e.campaign,
    firstName: p.firstName,
    lastName: p.lastName,
    fullName: p.fullName,
    email: p.email,
    phone: p.phone,
    therapyInterest: e.therapyInterest,
    marketingConsent: e.consent,
    notes: e.notes,
    rawPayload: e.raw,
    arrival: e.arrival,
    pipelineId: campaignBoard(e.campaignId),
    actor: e.actor,
  };
  switch (e.channel) {
    case "lead_ad":
      return withMarketingCampaign({ ...base, marketingConsent: e.consent ?? "form", source: "facebook", sourceLeadId: e.metaLeadId }, e, now);
    case "inbound_integration": {
      const input = { ...base, marketingConsent: e.consent ?? "api", source: e.source ?? undefined, sourceLeadId: e.providerRef };
      return (input.source ?? "").trim() === "facebook" ? withMarketingCampaign(input, e, now) : input;
    }
    case "website_form":
      return {
        ...base,
        marketingConsent: e.consent ?? "form",
        source: "website",
        sourceLeadId: `website:${(p.email || p.phone || "").toLowerCase().replace(/\s+/g, "")}`,
        campaign: "Website enquiry",
      };
    case "campaign_signup":
      return {
        ...base,
        marketingConsent: e.consent ?? "form",
        source: "landing",
        sourceLeadId: `landing:${e.campaignId}:${(p.email || p.phone || "").toLowerCase()}`,
        pipelineId: campaignBoard(e.campaignId),
      };
    case "checkout":
      return { ...base, source: "checkout", sourceLeadId: `checkout:${e.offerId}:${p.email ?? p.phone}` };
    case "voucher_checkout":
      return {
        ...base,
        source: "checkout",
        sourceLeadId: `voucher-checkout:${(p.email || p.phone || String(e.orderId)).toLowerCase()}`,
      };
    case "online_order":
      return { ...base, source: "offer", sourceLeadId: `offer:${e.orderId}` };
    case "voucher_sale":
      return { ...base, source: "voucher", sourceLeadId: `voucher:${e.orderId}` };
    case "dm":
      // A direct message is a conversation, not a lead: it stays in the Inbox until someone adds them.
      return { ...base, source: e.platform, sourceLeadId: e.providerRef ?? null, inboxOnly: true };
    case "manual":
      return { ...base, source: "manual", actor: e.actor ?? "user" };
    case "adonis":
      return { ...base, source: e.source ?? "manual", actor: e.actor ?? "agent" };
    case "contacts":
      return e.from === "whatsapp"
        ? { ...base, source: "whatsapp", sourceLeadId: `wa:${(p.phone ?? "").replace(/^\+/, "")}`, actor: e.actor ?? "user" }
        : { ...base, source: "email", sourceLeadId: `email:${p.email ?? ""}`, actor: e.actor ?? "user" };
    case "inbox":
      return { ...base, source: "email", sourceLeadId: `email:${p.email ?? ""}`, actor: e.actor ?? "user" };
    case "demo_request":
      return { ...base, source: "website-demo", campaign: "adonisagent.ie" };
    case "corporate_outreach":
      return {
        ...base,
        source: "corporate_outreach",
        sourceLeadId: `outreach:${e.outreachProspectId}`,
        pipelineId: e.pipelineId,
        actor: e.actor ?? "system",
      };
  }
}

/**
 * Every Meta lead ad always records its campaign / ad set / ad ids in `arrival`
 * so Adonis attributes its downstream bookings, packages, memberships, and
 * desk payments back to the exact Meta campaign even when the campaign was
 * built in Meta Ads Manager and never manually linked to a marketing campaign.
 * When it IS linked to a marketing campaign (D7), it also takes that campaign's
 * name and board. Never costs the lead: a failed read leaves it as it came.
 */
function withMarketingCampaign(input: NormalizedLeadInput, e: Enquiry, now: number): NormalizedLeadInput {
  const raw = (e.raw && typeof e.raw === "object" ? e.raw : null) as { campaign_id?: unknown; adset_id?: unknown; ad_id?: unknown } | null;
  const arrival = input.arrival ?? leadFormArrival(raw, now);
  try {
    const campaign = marketingCampaignForMetaCampaign(typeof raw?.campaign_id === "string" ? raw.campaign_id : null);
    if (!campaign) return { ...input, arrival };
    return {
      ...input,
      campaign: campaign.name,
      pipelineId: pipelineForCampaign(campaign.id)?.id ?? input.pipelineId ?? null,
      arrival,
    };
  } catch (err) {
    console.error(`[intake] ${input.sourceLeadId ?? "lead"}: reading its marketing campaign failed:`, err);
    return { ...input, arrival };
  }
}

/**
 * An online purchase: a buyer already on this campaign's board (an earlier
 * purchase, or a lead with the same email who is the same person) gets their
 * card updated, never a second card that does not move. The client the order
 * was linked to wins; else a lead with the buyer's email whose first name is
 * compatible with the client's (a partner's card is not theirs). Null when
 * there is no such card: the usual intake follows.
 */
function buyerCardOnBoard(e: Extract<Enquiry, { channel: "online_order" }>): EnquiryResult | null {
  const sameBoard = campaignBoard(e.campaignId) ?? defaultPipelineId();
  const email = e.person.email?.trim().toLowerCase() || null;
  const clientId = e.client.id;
  const already = db
    .select({ id: leads.id, notes: leads.notes, inboxOnly: leads.inboxOnly, clientId: leads.clientId, firstName: leads.firstName, arrival: leads.arrival })
    .from(leads)
    .where(and(eq(leads.pipelineId, sameBoard), email ? or(eq(leads.clientId, clientId), sql`lower(${leads.email}) = ${email}`) : eq(leads.clientId, clientId)))
    .orderBy(sql`${leads.clientId} = ${clientId} desc`, desc(leads.id))
    .all()
    .find((l) => l.clientId === clientId || (l.clientId == null && firstNamesCompatible(l.firstName, e.client.firstName)));
  if (!already) return null;
  const note = e.notes ?? "";
  const nextArrival = mergeArrivalJson(already.arrival, e.arrival);
  db.update(leads)
    .set({
      clientId,
      notes: already.notes ? `${already.notes}\n${note}` : note,
      ...(nextArrival ? { arrival: nextArrival } : {}),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, already.id))
    .run();
  try {
    copyLeadCustomFieldsToClient(already.id, clientId, "lead_copy");
  } catch (err) {
    console.error(`[intake] lead #${already.id}: custom field copy to client #${clientId} failed:`, err);
  }
  // A buyer who had only written to the Inbox is a customer now: on the board.
  if (already.inboxOnly) addToPipeline(already.id, "system");
  return { lead: getLead(already.id)!, outcome: "same_person" };
}

/**
 * A form sent inside a Messenger or Instagram conversation (a lead ad's copy,
 * or a click-to-Messenger ad's form). While the conversation is Inbox-only it
 * joins a lead on the board from the last 24 hours that is the same enquiry
 * (the lead-ad form that came first), else any lead that is the same person
 * (which counts as an enquiry again). Otherwise the conversation's own lead
 * takes the details and goes on the board as a lead.
 */
async function formCopyArrived(e: Extract<Enquiry, { channel: "dm" }>, conv: { leadId: number; createdNow: boolean }): Promise<EnquiryResult> {
  const form = { firstName: e.person.firstName ?? null, lastName: e.person.lastName ?? null, email: e.person.email ?? null, phone: e.person.phone ?? null };
  if (e.platform !== "whatsapp" && isInboxOnly(conv.leadId)) {
    let joined: ReturnType<typeof joinFormCopyToSamePerson> | DmMoveResult | null = null;
    try {
      joined =
        joinFormCopyToEnquiry(conv.leadId, form, { createdNow: conv.createdNow, now: e.at }) ??
        joinFormCopyToSamePerson(conv.leadId, form, { createdNow: conv.createdNow, channel: e.platform });
    } catch (err) {
      // A failed join must never cost the enquiry: the conversation goes on the board below.
      console.error(`[intake] joining lead #${conv.leadId} to an earlier enquiry failed:`, err instanceof Error ? err.message : "error");
    }
    if (joined) {
      // The conversation has moved: never fill or board the card it left.
      const lead = getLead(joined.toLeadId) ?? getLead(conv.leadId);
      if (!lead) throw new Error(`Lead #${joined.toLeadId} not found.`);
      return { lead, outcome: "reopened" in joined && joined.reopened ? "reopened" : "same_person", joined };
    }
  }
  fillLeadContact(conv.leadId, form);
  // An ad's Messenger form is an enquiry: it goes on the board as a lead.
  const added = addToPipeline(conv.leadId, "system");
  const lead = added?.lead ?? getLead(conv.leadId);
  if (!lead) throw new Error(`Lead #${conv.leadId} not found.`);
  return { lead, outcome: added?.added ? "created" : "repeat_delivery" };
}

/** A lead's name for the activity log, else its email or phone. */
function leadLabel(lead: Lead): string {
  return [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || lead.email || lead.phone || "anonymous";
}

/**
 * The one "lead.new" activity entry per channel, or null when the channel
 * writes none (campaign sign-ups, checkouts, online orders, direct messages
 * and Adonis never did). Only a new lead is logged, except the website form,
 * whose every enquiry is.
 */
function newLeadEntry(e: Enquiry, lead: Lead, r: { created: boolean; reopened: boolean; samePerson: boolean }): { message: string; meta: object } | null {
  if (e.channel === "website_form") {
    const name = e.person.fullName ?? "";
    const message = r.created
      ? `Website enquiry: ${name}`
      : r.reopened
        ? `Repeat website enquiry reopened ${r.samePerson ? "the lead" : "a lost lead"}: ${name}`
        : `Repeat website enquiry: ${name}`;
    return { message, meta: { leadId: lead.id, programme: e.site.programme, siteId: e.site.id, created: r.created, reopened: r.reopened, about: e.site.about } };
  }
  if (!r.created) return null;
  const p = e.person;
  const meta = { leadId: lead.id };
  switch (e.channel) {
    case "lead_ad":
      return { message: `New lead via facebook: ${leadLabel(lead)}`, meta };
    case "inbound_integration":
      return { message: `New lead via ${lead.source}: ${leadLabel(lead)}${lead.therapyInterest ? ` · ${lead.therapyInterest}` : ""}`, meta };
    case "manual":
      return { message: `Lead added manually: ${p.firstName ?? ""} ${p.lastName ?? ""}`.trim(), meta };
    case "contacts":
      return { message: `Lead added from Contacts: ${p.fullName || (e.from === "whatsapp" ? p.phone : p.email) || ""}`.trim(), meta };
    case "inbox":
      return { message: `Lead added from the inbox: ${p.fullName || p.email || ""}`, meta };
    case "demo_request":
      return { message: `Demo request via adonisagent.ie: ${p.fullName ?? ""}${e.business ? ` (${e.business})` : ""}`, meta };
    case "corporate_outreach":
      return {
        message: `Corporate outreach prospect promoted: ${leadLabel(lead)}`,
        meta: { leadId: lead.id, outreachProspectId: e.outreachProspectId, pipelineId: lead.pipelineId },
      };
    default:
      return null;
  }
}

/**
 * Meta Conversions API: a website enquiry or campaign sign-up that is a new
 * lead, or the same person on file enquiring again (an older lead, a
 * GoHighLevel import), from a visitor who accepted advertising cookies, is
 * queued as a Lead event (lib/facebook/capi.ts); a re-enquiry under its own
 * event id. A repeat from a contact already on the board is not.
 */
function sendMetaLeadEvent(e: Enquiry, lead: Lead, r: { created: boolean; samePerson: boolean }, now: number): void {
  if (e.channel !== "website_form" && e.channel !== "campaign_signup") return;
  const tenantId = boundTenantId();
  if (tenantId == null) {
    console.warn(`[capi] lead ${lead.id}: no Lead event, the enquiry was not bound to a business (runWithTenant)`);
    return;
  }
  if (!r.created && !r.samePerson) {
    console.log(`[capi] tenant ${tenantId} lead ${lead.id}: no Lead event, a repeat enquiry from a contact already on the board`);
    return;
  }
  queueWebsiteLead({
    tenantId,
    ...(e.channel === "website_form" ? { siteId: e.site.id } : {}),
    leadId: lead.id,
    person: { email: lead.email, phone: lead.phone, firstName: lead.firstName, lastName: lead.lastName },
    ctx: e.adContext,
    contentName: e.channel === "website_form" ? "Website enquiry" : e.campaign ?? "",
    reenquiryAt: r.created ? null : now,
  });
}

/**
 * Staff put an Inbox conversation on the board as a lead (the Inbox's or the
 * Contacts page's "Add as lead"). Logged as a new lead only when it was not
 * on the board already. Null when there is no such lead.
 */
export async function conversationToBoard(leadId: number, from: { channel: "inbox" | "contacts" }): Promise<{ lead: Lead; added: boolean } | null> {
  const res = addToPipeline(leadId, "user");
  if (!res) return null;
  if (res.added) {
    const l = res.lead;
    const name = [l.firstName, l.lastName].filter(Boolean).join(" ");
    const message =
      from.channel === "inbox"
        ? `Lead added from the inbox: ${name.trim() || l.phone || "a conversation"}`
        : `Lead added from Contacts: ${name || l.phone || ""}`.trim();
    await logNewLead(message, { leadId });
  }
  return res;
}

/** One row of a bulk lead list (a CSV import). */
export interface ImportedEnquiry {
  person: EnquiryPerson;
  campaign?: string | null;
  therapyInterest?: string | null;
  notes?: string | null;
  /** The list's Date added. */
  createdAt?: Date | null;
  /** The client this person already is (lib/people same-person rule). */
  clientId?: number | null;
  actor?: StageActor;
}

export interface ImportRun {
  /** Start what a new lead in the column starts (flows, call, sequence). Off = quiet, never "waiting". */
  followUps: boolean;
  /** The board and column, looked up once for the whole list (importPlacement). */
  place: ImportPlacement;
  /** The same person among the leads, from the import's own index (lib/people personIndex: the same rule). */
  findLead: (want: PersonKeys) => Lead | undefined;
}

export interface ImportedEnquiryResult {
  lead: Lead;
  /** created; reopened = an Inbox-only conversation put on the board; same_person = an existing card. */
  outcome: Extract<EnquiryOutcome, "created" | "reopened" | "same_person">;
  /** An existing card had something filled in (or was put on the board). */
  filled: boolean;
}

export { importPlacement, type ImportPlacement };

/**
 * The bulk entry point: one row of a lead list, inside the caller's
 * transaction. The same same-person rule as enquiryArrived, run over the
 * import's own index so thousands of rows stay linear. The same person
 * already a lead has empty fields filled and nothing else (no note, alert or
 * move); a new lead lands in the chosen column with no new-lead alerts (the
 * import sends one summary), and with follow-ups only when asked for.
 */
export function importedEnquiry(row: ImportedEnquiry, run: ImportRun): ImportedEnquiryResult {
  const res = upsertImportedLead(
    {
      campaign: row.campaign,
      firstName: row.person.firstName,
      lastName: row.person.lastName,
      fullName: row.person.fullName,
      email: row.person.email,
      phone: row.person.phone,
      therapyInterest: row.therapyInterest,
      notes: row.notes,
      createdAt: row.createdAt,
      clientId: row.clientId,
      actor: row.actor,
    },
    run,
  );
  return { lead: res.lead, outcome: res.created ? "created" : res.reopened ? "reopened" : "same_person", filled: res.filled === true };
}

export interface OnlineBookingEnquiry {
  bookingId: number;
  clientId: number;
  siteId: number;
  adContext: AdContext;
  person: EnquiryPerson;
  therapyInterest?: string | null;
  campaign?: string | null;
  notes?: string | null;
  arrival?: Arrival | null;
  at?: number;
}

/**
 * A public self-booking arrived on `/book`: inherits any 30-day traced arrival
 * under Same person rules, links/upgrades an existing lead or creates a quiet
 * booked card when traced (never firing new-lead chase sequences), and queues
 * the Meta CAPI Lead event when advertising consent was granted.
 */
export function onlineBookingArrived(e: OnlineBookingEnquiry): { lead: Lead | null; created: boolean } {
  const now = e.at ?? Date.now();
  const firstName = e.person.firstName ?? null;
  const lastName = e.person.lastName ?? null;
  const email = e.person.email ?? null;
  const phone = e.person.phone ?? null;

  const { arrival } = resolveInheritedArrival({
    own: e.arrival ?? null,
    firstName,
    fullName: e.person.fullName ?? null,
    email,
    phone,
    clientId: e.clientId,
    now,
  });

  const res = upsertOnlineBookingLead({
    bookingId: e.bookingId,
    clientId: e.clientId,
    firstName,
    lastName,
    email,
    phone,
    therapyInterest: e.therapyInterest ?? null,
    campaign: e.campaign ?? arrival?.campaign ?? "Online booking",
    notes: e.notes ?? null,
    arrival,
  });

  if (e.adContext.consent) {
    const tenantId = boundTenantId();
    if (tenantId != null) {
      queueWebsiteLead({
        tenantId,
        siteId: e.siteId,
        leadId: res.lead?.id ?? e.bookingId,
        person: { email, phone, firstName, lastName },
        ctx: e.adContext,
        contentName: e.therapyInterest ? `Online booking: ${e.therapyInterest}` : "Online booking",
        ...(res.lead == null ? { reenquiryAt: now } : {}),
      });
    }
  }

  return res;
}

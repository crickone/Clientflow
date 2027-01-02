import "server-only";

import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { clientJourneyActorSuffix } from "@/lib/activity";
import { db } from "@/lib/db";
import {
  appointments,
  classSessions,
  clientMemberships,
  clientMessages,
  clients,
  giftVouchers,
  leadMessages,
  leadStageEvents,
  leads,
  offerOrders,
  offers,
  packages,
  payments,
  pipelineStages,
  sessionBookings,
  sessions,
  therapies,
} from "@/lib/db/schema";
import { describeArrival, parseArrival } from "@/lib/arrival";
import { isOnlinePurchasePayment, orderJourney, toMs, type JourneyEvent } from "@/lib/journeyModel";
import { listClientGymPackages } from "@/lib/sessionPackages";

const SOURCE_LABEL: Record<string, string> = {
  offer: "Bought online from a campaign page",
  landing: "Signed up on a campaign page",
  website: "Enquired on the website",
  facebook: "Facebook Lead Ad form",
  meta: "Facebook Lead Ad form",
  instagram: "Instagram",
  whatsapp: "WhatsApp message",
  manual: "Added by the team",
  voice: "Phone call",
};

const eur = (n: number) => `€${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)}`;
const excerpt = (s: string, n = 110) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Ad details a lead form integration sent along (Facebook Lead Ads via Make, etc.). */
function adDetails(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const pick = (re: RegExp) => {
      for (const [k, v] of Object.entries(o)) if (re.test(k) && typeof v === "string" && v.trim()) return v.trim();
      return null;
    };
    const parts = [pick(/^campaign(_name)?$/i), pick(/^ad_?set(_name)?$/i), pick(/^ad(_name)?$/i), pick(/^form(_name)?$/i)].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  } catch {
    return null;
  }
}

/**
 * Everything between this client and the business, oldest first: how they
 * first got in touch (and how they arrived), pipeline moves, messages,
 * online purchases, payments, packages, memberships, vouchers bought,
 * bookings, treatments, classes (first and latest) and misses.
 * Their leads are the ones linked to them, or sharing their email or phone.
 */
export function getClientJourney(clientId: number): JourneyEvent[] {
  const client = db.select().from(clients).where(eq(clients.id, clientId)).get();
  if (!client) return [];
  const events: JourneyEvent[] = [];
  const therapyName = new Map(db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));

  // Leads: theirs by link, or by the same email or phone.
  const match = [eq(leads.clientId, clientId)];
  if (client.email) match.push(sql`lower(${leads.email}) = ${client.email.toLowerCase()}`);
  if (client.phone) match.push(eq(leads.phone, client.phone));
  const myLeads = db.select().from(leads).where(or(...match)).all();
  const leadIds = myLeads.map((l) => l.id);

  for (const l of myLeads) {
    const at = toMs(l.createdAt);
    if (at === null) continue;
    const how = l.arrival ? describeArrival(parseArrival(l.arrival)) : null;
    const ad = adDetails(l.rawPayload);
    const detail = [
      l.campaign && `Campaign: ${l.campaign}`,
      how && `Arrived from: ${how}`,
      ad && `Ad: ${ad}`,
      l.therapyInterest && `Interested in: ${l.therapyInterest}`,
      // An online purchase's note is written by the system, and the purchase
      // event already says it; a manual lead's note is the team's.
      l.notes && l.source !== "offer" && (l.source === "manual" ? `Note: ${excerpt(l.notes, 160)}` : `They wrote: “${excerpt(l.notes, 160)}”`),
    ]
      .filter(Boolean)
      .join("\n");
    events.push({ at, kind: "first-contact", title: SOURCE_LABEL[l.source] ?? `Came in via ${l.source}`, detail: detail || undefined });
  }

  if (leadIds.length) {
    const stageName = new Map(db.select({ id: pipelineStages.id, name: pipelineStages.name }).from(pipelineStages).all().map((s) => [s.id, s.name]));
    for (const e of db.select().from(leadStageEvents).where(inArray(leadStageEvents.leadId, leadIds)).all()) {
      const at = toMs(e.at);
      if (at === null || e.fromStageId === null) continue; // the entry stage is the first contact itself
      const to = stageName.get(e.toStageId) ?? "another stage";
      const who = clientJourneyActorSuffix(e.actor);
      events.push({ at, kind: "stage", title: `Moved to ${to}${who ? ` ${who}` : ""}`, detail: `From ${stageName.get(e.fromStageId) ?? "a previous stage"}` });
    }
    for (const m of db.select().from(leadMessages).where(inArray(leadMessages.leadId, leadIds)).all()) {
      const at = toMs(m.sentAt ?? m.createdAt);
      if (at === null || m.direction === "note") continue;
      events.push({
        at,
        kind: m.direction === "inbound" ? "message-in" : "message-out",
        title: `${m.direction === "inbound" ? "They messaged" : "We messaged"}${m.channel ? ` (${m.channel})` : ""}`,
        detail: excerpt(m.content),
      });
    }
  }

  for (const m of db.select().from(clientMessages).where(eq(clientMessages.clientId, clientId)).all()) {
    const at = toMs(m.sentAt ?? m.createdAt);
    if (at === null) continue;
    events.push({
      at,
      kind: m.direction === "inbound" ? "message-in" : "message-out",
      title: `${m.direction === "inbound" ? "They messaged" : "We messaged"}${m.channel ? ` (${m.channel})` : ""}`,
      detail: excerpt(m.content),
    });
  }

  const clientAt = toMs(client.createdAt);
  if (clientAt !== null) events.push({ at: clientAt, kind: "client", title: "Became a client" });

  for (const o of db
    .select({ o: offerOrders, title: offers.title })
    .from(offerOrders)
    .innerJoin(offers, eq(offers.id, offerOrders.offerId))
    .where(and(eq(offerOrders.clientId, clientId), inArray(offerOrders.status, ["paid", "refunded"])))
    .all()) {
    const at = toMs(o.o.paidAt ?? o.o.createdAt);
    if (at === null) continue;
    events.push({
      at,
      kind: "purchase",
      title: `Bought ${o.title} online, ${eur(o.o.amountCents / 100)}`,
      detail: o.o.status === "refunded" ? "Later refunded" : undefined,
    });
  }

  for (const p of db.select().from(payments).where(eq(payments.clientId, clientId)).all()) {
    if (isOnlinePurchasePayment(p.notes)) continue;
    const at = toMs(p.createdAt);
    if (at === null) continue;
    events.push({ at, kind: "payment", title: `Paid ${eur(p.amountEur)}${p.paymentMethod ? ` by ${p.paymentMethod.replace("_", " ")}` : ""}`, detail: p.notes ?? undefined });
  }

  for (const k of db.select().from(packages).where(eq(packages.clientId, clientId)).all()) {
    if (/^Bought online/.test(k.notes ?? "")) continue; // the purchase event covers it
    const at = toMs(k.purchaseDate);
    if (at === null) continue;
    events.push({ at, kind: "package", title: `Started ${k.packageName}`, detail: `${k.totalSessions} sessions${k.pricePaidEur ? `, ${eur(k.pricePaidEur)}` : ""}` });
  }

  for (const a of db.select().from(appointments).where(eq(appointments.clientId, clientId)).all()) {
    let names = "an appointment";
    try {
      const ids = JSON.parse(a.therapyIds || "[]") as number[];
      const n = ids.map((id) => therapyName.get(id)).filter(Boolean);
      if (n.length) names = n.join(" + ");
    } catch {
      /* keep the generic name */
    }
    const when = `${new Date(`${a.date}T12:00:00Z`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })} at ${a.startTime}`;
    const booked = toMs(a.createdAt);
    if (booked !== null) events.push({ at: booked, kind: "booked", title: `Booked ${names}`, detail: `For ${when}` });
    const slot = toMs(`${a.date}T${a.startTime}:00`);
    if (slot !== null && (a.status === "no_show" || a.status === "cancelled")) {
      events.push({ at: slot, kind: "missed", title: `${a.status === "no_show" ? "Didn't come to" : "Cancelled"} ${names}`, detail: when });
    }
  }

  for (const s of db.select().from(sessions).where(eq(sessions.clientId, clientId)).all()) {
    const at = toMs(s.date);
    if (at === null) continue;
    events.push({
      at,
      kind: "treatment",
      title: `Had ${therapyName.get(s.therapyId) ?? "a treatment"}`,
      detail: [s.durationMinutes ? `${s.durationMinutes} min` : "", s.therapistNotes ? excerpt(s.therapistNotes) : ""].filter(Boolean).join(" · ") || undefined,
    });
  }

  // Gym side. Class packages and memberships (records-only, lib/sessionPackages
  // and lib/memberships), dated by their start; an ended membership by when it left active.
  // A package's start is the ledger's: a package that waited for its first
  // booking starts on that class.
  for (const k of listClientGymPackages(clientId)) {
    const at = toMs(k.startDate);
    if (at === null) continue;
    const size = k.unlimitedSessions ? "Unlimited sessions" : `${k.sessionsTotal} sessions`;
    events.push({ at, kind: "package", title: `Started ${k.packageName}`, detail: `${size}${k.priceCents ? `, ${eur(k.priceCents / 100)}` : ""}` });
  }
  for (const m of db.select().from(clientMemberships).where(eq(clientMemberships.clientId, clientId)).all()) {
    const at = toMs(m.startDate);
    if (at !== null) events.push({ at, kind: "package", title: `Started the ${m.membershipName} membership`, detail: m.priceCents ? `${eur(m.priceCents / 100)} a period` : undefined });
    const ended = m.status !== "active" ? toMs(m.endedAt) : null;
    if (ended !== null) events.push({ at: ended, kind: "package", title: `${m.membershipName} membership ${m.status === "cancelled" ? "cancelled" : "ended"}` });
  }

  // Vouchers they bought at the desk or online (the voucher's own row; no payment row is written for a sale).
  for (const v of db
    .select()
    .from(giftVouchers)
    .where(and(eq(giftVouchers.purchaserClientId, clientId), isNull(giftVouchers.cancelledAt)))
    .all()) {
    const at = toMs(v.createdAt) ?? toMs(v.purchaseDate);
    if (at === null) continue;
    const what = v.kind === "treatment" ? `a voucher for ${therapyName.get(v.therapyId ?? -1) ?? "a treatment"}` : `a ${eur(v.valueEur)} voucher`;
    events.push({
      at,
      kind: "purchase",
      title: `Bought ${what}${v.source === "online" ? " online" : " at the desk"}`,
      detail: v.recipientName ? `For ${v.recipientName}` : undefined,
    });
  }

  // Classes attended: the first and the latest, with the count, so a weekly
  // regular does not fill the timeline.
  const attended = db
    .select({ date: classSessions.date, startTime: classSessions.startTime, name: classSessions.name })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(and(eq(sessionBookings.clientId, clientId), eq(sessionBookings.status, "attended")))
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all();
  if (attended.length) {
    const first = attended[0];
    const firstAt = toMs(`${first.date}T${first.startTime}:00`);
    if (firstAt !== null) events.push({ at: firstAt, kind: "treatment", title: `Came to their first class, ${first.name}` });
    if (attended.length > 1) {
      const latest = attended[attended.length - 1];
      const latestAt = toMs(`${latest.date}T${latest.startTime}:00`);
      if (latestAt !== null) events.push({ at: latestAt, kind: "treatment", title: `Came to ${latest.name}, their latest class`, detail: `${attended.length} classes attended in all` });
    }
  }

  return orderJourney(events);
}

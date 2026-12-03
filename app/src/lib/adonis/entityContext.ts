import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import {
  adCampaigns,
  adonisActions,
  appointments,
  campaigns,
  clients,
  leadMessages,
  leads,
  packages,
  payments,
  pipelineStages,
  therapies,
} from "@/lib/db/schema";
import { directoryFacts } from "@/lib/clients/directory";
import { computeClientChurnMap } from "@/lib/retention/clientChurn";
import type { Vocab } from "@/lib/vocabulary";
import {
  parseEntityRoute,
  type ResolvedScreenContext,
} from "./pageContext";

function clamp(text: string, max = 1400): string {
  const s = text.trim();
  return s.length <= max ? s : `${s.slice(0, max - 3)}...`;
}

/**
 * Resolves live tenant-scoped record details for the screen the staff member
 * is currently viewing (`/clients/:id`, `/leads/:id`, `/appointments/:id`,
 * `/campaigns/:id`, `/marketing/ads/:id`). Returns null if the route is not an
 * entity screen or the record does not belong to `tenantId`.
 */
export function resolveEntityContext(
  tenantId: number,
  pathname: string | null | undefined,
  vocab: Vocab,
  nowMs = Date.now(),
): ResolvedScreenContext | null {
  const ref = parseEntityRoute(pathname);
  if (!ref) return null;
  const db = getTenantDbById(tenantId);

  if (ref.entityType === "client") {
    const client = db.select().from(clients).where(eq(clients.id, ref.entityId)).get();
    if (!client) return null;

    const fullName = `${client.firstName} ${client.lastName}`.trim() || `${vocab.member} #${client.id}`;
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const factsMap = directoryFacts(nowMs, db);
    const fact = factsMap.get(client.id);
    const churn = computeClientChurnMap([client.id], factsMap, nowMs, db).get(client.id);

    const therapyMap = new Map(
      db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]),
    );
    const clientPkgs = db
      .select()
      .from(packages)
      .where(and(eq(packages.clientId, client.id), eq(packages.isActive, true)))
      .all();
    const activeUnused = clientPkgs.filter(
      (p) => p.expiryDate >= todayIso && p.sessionsUsed < p.totalSessions,
    );

    const pendingActions = db
      .select({ id: adonisActions.id, title: adonisActions.title, status: adonisActions.status })
      .from(adonisActions)
      .where(
        and(
          eq(adonisActions.targetType, "client"),
          eq(adonisActions.targetId, String(client.id)),
          inArray(adonisActions.status, ["pending", "held"]),
        ),
      )
      .limit(3)
      .all();

    const subParts: string[] = [];
    if (activeUnused.length > 0) {
      const totalLeft = activeUnused.reduce((s, p) => s + (p.totalSessions - p.sessionsUsed), 0);
      subParts.push(`${totalLeft} unused package credit${totalLeft === 1 ? "" : "s"}`);
    }
    if (fact?.next) subParts.push(`Next visit ${fact.next.date}`);
    else if (fact?.last) subParts.push(`Last visit ${fact.last.date}`);
    if (churn && churn.band === "high") subParts.push("High churn risk");

    const lines: string[] = [
      `Entity: ${vocab.member} #${client.id} — ${fullName}`,
      `Contact: phone ${client.phone || "none"}, email ${client.email || "none"}`,
      fact?.last ? `Last visit: ${fact.last.date}${fact.last.name ? ` (${fact.last.name})` : ""}` : "Last visit: none recorded",
      fact?.next ? `Next upcoming visit: ${fact.next.date}${fact.next.name ? ` (${fact.next.name})` : ""}` : "Next upcoming visit: none booked",
    ];
    if (clientPkgs.length > 0) {
      lines.push(
        "Packages: " +
          clientPkgs
            .map((p) => {
              const tName = therapyMap.get(p.therapyId) ?? "Service";
              return `${p.packageName} (${tName}: ${p.sessionsUsed}/${p.totalSessions} used, expires ${p.expiryDate})`;
            })
            .join("; "),
      );
    }
    if (churn) {
      lines.push(
        `Retention risk: ${churn.band} (${churn.score}/100)${churn.signals.length ? ` — ${churn.signals.join(", ")}` : ""}`,
      );
    }
    if (pendingActions.length > 0) {
      lines.push(
        "Open Action Queue items for this client: " +
          pendingActions.map((a) => `#${a.id} ${a.title} (${a.status})`).join("; "),
      );
    }

    const suggestions = [
      activeUnused.length > 0
        ? `Book ${fullName}'s remaining ${activeUnused[0]!.packageName} credit`
        : `Book a next session for ${fullName}`,
      `Draft a warm personal WhatsApp check-in for ${fullName}`,
      `Summarize ${fullName}'s visits, packages, and spend`,
    ];

    return {
      entityType: "client",
      entityId: client.id,
      chipLabel: fullName,
      subtitle: subParts.join(" · ") || `${vocab.member} profile`,
      suggestions,
      promptContext: clamp(lines.join("\n")),
    };
  }

  if (ref.entityType === "lead") {
    const lead = db.select().from(leads).where(eq(leads.id, ref.entityId)).get();
    if (!lead) return null;

    const fullName = `${lead.firstName ?? ""} ${lead.lastName ?? ""}`.trim() || `Lead #${lead.id}`;
    const stageRow =
      lead.stageId != null
        ? db.select({ name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, lead.stageId)).get()
        : null;
    const recentMsgs = db
      .select({ direction: leadMessages.direction, content: leadMessages.content, createdAt: leadMessages.createdAt })
      .from(leadMessages)
      .where(eq(leadMessages.leadId, lead.id))
      .orderBy(desc(leadMessages.createdAt))
      .limit(3)
      .all();

    const stageLabel = stageRow?.name ?? lead.pipelineStage.replace(/_/g, " ");
    const lines: string[] = [
      `Entity: Lead #${lead.id} — ${fullName}`,
      `Stage: ${stageLabel} · Source: ${lead.source}${lead.campaign ? ` (${lead.campaign})` : ""}`,
      `Contact: phone ${lead.phone || "none"}, email ${lead.email || "none"}`,
    ];
    if (lead.therapyInterest) lines.push(`Interest: ${lead.therapyInterest}`);
    if (lead.notes) lines.push(`Notes: ${lead.notes.slice(0, 220)}`);
    if (recentMsgs.length > 0) {
      lines.push(
        "Recent messages: " +
          [...recentMsgs]
            .reverse()
            .map((m) => `[${m.direction}] ${m.content.slice(0, 120)}`)
            .join(" | "),
      );
    }

    return {
      entityType: "lead",
      entityId: lead.id,
      chipLabel: `${fullName} (Lead)`,
      subtitle: `${stageLabel} · ${lead.source}`,
      suggestions: [
        `Draft the next follow-up message for ${fullName}`,
        `Suggest the best intro slot to offer ${fullName} this week`,
        `Summarize ${fullName}'s enquiry and conversation history`,
      ],
      promptContext: clamp(lines.join("\n")),
    };
  }

  if (ref.entityType === "appointment") {
    const appt = db.select().from(appointments).where(eq(appointments.id, ref.entityId)).get();
    if (!appt) return null;

    const client = db.select().from(clients).where(eq(clients.id, appt.clientId)).get();
    const clientName = client ? `${client.firstName} ${client.lastName}`.trim() : `${vocab.member} #${appt.clientId}`;
    const tIds = (() => {
      try {
        return JSON.parse(appt.therapyIds || "[]") as number[];
      } catch {
        return [];
      }
    })();
    const tMap = new Map(
      db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]),
    );
    const serviceNames = tIds.map((id) => tMap.get(id)).filter(Boolean).join(", ") || vocab.service;
    const payRows = db
      .select({ paymentMethod: payments.paymentMethod, amountEur: payments.amountEur, packageId: payments.packageId })
      .from(payments)
      .where(eq(payments.appointmentId, appt.id))
      .all();

    const lines = [
      `Entity: Appointment #${appt.id} for ${clientName} (client #${appt.clientId})`,
      `When: ${appt.date} ${appt.startTime}–${appt.endTime} · Status: ${appt.status}`,
      `Service(s): ${serviceNames} · Value: EUR ${appt.totalPriceEur ?? 0}`,
      payRows.length > 0
        ? `Payment: ${payRows.map((p) => `${p.paymentMethod} (EUR ${p.amountEur}${p.packageId ? `, pkg #${p.packageId}` : ""})`).join(", ")}`
        : "Payment: none recorded",
    ];
    if (appt.notes) lines.push(`Notes: ${appt.notes.slice(0, 200)}`);

    return {
      entityType: "appointment",
      entityId: appt.id,
      chipLabel: `${clientName} · ${appt.date}`,
      subtitle: `${serviceNames} · ${appt.startTime} (${appt.status.replace(/_/g, " ")})`,
      suggestions: [
        `Reschedule ${clientName}'s ${appt.date} ${serviceNames} appointment`,
        `Draft a quick confirmation or follow-up text to ${clientName}`,
        `Check ${clientName}'s remaining package credits and receipts`,
      ],
      promptContext: clamp(lines.join("\n")),
    };
  }

  if (ref.entityType === "campaign") {
    const camp = db.select().from(campaigns).where(eq(campaigns.id, ref.entityId)).get();
    if (!camp) return null;

    const lines = [
      `Entity: Marketing Campaign #${camp.id} — ${camp.name}`,
      `Status: ${camp.status}${camp.startsOn ? ` · Dates: ${camp.startsOn} to ${camp.endsOn ?? "open"}` : ""}`,
    ];
    if (camp.offer) lines.push(`Offer: ${camp.offer.slice(0, 240)}`);

    return {
      entityType: "campaign",
      entityId: camp.id,
      chipLabel: camp.name,
      subtitle: `Campaign · ${camp.status}`,
      suggestions: [
        `How is "${camp.name}" performing on leads, cash, and ROAS?`,
        `What is scheduled next for "${camp.name}"?`,
        `Draft a fresh follow-up email or social post for "${camp.name}"`,
      ],
      promptContext: clamp(lines.join("\n")),
    };
  }

  if (ref.entityType === "ad_campaign") {
    const adCamp = db.select().from(adCampaigns).where(eq(adCampaigns.id, ref.entityId)).get();
    if (!adCamp) return null;

    const lines = [
      `Entity: Meta Ad Campaign #${adCamp.id} — ${adCamp.name}`,
      `Status: ${adCamp.status} · Objective: ${adCamp.objective}`,
    ];
    if (adCamp.insights) lines.push(`Latest insights JSON: ${adCamp.insights.slice(0, 400)}`);

    return {
      entityType: "ad_campaign",
      entityId: adCamp.id,
      chipLabel: adCamp.name,
      subtitle: `Meta Ads · ${adCamp.status}`,
      suggestions: [
        `Break down performance and CPA on "${adCamp.name}"`,
        `Should we adjust daily budget or pause weak ad sets on "${adCamp.name}"?`,
        `Draft a new ad angle for "${adCamp.name}"`,
      ],
      promptContext: clamp(lines.join("\n")),
    };
  }

  return null;
}

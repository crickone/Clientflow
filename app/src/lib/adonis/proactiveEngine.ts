import "server-only";

import { and, desc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  adCampaigns,
  appointments,
  classSessions,
  clients,
  googleReviews,
  leadMessages,
  leads,
  packages,
  pipelineStages,
  sessionBookings,
  therapies,
} from "@/lib/db/schema";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getSchedulingMode } from "@/lib/settings";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { offer } from "@/lib/scheduling/bookingRules";
import { directoryFacts } from "@/lib/clients/directory";
import { computeClientChurnMap } from "@/lib/retention/clientChurn";
import { draftFollowup } from "@/lib/ai/draftFollowup";
import { draftReviewReply } from "@/lib/ai/draftReviewReply";
import { buildClosedLoopRecommendations, type AdSetPerformanceInput, type ServiceCapacityInput } from "@/lib/ads/closedLoopModel";
import type { CampaignSpec } from "@/lib/ads/spec";
import { getAutonomyPolicyForTenant } from "./autonomyStore";
import { evaluateAutonomy, type AutonomyEvaluation } from "./autonomyPolicy";
import { localDateAndTime } from "./morningBriefModel";
import {
  buildProactivePushAlert,
  type ProactiveActionPayload,
  type ProactiveActionRecord,
  type ProactiveDomain,
} from "./proactiveModel";
import { notify } from "@/lib/notifications/notify";
import {
  countProactiveOutreachToday,
  createProactiveAction,
  expireStaleProactiveActions,
  getLastAdScanDate,
  getLastProactiveScanAt,
  hasActiveOrRecentDedupe,
  setLastAdScanDate,
  setLastProactiveScanAt,
  wasContactedProactivelyWithinDays,
} from "./proactiveStore";
import { executeProactiveAction, type ProviderDispatchFn } from "./proactiveExecutor";

const SCAN_INTERVAL_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

export interface ProactiveScanSummary {
  expired: number;
  created: number;
  autoExecuted: number;
  held: number;
  shadowLogged: number;
  byDomain: Record<ProactiveDomain, number>;
}

export interface RunProactiveScanOptions {
  nowMs?: number;
  /** Skip external LLM drafting calls (uses clean deterministic copy). Useful for tests. */
  skipAi?: boolean;
  /** Force the once-daily ad budget guard scan even if already run today. */
  forceAdScan?: boolean;
  /** Skip emitting admin push notifications (e.g. during automated tests). */
  skipPush?: boolean;
  /** Test seam passed to the gated executor when autopilot fires. */
  dispatchOverride?: ProviderDispatchFn;
}

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const dt = new Date(`${dateIso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function validPhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7;
}

function formatReadableDay(dateIso: string, todayIso: string): string {
  if (dateIso === todayIso) return "today";
  if (dateIso === shiftIsoDate(todayIso, 1)) return "tomorrow";
  const dt = new Date(`${dateIso}T12:00:00Z`);
  return dt.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" });
}

function fallbackReviewReply(reviewer: string, rating: number, businessName: string, phone: string | null): string {
  const first = reviewer.trim().split(/\s+/)[0] || "";
  const hi = first && /^[A-Za-z][A-Za-z'-]{1,20}$/.test(first) ? `Hi ${first},` : "Hi there,";
  if (rating <= 3) {
    const contact = phone ? ` on ${phone}` : " directly";
    return `${hi} thank you for taking the time to share your feedback. We are sorry your experience fell short of what you expected and would really appreciate the chance to speak with you${contact} so we can make things right.\n\n${businessName}`;
  }
  return `${hi} thank you so much for your kind review — we really appreciate you taking the time to share your experience and look forward to welcoming you back soon.\n\n${businessName}`;
}

/**
 * Runs a full deterministic-first proactive scan for one tenant across:
 * 1. Open Slot & Cancellation Fill (`slot_fill_outreach`)
 * 2. At-Risk Member & No-Show Win-Back (`churn_recovery`)
 * 3. Quiet Hot-Lead Follow-Up (`lead_rescue`)
 * 4. Unanswered Google Reviews (`review_replies`)
 * 5. Closed-Loop Paid Ad Budget Guard (`ad_budget_shift`)
 *
 * (Inbox replies are recorded live by `triagePipeline.ts` on inbound messages.)
 */
export async function runProactiveScan(
  tenantId: number,
  opts: RunProactiveScanOptions = {},
): Promise<ProactiveScanSummary> {
  return runWithTenant(tenantId, async () => {
    const nowMs = opts.nowMs ?? Date.now();
    const { dateIso: todayIso, hm: nowHm } = localDateAndTime(nowMs, "Europe/Dublin");
    const tomorrowIso = shiftIsoDate(todayIso, 1);
    const db = getTenantDbById(tenantId);
    const policy = getAutonomyPolicyForTenant(tenantId);
    const business = getBusinessProfile();
    const businessName = business.businessName?.trim() || "the studio";
    const businessPhone = business.phone?.trim() || null;

    const expired = expireStaleProactiveActions(tenantId, nowMs);
    let alreadySentToday = countProactiveOutreachToday(tenantId, nowMs);
    const newlyCreated: ProactiveActionRecord[] = [];

    const summary: ProactiveScanSummary = {
      expired,
      created: 0,
      autoExecuted: 0,
      held: 0,
      shadowLogged: 0,
      byDomain: {
        slot_fill_outreach: 0,
        churn_recovery: 0,
        lead_rescue: 0,
        review_replies: 0,
        ad_budget_shift: 0,
        inbox_replies: 0,
      },
    };

    const allTherapies = db
      .select()
      .from(therapies)
      .where(eq(therapies.isActive, true))
      .all();
    const therapyById = new Map(allTherapies.map((t) => [t.id, t]));
    const medianPriceCents = (() => {
      const prices = allTherapies
        .map((t) => Math.round((t.defaultPriceEur || 0) * 100))
        .filter((p) => p > 0)
        .sort((a, b) => a - b);
      return prices.length > 0 ? prices[Math.floor(prices.length / 2)]! : 6000;
    })();

    const recordCandidate = async (args: {
      domain: ProactiveDomain;
      dedupeKey: string;
      dedupeWindowMs?: number;
      priority: number;
      confidence: number;
      targetType: "client" | "lead" | "google_review" | "ad_set";
      targetId: string;
      targetLabel: string;
      title: string;
      rationale: string;
      previewText: string;
      payload: ProactiveActionPayload;
      expectedValueCents: number;
      minutesSaved: number;
      expiresAt?: number | null;
      reviewRating?: number | null;
      sensitive?: boolean;
      adSpendDelta?: { deltaPct: number; deltaCents: number; alreadyShiftedTodayCents?: number };
    }): Promise<ProactiveActionRecord | null> => {
      if (hasActiveOrRecentDedupe(tenantId, args.domain, args.dedupeKey, args.dedupeWindowMs ?? 7 * DAY_MS, nowMs)) {
        return null;
      }

      const evaluation: AutonomyEvaluation = evaluateAutonomy({
        domain: args.domain,
        policy,
        confidence: args.confidence,
        outboundText: args.payload.kind === "ad_budget_shift" ? null : args.previewText,
        sensitive: args.sensitive,
        reviewRating: args.reviewRating,
        nowMs,
        alreadySentProactiveToday: alreadySentToday,
        adSpendDelta: args.adSpendDelta,
      });

      const initialStatus =
        evaluation.verdict === "hold_for_human"
          ? "held"
          : evaluation.verdict === "log_shadow"
            ? "shadow"
            : "pending";

      const created = createProactiveAction(tenantId, {
        domain: args.domain,
        dedupeKey: args.dedupeKey,
        status: initialStatus,
        priority: args.priority,
        confidence: args.confidence,
        targetType: args.targetType,
        targetId: args.targetId,
        targetLabel: args.targetLabel,
        title: args.title,
        rationale: args.rationale,
        previewText: args.previewText,
        payload: args.payload,
        expectedValueCents: args.expectedValueCents,
        minutesSaved: args.minutesSaved,
        autonomyTier: policy.tiers[args.domain],
        guardrailReasons: evaluation.guardrailReasons,
        createdAt: nowMs,
        expiresAt: args.expiresAt ?? null,
      });

      summary.created++;
      summary.byDomain[args.domain]++;
      if (initialStatus === "held") summary.held++;
      if (initialStatus === "shadow") summary.shadowLogged++;

      if (evaluation.verdict === "execute_now") {
        const exec = await executeProactiveAction(tenantId, created.id, {
          mode: "autopilot",
          nowMs,
          dispatchOverride: opts.dispatchOverride,
        });
        if (exec.ok) {
          summary.autoExecuted++;
          if (
            args.domain === "slot_fill_outreach" ||
            args.domain === "churn_recovery" ||
            args.domain === "lead_rescue"
          ) {
            alreadySentToday++;
          }
        } else if (exec.heldByGuardrail) {
          summary.held++;
          if (exec.action) newlyCreated.push(exec.action);
        }
        return exec.action ?? created;
      }

      newlyCreated.push(created);
      return created;
    };

    const allClients = db.select().from(clients).all();
    const clientById = new Map(allClients.map((c) => [c.id, c]));
    const facts = directoryFacts(nowMs, db);
    const mode = getSchedulingMode();

    // ── Detector 1: Open Slot & Cancellation Fill (`slot_fill_outreach`) ────
    try {
      const openTargets: Array<{
        dateIso: string;
        timeHm: string;
        serviceName: string;
        therapyId: number | null;
        priceCents: number;
      }> = [];

      if (mode === "appointments") {
        const checkDates = [todayIso, tomorrowIso];
        for (const d of checkDates) {
          const plan = dayPlan(d);
          if (!plan.hours) continue;
          const primaryTherapy = allTherapies[0];
          const dur = primaryTherapy?.defaultDurationMinutes ?? 60;
          const offered = offer(plan, {
            therapyIds: primaryTherapy ? [primaryTherapy.id] : [],
            durationMinutes: dur,
          });
          const freeTimes = offered.times
            .filter((t) => t.free && (d > todayIso || t.time > nowHm))
            .slice(0, 2);
          for (const slot of freeTimes) {
            openTargets.push({
              dateIso: d,
              timeHm: slot.time,
              serviceName: primaryTherapy?.name ?? "session",
              therapyId: primaryTherapy?.id ?? null,
              priceCents: primaryTherapy ? Math.round((primaryTherapy.defaultPriceEur || 0) * 100) || medianPriceCents : medianPriceCents,
            });
          }
        }
      } else {
        // Timetable mode: under-filled classes in the next 48 hours
        const upcomingClasses = db
          .select()
          .from(classSessions)
          .where(
            and(
              gte(classSessions.date, todayIso),
              lte(classSessions.date, tomorrowIso),
              eq(classSessions.status, "scheduled"),
            ),
          )
          .all();
        for (const cs of upcomingClasses) {
          if (cs.date === todayIso && cs.startTime <= nowHm) continue;
          const bookedCount = db
            .select({ id: sessionBookings.id })
            .from(sessionBookings)
            .where(
              and(
                eq(sessionBookings.sessionId, cs.id),
                inArray(sessionBookings.status, ["booked", "attended"]),
              ),
            )
            .all().length;
          if (cs.capacity > 0 && bookedCount < cs.capacity) {
            openTargets.push({
              dateIso: cs.date,
              timeHm: cs.startTime,
              serviceName: cs.name,
              therapyId: null,
              priceCents: medianPriceCents,
            });
          }
          if (openTargets.length >= 3) break;
        }
      }

      if (openTargets.length > 0) {
        // Prefer warm clients with active unused package credits and no upcoming booking.
        const activePkgs = db
          .select()
          .from(packages)
          .where(and(eq(packages.isActive, true), gte(packages.expiryDate, todayIso)))
          .all()
          .filter((p) => p.sessionsUsed < p.totalSessions);

        const candidateClientIds: number[] = [];
        const seenClients = new Set<number>();
        for (const p of activePkgs) {
          if (!seenClients.has(p.clientId)) {
            seenClients.add(p.clientId);
            candidateClientIds.push(p.clientId);
          }
        }
        // Fallback to recent returning clients if no active unused package holders
        for (const c of allClients) {
          if (candidateClientIds.length >= 12) break;
          if (!seenClients.has(c.id) && facts.get(c.id)?.last) {
            seenClients.add(c.id);
            candidateClientIds.push(c.id);
          }
        }

        let slotFillCreated = 0;
        for (const cid of candidateClientIds) {
          if (slotFillCreated >= 3) break;
          const client = clientById.get(cid);
          if (!client || !validPhone(client.phone)) continue;
          if (facts.get(cid)?.next) continue; // already has an upcoming booking
          if (wasContactedProactivelyWithinDays(tenantId, "client", String(cid), 7, nowMs)) continue;

          const matchingPkg = activePkgs.find((p) => p.clientId === cid);
          const slot =
            openTargets.find((s) => matchingPkg && s.therapyId === matchingPkg.therapyId) ??
            openTargets[slotFillCreated % openTargets.length]!;
          const serviceLabel =
            (matchingPkg ? therapyById.get(matchingPkg.therapyId)?.name : null) ?? slot.serviceName;
          const dayWord = formatReadableDay(slot.dateIso, todayIso);
          const firstName = client.firstName.trim() || "there";
          const creditNote = matchingPkg
            ? ` You still have ${matchingPkg.totalSessions - matchingPkg.sessionsUsed} session${matchingPkg.totalSessions - matchingPkg.sessionsUsed === 1 ? "" : "s"} left on your ${matchingPkg.packageName} pack.`
            : "";
          const msg = `Hi ${firstName}, a ${serviceLabel} slot just opened up ${dayWord} at ${slot.timeHm}.${creditNote} Reply YES if you would like me to hold it for you.\n\n${businessName}`;
          const expiresAt = Date.parse(`${slot.dateIso}T${slot.timeHm}:00Z`) || nowMs + 24 * 3_600_000;

          const created = await recordCandidate({
            domain: "slot_fill_outreach",
            dedupeKey: `slot_fill:${cid}:${slot.dateIso}`,
            priority: 92,
            confidence: 0.91,
            targetType: "client",
            targetId: String(cid),
            targetLabel: `${client.firstName} ${client.lastName}`.trim(),
            title: `Fill ${dayWord} ${slot.timeHm} ${serviceLabel} slot`,
            rationale: matchingPkg
              ? `Open ${dayWord} ${slot.timeHm} slot matches ${client.firstName}'s unused ${matchingPkg.packageName} credit with no upcoming visit.`
              : `Open ${dayWord} ${slot.timeHm} slot matches a recent returning client with no upcoming visit.`,
            previewText: msg,
            payload: {
              kind: "client_message",
              clientId: cid,
              text: msg,
              channel: "whatsapp",
              serviceName: serviceLabel,
              slotDate: slot.dateIso,
              slotTime: slot.timeHm,
            },
            expectedValueCents: slot.priceCents,
            minutesSaved: 5,
            expiresAt,
          });
          if (created) slotFillCreated++;
        }
      }
    } catch (err) {
      console.error(`[proactive] tenant ${tenantId} slot_fill detector failed:`, err);
    }

    // ── Detector 2: At-Risk Member & No-Show Win-Back (`churn_recovery`) ────
    try {
      const churnMap = computeClientChurnMap(
        allClients.map((c) => c.id),
        facts,
        nowMs,
        db,
      );
      const twoDaysAgoIso = shiftIsoDate(todayIso, -2);
      const recentNoShows = db
        .select({ clientId: appointments.clientId, date: appointments.date })
        .from(appointments)
        .where(
          and(
            eq(appointments.status, "no_show"),
            gte(appointments.date, twoDaysAgoIso),
            lte(appointments.date, todayIso),
          ),
        )
        .all();
      const noShowDateByClient = new Map<number, string>();
      for (const ns of recentNoShows) {
        if (!noShowDateByClient.has(ns.clientId)) noShowDateByClient.set(ns.clientId, ns.date);
      }

      const churnCandidates = allClients
        .filter((c) => validPhone(c.phone) && !facts.get(c.id)?.next)
        .map((c) => ({
          client: c,
          risk: churnMap.get(c.id),
          noShowDate: noShowDateByClient.get(c.id) ?? null,
        }))
        .filter((x) => x.noShowDate != null || (x.risk && x.risk.band === "high"))
        .sort((a, b) => {
          if (a.noShowDate && !b.noShowDate) return -1;
          if (!a.noShowDate && b.noShowDate) return 1;
          return (b.risk?.score ?? 0) - (a.risk?.score ?? 0);
        });

      const weekKey = `${todayIso.slice(0, 7)}-w${Math.ceil(Number(todayIso.slice(8, 10)) / 7)}`;
      let churnCreated = 0;
      for (const item of churnCandidates) {
        if (churnCreated >= 3) break;
        const cid = item.client.id;
        if (wasContactedProactivelyWithinDays(tenantId, "client", String(cid), 7, nowMs)) continue;

        const firstName = item.client.firstName.trim() || "there";
        const isNoShow = Boolean(item.noShowDate);
        const signals = item.risk?.signals.slice(0, 2).join("; ") || "attendance drop";
        const msg = isNoShow
          ? `Hi ${firstName}, we missed seeing you earlier this week — hope everything is okay. Whenever suits, reply here and we will get your session rebooked for a better time.\n\n${businessName}`
          : `Hi ${firstName}, we haven't seen you in a little while and wanted to check in. Would you like me to look at a couple of quiet times this week to get you back in?\n\n${businessName}`;

        const created = await recordCandidate({
          domain: "churn_recovery",
          dedupeKey: isNoShow ? `noshow:${cid}:${item.noShowDate}` : `churn:${cid}:${weekKey}`,
          priority: isNoShow ? 88 : 78,
          confidence: 0.9,
          targetType: "client",
          targetId: String(cid),
          targetLabel: `${item.client.firstName} ${item.client.lastName}`.trim(),
          title: isNoShow
            ? `Rebook missed session for ${item.client.firstName}`
            : `Check in with at-risk regular ${item.client.firstName}`,
          rationale: isNoShow
            ? `Marked no-show on ${item.noShowDate} with no rebooking yet.`
            : `High churn risk (${item.risk?.score ?? 0}/100): ${signals}.`,
          previewText: msg,
          payload: {
            kind: "client_message",
            clientId: cid,
            text: msg,
            channel: "whatsapp",
          },
          expectedValueCents: medianPriceCents,
          minutesSaved: 5,
          expiresAt: nowMs + 5 * DAY_MS,
        });
        if (created) churnCreated++;
      }
    } catch (err) {
      console.error(`[proactive] tenant ${tenantId} churn_recovery detector failed:`, err);
    }

    // ── Detector 3: Quiet Hot-Lead Follow-Up (`lead_rescue`) ────────────────
    try {
      const stages = db.select().from(pipelineStages).all();
      const closedStageIds = new Set(
        stages
          .filter((st) => st.role === "won" || st.role === "lost" || st.role === "repeat")
          .map((st) => st.id),
      );
      const minQuietMs = nowMs - 72 * 3_600_000;
      const maxQuietMs = nowMs - 24 * 3_600_000;

      const openLeads = db
        .select()
        .from(leads)
        .orderBy(desc(leads.createdAt))
        .limit(60)
        .all()
        .filter((l) => {
          if (!validPhone(l.phone)) return false;
          if (l.clientId != null) return false;
          if (l.stageId != null && closedStageIds.has(l.stageId)) return false;
          if (
            l.pipelineStage === "sale" ||
            l.pipelineStage === "lost" ||
            l.pipelineStage === "repeat_customer"
          ) {
            return false;
          }
          return true;
        });

      let leadCreated = 0;
      for (const lead of openLeads) {
        if (leadCreated >= 3) break;
        if (wasContactedProactivelyWithinDays(tenantId, "lead", String(lead.id), 7, nowMs)) continue;

        const history = db
          .select()
          .from(leadMessages)
          .where(eq(leadMessages.leadId, lead.id))
          .orderBy(desc(leadMessages.createdAt))
          .limit(6)
          .all();

        const lastTouchMs = history[0]?.createdAt?.getTime() ?? lead.createdAt.getTime();
        if (lastTouchMs > maxQuietMs || lastTouchMs < minQuietMs) continue;

        const leadFullName = `${lead.firstName ?? ""} ${lead.lastName ?? ""}`.trim();
        const firstName = (lead.firstName ?? "").trim() || "there";
        let draftText = `Hi ${firstName}, just checking in on your enquiry with ${businessName}. Would you like me to share two times this week to pop in or book your first session?\n\n${businessName}`;
        if (!opts.skipAi) {
          try {
            const drafted = await draftFollowup({
              lead,
              history: [...history].reverse(),
              tenantId,
            });
            if (drafted.text.trim()) draftText = drafted.text.trim();
          } catch {
            // Fail soft to deterministic warm follow-up when capped or offline
          }
        }

        const hoursQuiet = Math.round((nowMs - lastTouchMs) / 3_600_000);
        const created = await recordCandidate({
          domain: "lead_rescue",
          dedupeKey: `lead_rescue:${lead.id}:${todayIso}`,
          priority: 86,
          confidence: 0.89,
          targetType: "lead",
          targetId: String(lead.id),
          targetLabel: leadFullName || "Enquiry",
          title: `Follow up quiet lead ${leadFullName || `#${lead.id}`}`,
          rationale: `Open enquiry has been quiet for ${hoursQuiet} hours with no booking yet.`,
          previewText: draftText,
          payload: {
            kind: "lead_message",
            leadId: lead.id,
            text: draftText,
            channel: "whatsapp",
          },
          expectedValueCents: medianPriceCents,
          minutesSaved: 4,
          expiresAt: nowMs + 4 * DAY_MS,
        });
        if (created) leadCreated++;
      }
    } catch (err) {
      console.error(`[proactive] tenant ${tenantId} lead_rescue detector failed:`, err);
    }

    // ── Detector 4: Unanswered Google Reviews (`review_replies`) ────────────
    try {
      const unanswered = db
        .select()
        .from(googleReviews)
        .where(isNull(googleReviews.reply))
        .orderBy(desc(googleReviews.reviewedAt))
        .limit(5)
        .all();

      for (const rev of unanswered) {
        const dedupeKey = `review:${rev.id}`;
        if (hasActiveOrRecentDedupe(tenantId, "review_replies", dedupeKey, 30 * DAY_MS, nowMs)) {
          continue;
        }

        let replyText = fallbackReviewReply(rev.reviewer, rev.rating, businessName, businessPhone);
        if (!opts.skipAi) {
          try {
            const drafted = await draftReviewReply({
              tenantId,
              reviewer: rev.reviewer,
              rating: rev.rating,
              comment: rev.comment,
            });
            if (drafted.trim()) replyText = drafted.trim();
          } catch {
            // Fail soft to clean grounded fallback
          }
        }

        await recordCandidate({
          domain: "review_replies",
          dedupeKey,
          dedupeWindowMs: 30 * DAY_MS,
          priority: rev.rating <= 3 ? 95 : 74,
          confidence: 0.93,
          targetType: "google_review",
          targetId: String(rev.id),
          targetLabel: `${rev.reviewer} (${rev.rating}-star)`,
          title: `Reply to ${rev.rating}-star Google review from ${rev.reviewer}`,
          rationale:
            rev.rating <= 3
              ? `Low-star review held for personal human sign-off before posting.`
              : `Unanswered ${rev.rating}-star Google review synced from your Business Profile.`,
          previewText: replyText,
          payload: {
            kind: "google_review_reply",
            reviewId: rev.id,
            rating: rev.rating,
            reviewerName: rev.reviewer,
            text: replyText,
          },
          expectedValueCents: 0,
          minutesSaved: 3,
          reviewRating: rev.rating,
        });
      }
    } catch (err) {
      console.error(`[proactive] tenant ${tenantId} review_replies detector failed:`, err);
    }

    // ── Detector 5: Closed-Loop Ad Budget Guard (`ad_budget_shift`) ─────────
    try {
      const lastAdDate = getLastAdScanDate(tenantId);
      const adScanDue = opts.forceAdScan || (lastAdDate !== todayIso && nowHm >= "08:30");
      if (adScanDue) {
        const activeCampaigns = db
          .select()
          .from(adCampaigns)
          .where(eq(adCampaigns.status, "active"))
          .all();

        if (activeCampaigns.length > 0) {
          // Estimate 7-day booked vs sellable capacity per service
          const next7Iso = shiftIsoDate(todayIso, 7);
          const upcomingAppts = db
            .select({ therapyIds: appointments.therapyIds, date: appointments.date })
            .from(appointments)
            .where(
              and(
                gte(appointments.date, todayIso),
                lte(appointments.date, next7Iso),
                ne(appointments.status, "cancelled"),
              ),
            )
            .all();

          const bookedByTherapy = new Map<number, number>();
          for (const a of upcomingAppts) {
            try {
              const ids = JSON.parse(a.therapyIds || "[]") as number[];
              for (const tid of ids) bookedByTherapy.set(tid, (bookedByTherapy.get(tid) ?? 0) + 1);
            } catch {
              /* ignore malformed */
            }
          }

          const capacities: ServiceCapacityInput[] = allTherapies.map((t) => {
            const booked7d = bookedByTherapy.get(t.id) ?? 0;
            const total7d = Math.max(booked7d + 4, 20);
            return {
              serviceName: t.name,
              bookedSlots7d: booked7d,
              totalSlots7d: total7d,
              openSlots48h: Math.max(0, Math.round((total7d - booked7d) / 3)),
              warmAudienceCount: 0, // slot fill handled directly by Detector 1
            };
          });

          const adSets: AdSetPerformanceInput[] = [];
          const metaMap = new Map<string, { campaignRowId: number; adSetIndex: number | null; currentBudgetCents: number }>();

          for (const camp of activeCampaigns) {
            let spec: CampaignSpec | null = null;
            try {
              spec = JSON.parse(camp.spec) as CampaignSpec;
            } catch {
              spec = null;
            }
            let insights: { spend?: number; leads?: number; purchases?: number; revenue?: number } | null = null;
            try {
              insights = camp.insights ? JSON.parse(camp.insights) : null;
            } catch {
              insights = null;
            }
            if (!spec || !insights || typeof insights.spend !== "number" || insights.spend <= 0) continue;

            const spendCents = Math.round(insights.spend * 100);
            const conv = Math.max(0, (insights.purchases ?? 0) + (insights.leads ?? 0));
            const revCents = Math.round((insights.revenue ?? 0) * 100);
            const targetCpaCents = Math.max(1500, Math.round(medianPriceCents * 0.4));

            if (spec.campaignBudget && spec.campaignBudget > 0) {
              const idKey = `camp:${camp.id}`;
              const budgetCents = Math.round(spec.campaignBudget * 100);
              adSets.push({
                adSetId: idKey,
                adSetName: camp.name,
                serviceName: allTherapies[0]?.name ?? camp.name,
                dailyBudgetCents: budgetCents,
                spendCents7d: spendCents,
                conversions7d: conv,
                revenueCents7d: revCents,
                targetCpaCents,
              });
              metaMap.set(idKey, { campaignRowId: camp.id, adSetIndex: null, currentBudgetCents: budgetCents });
            } else if (Array.isArray(spec.adSets) && spec.adSets.length > 0) {
              const perSetSpend = Math.round(spendCents / spec.adSets.length);
              const perSetConv = Math.round(conv / spec.adSets.length);
              const perSetRev = Math.round(revCents / spec.adSets.length);
              spec.adSets.forEach((as, idx) => {
                if (!as.dailyBudget || as.dailyBudget <= 0) return;
                const idKey = `camp:${camp.id}:set:${idx}`;
                const budgetCents = Math.round(as.dailyBudget * 100);
                adSets.push({
                  adSetId: idKey,
                  adSetName: as.name || `${camp.name} #${idx + 1}`,
                  serviceName:
                    allTherapies.find((t) =>
                      (as.name || camp.name).toLowerCase().includes(t.name.toLowerCase()),
                    )?.name ?? (allTherapies[0]?.name ?? camp.name),
                  dailyBudgetCents: budgetCents,
                  spendCents7d: perSetSpend,
                  conversions7d: perSetConv,
                  revenueCents7d: perSetRev,
                  targetCpaCents,
                });
                metaMap.set(idKey, { campaignRowId: camp.id, adSetIndex: idx, currentBudgetCents: budgetCents });
              });
            }
          }

          if (adSets.length > 0) {
            const recs = buildClosedLoopRecommendations({ capacities, adSets, policy });
            for (const rec of recs) {
              if (rec.kind === "slot_fill_outreach" || !rec.adSetId || rec.proposedDailyBudgetCents == null) continue;
              const ref = metaMap.get(rec.adSetId);
              if (!ref) continue;

              const fromEur = (ref.currentBudgetCents / 100).toFixed(2);
              const toEur = (rec.proposedDailyBudgetCents / 100).toFixed(2);
              const diffText = `Change daily budget on "${rec.title.replace(/^(Trim|Scale)\s+/i, "")}" from €${fromEur}/day to €${toEur}/day (${(rec.deltaPct ?? 0) > 0 ? "+" : ""}${rec.deltaPct ?? 0}%).`;

              await recordCandidate({
                domain: "ad_budget_shift",
                dedupeKey: `ad_shift:${rec.adSetId}:${todayIso}`,
                priority: rec.priority,
                confidence: 0.9,
                targetType: "ad_set",
                targetId: rec.adSetId,
                targetLabel: rec.serviceName,
                title: rec.title,
                rationale: rec.rationale,
                previewText: diffText,
                payload: {
                  kind: "ad_budget_shift",
                  campaignRowId: ref.campaignRowId,
                  adSetIndex: ref.adSetIndex,
                  adSetName: rec.title,
                  serviceName: rec.serviceName,
                  currentDailyBudgetCents: ref.currentBudgetCents,
                  proposedDailyBudgetCents: rec.proposedDailyBudgetCents,
                  deltaCents: rec.deltaCents ?? 0,
                  deltaPct: rec.deltaPct ?? 0,
                },
                expectedValueCents: Math.abs(rec.deltaCents ?? 0) * 7,
                minutesSaved: 10,
                adSpendDelta: {
                  deltaPct: rec.deltaPct ?? 0,
                  deltaCents: rec.deltaCents ?? 0,
                },
              });
            }
          }
          setLastAdScanDate(tenantId, todayIso);
        }
      }
    } catch (err) {
      console.error(`[proactive] tenant ${tenantId} ad_budget_shift detector failed:`, err);
    }

    if (!opts.skipPush && newlyCreated.length > 0) {
      const alert = buildProactivePushAlert(newlyCreated);
      if (alert) {
        notify({
          kind: "adonis",
          title: alert.title,
          body: alert.body,
          href: alert.href,
          key: `adonis-queue:${todayIso}:${alert.focusId}`,
        });
      }
    }

    setLastProactiveScanAt(tenantId, nowMs);
    return summary;
  });
}

/** Calm 15-minute throttled entrypoint invoked by `dispatch/ticker.ts`. */
export async function runProactiveScanIfDue(
  tenantId: number,
  nowMs = Date.now(),
): Promise<ProactiveScanSummary | null> {
  const last = getLastProactiveScanAt(tenantId);
  if (last != null && nowMs - last < SCAN_INTERVAL_MS) return null;
  return runProactiveScan(tenantId, { nowMs });
}

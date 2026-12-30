import { checkClinicalGuardrail } from "@/lib/adonis/autonomyPolicy";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import type { ReadinessSnapshot } from "@/lib/wearables/readiness";
import type { MemberPackageSummary } from "./biometricCoach";
import type { ClientAppCapabilities } from "./capabilities";

export interface ConciergeContext {
  businessName: string;
  firstName: string;
  membership: {
    name: string;
    status: string;
    priceEur: string;
    nextBillingDate: string | null;
  } | null;
  packages: MemberPackageSummary[];
  nextClass: {
    name: string;
    date: string;
    startTime: string;
  } | null;
  /** Next upcoming 1:1 appointment (when schedulingMode is "appointments" or "hybrid"). */
  nextAppointment?: {
    name: string;
    date: string;
    startTime: string;
  } | null;
  readiness: ReadinessSnapshot | null;
  latestScan: {
    dateLabel: string;
    weightKg?: number;
    smmKg?: number;
    pbfPct?: number;
  } | null;
  weekAttended: number;
  weekBooked: number;
  /** Whether InBody body scans are enabled for this tenant (default true for backwards compat). */
  bodyScansEnabled?: boolean;
  /** Whether this venue runs 1-to-1 appointments, group timetable classes, or both (hybrid). */
  schedulingMode?: SchedulingMode;
  /** Optional unified capability snapshot from `resolveClientAppCapabilities`. */
  capabilities?: Pick<ClientAppCapabilities, "isClinicOnly" | "isHybrid" | "showClasses" | "canSelfBookAppointments">;
}

export interface ConciergeReply {
  intent:
    | "clinical_guardrail"
    | "credits"
    | "membership"
    | "schedule"
    | "biometrics"
    | "receipts"
    | "overview";
  answer: string;
  links: Array<{ label: string; href: string }>;
}

/**
 * Deterministic, tenant-and-client-isolated 24/7 member concierge.
 * Strictly reads ONLY the authenticated member's own context and enforces
 * deterministic clinical safety guardrails before answering.
 */
export function answerMemberConcierge(
  question: string,
  ctx: ConciergeContext,
): ConciergeReply {
  const q = (question ?? "").trim();

  // 1. Clinical safety guardrail ALWAYS runs first.
  if (checkClinicalGuardrail(q).flagged || /\b(injury|pain|dizzy|faint|pregnant|doctor|gp|symptom|medication)\b/i.test(q)) {
    return {
      intent: "clinical_guardrail",
      answer: `I cannot give medical or clinical advice. Please speak directly with your team at ${ctx.businessName} or your GP, and if you are experiencing urgent symptoms, seek medical care straight away.`,
      links: [{ label: "View your profile", href: "/app/profile" }],
    };
  }

  const isClinic = ctx.capabilities ? ctx.capabilities.isClinicOnly : ctx.schedulingMode === "appointments";
  const isHybrid = ctx.capabilities ? ctx.capabilities.isHybrid : ctx.schedulingMode === "hybrid";

  // 2. Package credits & balances
  if (/\b(credit|credits|session|sessions|pack|package|bundle|left|remaining|balance|expire|expiry)\b/i.test(q)) {
    const active = ctx.packages.filter((p) => p.remainingSessions > 0);
    if (active.length === 0) {
      return {
        intent: "credits",
        answer: ctx.membership
          ? `You do not have separate prepaid session packs right now, and your ${ctx.membership.name} membership is ${ctx.membership.status}.`
          : isClinic
            ? `You have no active prepaid session packs on file right now. You can book a session directly from Home or message ${ctx.businessName} to pick up a bundle.`
            : isHybrid
              ? `You have no active prepaid session packs on file right now. Check the timetable for classes or open Recovery to book a 1:1 session.`
              : `You have no active prepaid session packs on file right now. Speak with ${ctx.businessName} or check the timetable for available sessions.`,
        links: isClinic
          ? [
              { label: "Book a session", href: "/app" },
              { label: "Plan & credits", href: "/app/membership" },
            ]
          : isHybrid
            ? [
                { label: "Book recovery", href: "/app/recovery" },
                { label: "Open timetable", href: "/app/timetable" },
                { label: "Plan & credits", href: "/app/membership" },
              ]
            : [
                { label: "Membership", href: "/app/membership" },
                { label: "Book a session", href: "/app/timetable" },
              ],
      };
    }
    const list = active
      .map(
        (p) =>
          `${p.name}: ${p.remainingSessions} of ${p.totalSessions} left (valid until ${p.expiryDate})`,
      )
      .join("; ");
    return {
      intent: "credits",
      answer: isClinic
        ? `Your active session credits: ${list}. Tap any treatment on Home to book your next visit with a credit.`
        : isHybrid
          ? `Your active session credits: ${list}. Open Recovery to book a 1:1 session with a credit, or open the timetable for classes.`
          : `Your active session credits: ${list}.`,
      links: isClinic
        ? [
            { label: "Plan & credits", href: "/app/membership" },
            { label: "Book a session", href: "/app" },
          ]
        : isHybrid
          ? [
              { label: "Book recovery", href: "/app/recovery" },
              { label: "Open timetable", href: "/app/timetable" },
            ]
          : [{ label: "Book a session", href: "/app/timetable" }],
    };
  }

  // 3. Bookings, classes, appointments, reschedule, cancel
  if (/\b(book|booking|class|classes|next|schedule|timetable|reschedule|cancel|move|slot|appointment)\b/i.test(q)) {
    if (isClinic) {
      const appt = ctx.nextAppointment ?? null;
      const nextLine = appt
        ? `Your next booked appointment is ${appt.name} on ${appt.date} at ${appt.startTime}.`
        : "You do not have an upcoming appointment booked yet.";
      return {
        intent: "schedule",
        answer: `${nextLine} You can pick a live time slot directly from your Home screen, or contact ${ctx.businessName} if you need to reschedule an existing visit.`,
        links: [
          { label: "Book a session", href: "/app" },
          { label: "Plan & credits", href: "/app/membership" },
        ],
      };
    }
    if (isHybrid) {
      const lines: string[] = [];
      if (ctx.nextClass) {
        lines.push(`Your next booked class is ${ctx.nextClass.name} on ${ctx.nextClass.date} at ${ctx.nextClass.startTime}.`);
      }
      if (ctx.nextAppointment) {
        lines.push(`Your next recovery session is ${ctx.nextAppointment.name} on ${ctx.nextAppointment.date} at ${ctx.nextAppointment.startTime}.`);
      }
      if (lines.length === 0) {
        lines.push("You do not have an upcoming class or recovery session booked yet.");
      }
      if (ctx.weekBooked > 0) {
        lines.push(`This week: ${ctx.weekAttended} of ${ctx.weekBooked} classes attended.`);
      }
      lines.push("You can manage classes on the timetable or reserve a 1:1 slot in Recovery.");
      return {
        intent: "schedule",
        answer: lines.join(" "),
        links: [
          { label: "Open timetable", href: "/app/timetable" },
          { label: "Book recovery", href: "/app/recovery" },
        ],
      };
    }
    const nextLine = ctx.nextClass
      ? `Your next booked session is ${ctx.nextClass.name} on ${ctx.nextClass.date} at ${ctx.nextClass.startTime}.`
      : "You do not have an upcoming class booked yet.";
    const weekLine =
      ctx.weekBooked > 0 ? ` This week: ${ctx.weekAttended} of ${ctx.weekBooked} attended.` : "";
    return {
      intent: "schedule",
      answer: `${nextLine}${weekLine} You can book, cancel or switch times directly from the timetable.`,
      links: [{ label: "Open timetable", href: "/app/timetable" }],
    };
  }

  // 4. Membership & billing
  if (/\b(membership|plan|billing|renew|renewal|subscription|payment|price|cost)\b/i.test(q)) {
    if (!ctx.membership) {
      return {
        intent: "membership",
        answer: `You do not have an active recurring membership linked to your account right now. Message ${ctx.businessName} if you would like to activate one.`,
        links: [{ label: "Membership details", href: "/app/membership" }],
      };
    }
    const nextBill = ctx.membership.nextBillingDate
      ? ` Next billing date: ${ctx.membership.nextBillingDate}.`
      : "";
    return {
      intent: "membership",
      answer: `Your current plan is ${ctx.membership.name} (${ctx.membership.priceEur}, status: ${ctx.membership.status}).${nextBill}`,
      links: [
        { label: "Manage membership", href: "/app/membership" },
        { label: "Receipts", href: "/app/receipts" },
      ],
    };
  }

  // 5. Receipts / insurance / tax relief
  if (/\b(receipt|receipts|invoice|insurance|tax|claim|download|pdf)\b/i.test(q)) {
    return {
      intent: "receipts",
      answer: "All of your numbered payment receipts are ready to download as PDFs or a ZIP archive for insurance claims and tax relief.",
      links: [{ label: "Open receipts", href: "/app/receipts" }],
    };
  }

  // 6. Wearable readiness & InBody scans
  if (/\b(readiness|recovery|sleep|hrv|wearable|oura|whoop|garmin|inbody|scan|muscle|body fat|weight|progress)\b/i.test(q)) {
    const parts: string[] = [];
    if (ctx.readiness) {
      parts.push(
        `Readiness is ${ctx.readiness.score}/100 (${ctx.readiness.label.toLowerCase()}). ${ctx.readiness.cue}`,
      );
    }
    if (ctx.latestScan) {
      const scanBits: string[] = [];
      if (ctx.latestScan.weightKg !== undefined) scanBits.push(`${ctx.latestScan.weightKg} kg`);
      if (ctx.latestScan.smmKg !== undefined) scanBits.push(`${ctx.latestScan.smmKg} kg muscle`);
      if (ctx.latestScan.pbfPct !== undefined) scanBits.push(`${ctx.latestScan.pbfPct}% body fat`);
      if (scanBits.length > 0) {
        parts.push(`Latest InBody (${ctx.latestScan.dateLabel}): ${scanBits.join(", ")}.`);
      }
    }
    const scansOn = ctx.bodyScansEnabled !== false;
    return {
      intent: "biometrics",
      answer:
        parts.length > 0
          ? parts.join(" ")
          : scansOn
            ? "No synced wearable or InBody scan data yet. Connect your wearable in Profile or step on the InBody scanner on your next visit."
            : "No synced wearable data yet. Connect your wearable in Profile to see your readiness and recovery trends.",
      links: scansOn
        ? [
            { label: "View progress", href: "/app/progress" },
            { label: "Body scans", href: "/app/body" },
          ]
        : [{ label: "View progress", href: "/app/progress" }],
    };
  }

  // Default helpful overview
  const summaryBits: string[] = [];
  if (isHybrid) {
    if (ctx.nextClass) {
      summaryBits.push(`next class is ${ctx.nextClass.name} (${ctx.nextClass.date} ${ctx.nextClass.startTime})`);
    }
    if (ctx.nextAppointment) {
      summaryBits.push(`next recovery session is ${ctx.nextAppointment.name} (${ctx.nextAppointment.date} ${ctx.nextAppointment.startTime})`);
    }
  } else if (isClinic && ctx.nextAppointment) {
    summaryBits.push(`next appointment is ${ctx.nextAppointment.name} (${ctx.nextAppointment.date} ${ctx.nextAppointment.startTime})`);
  } else if (!isClinic && ctx.nextClass) {
    summaryBits.push(`next session is ${ctx.nextClass.name} (${ctx.nextClass.date} ${ctx.nextClass.startTime})`);
  }
  if (ctx.membership) summaryBits.push(`plan is ${ctx.membership.name}`);
  const activeCount = ctx.packages.reduce((s, p) => s + Math.max(0, p.remainingSessions), 0);
  if (activeCount > 0) summaryBits.push(`${activeCount} prepaid session credit${activeCount === 1 ? "" : "s"} available`);

  return {
    intent: "overview",
    answer:
      summaryBits.length > 0
        ? `Hi ${ctx.firstName || "there"}. Your ${summaryBits.join(", ")}. Ask me about your remaining credits, next booking, membership, receipts or recovery stats.`
        : `Hi ${ctx.firstName || "there"}. Ask me about your bookings, session credits, membership, receipts, InBody scans or wearable recovery anytime.`,
    links: isClinic
      ? [
          { label: "Book a session", href: "/app" },
          { label: "Plan & credits", href: "/app/membership" },
        ]
      : isHybrid
        ? [
            { label: "Timetable", href: "/app/timetable" },
            { label: "Recovery", href: "/app/recovery" },
          ]
        : [
            { label: "Timetable", href: "/app/timetable" },
            { label: "Progress", href: "/app/progress" },
          ],
  };
}

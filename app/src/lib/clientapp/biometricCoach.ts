import { checkClinicalGuardrail } from "@/lib/adonis/autonomyPolicy";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import type { ReadinessSnapshot } from "@/lib/wearables/readiness";
import type { ClientAppCapabilities } from "./capabilities";

export interface MemberPackageSummary {
  id: number;
  name: string;
  remainingSessions: number;
  totalSessions: number;
  expiryDate: string; // YYYY-MM-DD
}

export interface BiometricCoachInput {
  readiness: ReadinessSnapshot | null;
  packages: MemberPackageSummary[];
  hasBookedToday: boolean;
  /** Latest minus previous InBody skeletal muscle (kg), if available. */
  muscleDeltaKg?: number | null;
  todayIso: string; // YYYY-MM-DD
  /** Venue scheduling mode — routes clinic therapy holders and hybrid recovery cues cleanly. */
  schedulingMode?: SchedulingMode;
  /** Optional unified capability snapshot from `resolveClientAppCapabilities`. */
  capabilities?: Pick<ClientAppCapabilities, "isClinicOnly" | "isHybrid" | "showWorkouts" | "showClasses">;
}

export interface MemberActionCue {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  ctaLabel: string;
  href: string;
  tone: "accent" | "success" | "warning";
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T12:00:00Z`);
  const b = Date.parse(`${toIso}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / 86_400_000);
}

const RECOVERY_PACKAGE_RE = /\b(sauna|recovery|massage|cold|contrast|mobility|hbot|red light|infrared|stretch|pilates|cryo|pemf)\b/i;

/**
 * Derive up to 2 grounded, medically-safe Next-Best-Action cues for the member
 * app home screen from wearable readiness, prepaid credits, and schedule state.
 */
export function buildBiometricRecommendations(input: BiometricCoachInput): MemberActionCue[] {
  const cues: MemberActionCue[] = [];
  const activePackages = input.packages.filter(
    (p) => p.remainingSessions > 0 && daysBetween(input.todayIso, p.expiryDate) >= 0,
  );
  const recoveryPkg = activePackages.find((p) => RECOVERY_PACKAGE_RE.test(p.name));

  const isClinic = input.capabilities ? input.capabilities.isClinicOnly : input.schedulingMode === "appointments";
  const isHybrid = input.capabilities ? input.capabilities.isHybrid : input.schedulingMode === "hybrid";
  const showWorkouts = input.capabilities ? input.capabilities.showWorkouts : !isClinic;
  const recoveryHref = isHybrid ? "/app/recovery" : isClinic ? "/app/membership" : "/app/timetable";
  const bookingHref = isClinic ? "/app/membership" : "/app/timetable";

  // 1. Readiness-driven daily guidance
  if (input.readiness) {
    if (input.readiness.band === "recover") {
      if (recoveryPkg) {
        cues.push({
          id: "recover-use-credit",
          eyebrow: "RECOVERY SUGGESTION",
          title: `Use a ${recoveryPkg.name} session`,
          body: `Your readiness is ${input.readiness.score} today. You have ${recoveryPkg.remainingSessions} session${recoveryPkg.remainingSessions === 1 ? "" : "s"} ready on your ${recoveryPkg.name} bundle.`,
          ctaLabel: isClinic ? "View bundle credits" : "Book recovery",
          href: recoveryHref,
          tone: "warning",
        });
      } else {
        cues.push({
          id: "recover-light-day",
          eyebrow: "RECOVERY SUGGESTION",
          title: "Keep today focused on recovery",
          body: isClinic
            ? `Your readiness is ${input.readiness.score}. Swap heavy work for mobility, rest, or a lighter recovery session.`
            : isHybrid
              ? `Your readiness is ${input.readiness.score}. Swap heavy work for mobility, rest, or book a 1:1 recovery suite session.`
              : `Your readiness is ${input.readiness.score}. Swap heavy work for mobility, a lighter session or a restorative class.`,
          ctaLabel: isClinic ? "View progress" : isHybrid ? "Book recovery" : "Browse classes",
          href: isClinic ? "/app/progress" : isHybrid ? "/app/recovery" : "/app/timetable",
          tone: "warning",
        });
      }
    } else if (input.readiness.band === "peak" && !input.hasBookedToday) {
      cues.push({
        id: "peak-train-window",
        eyebrow: "PEAK READINESS",
        title: "Strong window for training today",
        body: isClinic
          ? `Readiness is ${input.readiness.score}. Great day to book a recovery or performance session.`
          : `Readiness is ${input.readiness.score}. Great day to log your main session or book into a class.`,
        ctaLabel: isClinic ? (showWorkouts ? "Open workouts" : "Book a session") : "Open timetable",
        href: isClinic ? (showWorkouts ? "/app/workouts" : "/app") : "/app/timetable",
        tone: "success",
      });
    }
  }

  // 2. Expiring or low prepaid credits reminder
  const urgentPkg = [...activePackages]
    .map((p) => ({ pkg: p, daysLeft: daysBetween(input.todayIso, p.expiryDate) }))
    .filter(({ pkg, daysLeft }) => daysLeft <= 14 || pkg.remainingSessions <= 2)
    .sort((a, b) => a.daysLeft - b.daysLeft)[0];

  if (urgentPkg) {
    const { pkg, daysLeft } = urgentPkg;
    const isExpiring = daysLeft <= 14;
    const urgentHref = isHybrid && RECOVERY_PACKAGE_RE.test(pkg.name) ? "/app/recovery" : bookingHref;
    const urgentLabel =
      isClinic
        ? "View plan & credits"
        : isHybrid && RECOVERY_PACKAGE_RE.test(pkg.name)
          ? "Book recovery"
          : "Reserve a slot";
    cues.push({
      id: `pkg-${pkg.id}`,
      eyebrow: isExpiring ? "EXPIRING CREDITS" : "PACKAGE BALANCE",
      title: `${pkg.remainingSessions} ${pkg.name} session${pkg.remainingSessions === 1 ? "" : "s"} left`,
      body: isExpiring
        ? `Expires in ${daysLeft === 0 ? "less than a day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"}`} (${pkg.expiryDate}). Book now so your credits do not go unused.`
        : `You have ${pkg.remainingSessions} of ${pkg.totalSessions} sessions remaining before ${pkg.expiryDate}.`,
      ctaLabel: urgentLabel,
      href: urgentHref,
      tone: isExpiring ? "warning" : "accent",
    });
  }

  // Safety invariant: filter out anything that could ever trip clinical guardrails.
  return cues
    .filter((c) => !checkClinicalGuardrail(`${c.title} ${c.body}`).flagged)
    .slice(0, 2);
}

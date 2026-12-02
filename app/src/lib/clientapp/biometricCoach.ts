import { checkClinicalGuardrail } from "@/lib/adonis/autonomyPolicy";
import type { ReadinessSnapshot } from "@/lib/wearables/readiness";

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

/**
 * Derive up to 2 grounded, medically-safe Next-Best-Action cues for the member
 * app home screen from wearable readiness, prepaid credits, and schedule state.
 */
export function buildBiometricRecommendations(input: BiometricCoachInput): MemberActionCue[] {
  const cues: MemberActionCue[] = [];
  const activePackages = input.packages.filter(
    (p) => p.remainingSessions > 0 && daysBetween(input.todayIso, p.expiryDate) >= 0,
  );
  const recoveryPkg = activePackages.find((p) =>
    /\b(sauna|recovery|massage|cold|contrast|mobility|hbot|red light|infrared|stretch|pilates)\b/i.test(p.name),
  );

  // 1. Readiness-driven daily guidance
  if (input.readiness) {
    if (input.readiness.band === "recover") {
      if (recoveryPkg) {
        cues.push({
          id: "recover-use-credit",
          eyebrow: "RECOVERY SUGGESTION",
          title: `Use a ${recoveryPkg.name} session`,
          body: `Your readiness is ${input.readiness.score} today. You have ${recoveryPkg.remainingSessions} session${recoveryPkg.remainingSessions === 1 ? "" : "s"} ready on your ${recoveryPkg.name} bundle.`,
          ctaLabel: "Book recovery",
          href: "/app/timetable",
          tone: "warning",
        });
      } else {
        cues.push({
          id: "recover-light-day",
          eyebrow: "RECOVERY SUGGESTION",
          title: "Keep today focused on recovery",
          body: `Your readiness is ${input.readiness.score}. Swap heavy work for mobility, a lighter session or a restorative class.`,
          ctaLabel: "Browse classes",
          href: "/app/timetable",
          tone: "warning",
        });
      }
    } else if (input.readiness.band === "peak" && !input.hasBookedToday) {
      cues.push({
        id: "peak-train-window",
        eyebrow: "PEAK READINESS",
        title: "Strong window for training today",
        body: `Readiness is ${input.readiness.score}. Great day to log your main session or book into a class.`,
        ctaLabel: "Open timetable",
        href: "/app/timetable",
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
    cues.push({
      id: `pkg-${pkg.id}`,
      eyebrow: isExpiring ? "EXPIRING CREDITS" : "PACKAGE BALANCE",
      title: `${pkg.remainingSessions} ${pkg.name} session${pkg.remainingSessions === 1 ? "" : "s"} left`,
      body: isExpiring
        ? `Expires in ${daysLeft === 0 ? "less than a day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"}`} (${pkg.expiryDate}). Book now so your credits do not go unused.`
        : `You have ${pkg.remainingSessions} of ${pkg.totalSessions} sessions remaining before ${pkg.expiryDate}.`,
      ctaLabel: "Reserve a slot",
      href: "/app/timetable",
      tone: isExpiring ? "warning" : "accent",
    });
  }

  // Safety invariant: filter out anything that could ever trip clinical guardrails.
  return cues
    .filter((c) => !checkClinicalGuardrail(`${c.title} ${c.body}`).flagged)
    .slice(0, 2);
}

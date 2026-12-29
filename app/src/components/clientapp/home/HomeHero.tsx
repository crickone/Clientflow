"use client";

/**
 * Full-bleed Ladder-inspired Hero Session Card on Home (`/app`).
 * Renders the member's real facility photo (when available) under a deep dark vignette,
 * inline 1-tap Skip with Undo on the top right, bold uppercase Clash Display title,
 * top working-set telemetry pills, primary Start Workout CTA, and 1-tap This Week button.
 */
import Link from "next/link";
import { ArrowRightLeft, Play, Sparkles } from "lucide-react";

import type { WeightUnit } from "@/lib/programs/types";
import { StartProgramSessionButton } from "@/components/clientapp/StartProgramSessionButton";
import { StartWorkoutButton } from "@/components/clientapp/StartWorkoutButton";
import { QuickSkipButton, type SkipTarget } from "@/components/clientapp/QuickSkipButton";
import { heroSets, type Hero } from "./homeModel";

function HeroFrame({
  eyebrow,
  badge,
  title,
  subtitle,
  coverPhoto,
  skipTarget,
  compact,
  children,
}: {
  eyebrow: string;
  badge?: string | null;
  title: string;
  subtitle?: string;
  coverPhoto?: string | null;
  skipTarget?: SkipTarget | null;
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`la-hero ${compact ? "la-hero--compact" : ""}`}
      aria-label="Your next session"
    >
      {coverPhoto && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={coverPhoto} alt="" className="la-hero-photo" />
      )}
      <div className="la-hero-scrim" aria-hidden />

      <div className="la-hero-top">
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="la-hero-badge">{eyebrow}</span>
          {badge && (
            <span className="la-hero-badge la-hero-badge--accent">
              <Sparkles size={11} strokeWidth={2} />
              {badge}
            </span>
          )}
        </div>
        {skipTarget && <QuickSkipButton target={skipTarget} variant="hero" label="Skip" />}
      </div>

      <div className="la-hero-bottom">
        <div>
          <h2 className="la-hero-title">{title}</h2>
          {subtitle && (
            <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.45, color: "rgba(255, 255, 255, 0.72)" }}>
              {subtitle}
            </p>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}

export function HomeHero({
  hero,
  unit,
  openDetail,
  blockLine,
  coverPhoto = null,
  programName,
  onOpenWeek,
  canSkipCoachPlan = false,
}: {
  hero: Hero;
  unit: WeightUnit;
  openDetail?: string;
  blockLine?: string;
  coverPhoto?: string | null;
  programName?: string | null;
  onOpenWeek?: () => void;
  canSkipCoachPlan?: boolean;
}) {
  switch (hero.kind) {
    case "program": {
      const sets = heroSets(hero.chips, unit);
      const isContinue = hero.action === "continue";
      return (
        <HeroFrame
          eyebrow={hero.eyebrow}
          badge={isContinue ? "In Progress" : hero.ring.total ? `${hero.ring.done}/${hero.ring.total}` : null}
          title={hero.title}
          subtitle={programName ?? undefined}
          coverPhoto={coverPhoto}
          skipTarget={isContinue ? null : { kind: "program" }}
        >
          {sets.length > 0 && (
            <div className="la-hero-sets" aria-label="Main sets">
              {sets.map((s) => (
                <span key={s.label} className={`la-hero-set-pill ${s.top ? "is-top" : ""}`}>
                  <span style={{ opacity: 0.7 }}>{s.label}</span>
                  <span>{s.value}</span>
                </span>
              ))}
            </div>
          )}
          <div className="la-hero-actions">
            <StartProgramSessionButton
              label={isContinue ? "Continue workout" : "Start workout"}
              tall
              className="la-hero-cta la-press"
            />
            {onOpenWeek && (
              <button
                type="button"
                onClick={onOpenWeek}
                className="la-hero-swap-btn la-press"
                aria-label="View this week schedule"
              >
                <ArrowRightLeft size={15} strokeWidth={1.75} />
                <span>Week</span>
              </button>
            )}
          </div>
        </HeroFrame>
      );
    }

    case "block_done":
      return (
        <HeroFrame
          eyebrow="Program Complete"
          badge="Finished"
          title={hero.title}
          subtitle={blockLine}
          coverPhoto={coverPhoto}
          compact
        >
          <div className="la-hero-actions">
            <Link
              href="/app/programs/mine"
              className="btn btn--primary la-hero-cta la-press"
              style={{ textDecoration: "none", justifyContent: "center" }}
            >
              See your program
            </Link>
          </div>
        </HeroFrame>
      );

    case "plan":
      return (
        <HeroFrame
          eyebrow="Next Workout"
          badge="Priority"
          title={hero.title}
          subtitle={programName ?? undefined}
          coverPhoto={coverPhoto}
          skipTarget={
            canSkipCoachPlan
              ? { kind: "coach", programId: hero.programId, dayPosition: hero.dayPosition }
              : null
          }
        >
          <div className="la-hero-actions">
            <StartWorkoutButton
              programId={hero.programId}
              dayPosition={hero.dayPosition}
              label="Start workout"
              tall
              className="la-hero-cta la-press"
            />
            {onOpenWeek && (
              <button
                type="button"
                onClick={onOpenWeek}
                className="la-hero-swap-btn la-press"
                aria-label="View this week schedule"
              >
                <ArrowRightLeft size={15} strokeWidth={1.75} />
                <span>Week</span>
              </button>
            )}
          </div>
        </HeroFrame>
      );

    case "open":
      return (
        <HeroFrame
          eyebrow="In Progress"
          badge="Resume"
          title={hero.title}
          subtitle={openDetail}
          coverPhoto={coverPhoto}
          compact
        >
          <div className="la-hero-actions">
            <Link
              href={`/app/workouts/log/${hero.sessionId}`}
              className="btn btn--primary la-hero-cta la-press"
              style={{ textDecoration: "none", justifyContent: "center", gap: 7 }}
            >
              <Play size={15} strokeWidth={2} />
              <span>Continue workout</span>
            </Link>
          </div>
        </HeroFrame>
      );

    case "empty":
      return (
        <HeroFrame
          eyebrow="Ready to Train"
          title="Start training"
          subtitle={
            hero.programsVisible
              ? "Pick a program and the app plans every session for you."
              : "Log what you lift and build your strength history."
          }
          coverPhoto={coverPhoto}
          compact
        >
          <div className="la-hero-actions">
            {hero.programsVisible ? (
              <Link
                href="/app/programs"
                className="btn btn--primary la-hero-cta la-press"
                style={{ textDecoration: "none", justifyContent: "center" }}
              >
                Choose a program
              </Link>
            ) : (
              <StartWorkoutButton label="Log a workout" tall className="la-hero-cta la-press" />
            )}
          </div>
        </HeroFrame>
      );
  }
}

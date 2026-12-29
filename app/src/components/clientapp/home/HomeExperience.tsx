"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  MessageSquare,
  Plus,
  Receipt,
  Repeat,
  Shield,
  Ticket,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";

import type { WeightUnit } from "@/lib/programs/types";
import type { PlanDay } from "@/lib/trainingProgress";
import { startOwnWorkoutAction } from "@/app/app/actions";
import { HomeHero } from "./HomeHero";
import type { Hero } from "./homeModel";
import type { SmartPill, SmartPillIcon } from "./smartPillsModel";
import { ThisWeekSheet, type ThisWeekScheduleProps } from "../ThisWeekSheet";

function PillIcon({ icon }: { icon: SmartPillIcon }) {
  const p = { size: 13.5, strokeWidth: 1.75 };
  switch (icon) {
    case "calendar":
      return <CalendarDays {...p} />;
    case "habits":
      return <CheckCircle2 {...p} />;
    case "checkin":
      return <ClipboardCheck {...p} />;
    case "progress":
      return <TrendingUp {...p} />;
    case "freestyle":
      return <Plus {...p} />;
    case "rebook":
      return <Repeat {...p} />;
    case "credits":
      return <Ticket {...p} />;
    case "receipts":
      return <Receipt {...p} />;
    case "assistant":
      return <MessageSquare {...p} />;
    case "teamsheet":
      return <Shield {...p} />;
  }
}

function dayNumber(iso: string): string {
  const parts = iso.split("-");
  return parts[2] ? String(Number(parts[2])) : "";
}

/**
 * Interactive top section of Member Home:
 * 1. Option A Smart Functional Strip (zero overlap with bottom tabs)
 * 2. Open Mon to Sun 7-day strip directly on canvas (1 tap opens This Week sheet)
 * 3. Full-bleed Ladder Hero Card (with inline 1-tap Skip + Undo & Week button)
 * 4. Compact Weekly Goal / Streak progress strip
 */
export function HomeExperience({
  pills,
  weekDays,
  todayKey,
  hero,
  unit,
  openDetail,
  blockLine,
  coverPhoto,
  programName,
  weekSchedule,
  weekDone,
  weekPlanned,
  streak,
  canSkipCoachPlan,
}: {
  pills: SmartPill[];
  weekDays: PlanDay[] | null;
  todayKey: string;
  hero: Hero | null;
  unit: WeightUnit;
  openDetail?: string;
  blockLine?: string;
  coverPhoto: string | null;
  programName: string | null;
  weekSchedule: ThisWeekScheduleProps | null;
  weekDone: number;
  weekPlanned: number;
  streak: number;
  canSkipCoachPlan: boolean;
}) {
  const router = useRouter();
  const [weekOpen, setWeekOpen] = useState(false);
  const [startingFree, startFree] = useTransition();

  function handleFreestyle() {
    if (startingFree) return;
    startFree(async () => {
      const r = await startOwnWorkoutAction();
      if (r.ok) {
        router.push(`/app/workouts/log/${r.sessionId}`);
        return;
      }
      const openId = r.inProgressId;
      toast.error(
        r.error,
        openId ? { action: { label: "Open it", onClick: () => router.push(`/app/workouts/log/${openId}`) } } : undefined,
      );
    });
  }

  const goalPct = weekPlanned > 0 ? Math.min(100, Math.round((weekDone / weekPlanned) * 100)) : 0;
  const ringR = 14;
  const ringCirc = 2 * Math.PI * ringR;
  const showGoalStrip = weekPlanned > 0 || streak > 0;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {pills.length > 0 && (
        <div className="la-strip" role="toolbar" aria-label="Quick actions">
          {pills.map((pill) => {
            const cls = `la-chip la-press ${pill.accent ? "is-accent" : ""}`;
            const inner = (
              <>
                {pill.dot && <span className="la-chip-dot" aria-hidden />}
                <PillIcon icon={pill.icon} />
                <span>{pill.label}</span>
                {pill.count && <span className="la-chip-count">{pill.count}</span>}
              </>
            );
            if (pill.kind === "action") {
              const onClick =
                pill.action === "open_week"
                  ? () => setWeekOpen(true)
                  : handleFreestyle;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={onClick}
                  disabled={pill.action === "start_freestyle" && startingFree}
                  className={cls}
                >
                  {inner}
                </button>
              );
            }
            return (
              <Link key={pill.key} href={pill.href} className={cls}>
                {inner}
              </Link>
            );
          })}
        </div>
      )}

      {weekDays && weekDays.length > 0 && (
        <div className="la-week-strip" role="group" aria-label="This week">
          {weekDays.map((d) => {
            const isToday = d.date === todayKey;
            const isDone = d.status === "done";
            const isPlanned = d.status === "planned" || d.status === "today";
            const isMissed = d.status === "missed";
            const cls = [
              "la-week-day",
              "la-press",
              isToday ? "is-today" : "",
              isDone ? "is-done" : "",
              isPlanned ? "is-planned" : "",
              isMissed ? "is-missed" : "",
              d.title && !isDone && !isMissed ? "is-priority" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => weekSchedule && setWeekOpen(true)}
                className={cls}
                aria-label={`${d.label} ${dayNumber(d.date)}: ${d.title ?? d.status}`}
              >
                <span className="la-week-dow">{d.label.slice(0, 1)}</span>
                <span className="la-week-ind">
                  {isDone ? <Check size={12} strokeWidth={2.8} /> : dayNumber(d.date)}
                </span>
                <span className="la-week-star" aria-hidden />
              </button>
            );
          })}
        </div>
      )}

      {hero && (
        <HomeHero
          hero={hero}
          unit={unit}
          openDetail={openDetail}
          blockLine={blockLine}
          coverPhoto={coverPhoto}
          programName={programName}
          onOpenWeek={weekSchedule ? () => setWeekOpen(true) : undefined}
          canSkipCoachPlan={canSkipCoachPlan}
        />
      )}

      {showGoalStrip && (
        <button
          type="button"
          onClick={() => (weekSchedule ? setWeekOpen(true) : router.push("/app/progress"))}
          className="la-goal-strip la-press"
        >
          <span className="la-goal-ring" aria-hidden>
            <svg viewBox="0 0 36 36">
              <circle cx="18" cy="18" r={ringR} fill="none" stroke="var(--hairline-strong)" strokeWidth="2.5" />
              {goalPct > 0 && (
                <circle
                  cx="18"
                  cy="18"
                  r={ringR}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={`${((goalPct / 100) * ringCirc).toFixed(1)} ${ringCirc.toFixed(1)}`}
                />
              )}
            </svg>
            <span className="la-goal-ring-pct">{weekPlanned > 0 ? `${goalPct}%` : `${streak}w`}</span>
          </span>
          <div className="la-goal-copy">
            <div className="la-goal-title">
              {weekPlanned > 0
                ? `${weekDone} of ${weekPlanned} workouts this week`
                : `${streak} ${streak === 1 ? "week" : "weeks"} training streak`}
            </div>
            <div className="la-goal-sub">
              {weekPlanned > 0 && streak > 0
                ? `${streak} week streak · Tap to manage your week`
                : weekSchedule
                  ? "Tap to skip, swap, or edit training days"
                  : "Tap to view your progress"}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </button>
      )}

      {weekSchedule && (
        <ThisWeekSheet open={weekOpen} onClose={() => setWeekOpen(false)} schedule={weekSchedule} />
      )}
    </div>
  );
}

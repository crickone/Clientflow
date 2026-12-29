"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Check, X } from "lucide-react";
import { toast } from "sonner";

import { WEEKDAY_SHORT, type PlanDay } from "@/lib/trainingProgress";
import { setProgramDaysAction } from "@/app/app/programs/actions";
import { saveTrainingDaysAction, setCoachPlanDayAction } from "@/app/app/actions";
import { QuickSkipButton, type SkipTarget } from "./QuickSkipButton";

export interface ThisWeekScheduleProps {
  programTitle: string;
  days: PlanDay[];
  todayKey: string;
  scheduleKind: "program" | "coach";
  weekdays: number[];
  skipTarget: SkipTarget | null;
  coachPlan?: {
    programId: number;
    currentDayPosition: number;
    allDayNames: string[];
  } | null;
}

function dayNumber(iso: string): string {
  const parts = iso.split("-");
  return parts[2] ? String(Number(parts[2])) : "";
}

/**
 * Ladder-inspired "This Week" slide-up sheet: fixed Mon to Sun rail on the left,
 * workout rows on the right, 1-tap Skip with Undo, coach-plan day switcher, and
 * 1-tap training weekday toggles.
 */
export function ThisWeekSheet({
  open,
  onClose,
  schedule,
}: {
  open: boolean;
  onClose: () => void;
  schedule: ThisWeekScheduleProps;
}) {
  const router = useRouter();
  const [selectedDays, setSelectedDays] = useState<number[]>(schedule.weekdays);
  const [savingDays, startSaveDays] = useTransition();
  const [swappingPos, setSwappingPos] = useState<number | null>(null);
  const [, startSwap] = useTransition();

  useEffect(() => {
    setSelectedDays(schedule.weekdays);
  }, [schedule.weekdays]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const daysChanged = selectedDays.join(",") !== schedule.weekdays.join(",");
  const activeIdx = schedule.days.findIndex((d) => d.status === "today" || d.status === "planned");

  function toggleDay(dayNum: number) {
    setSelectedDays((prev) =>
      prev.includes(dayNum) ? prev.filter((x) => x !== dayNum) : [...prev, dayNum].sort((a, b) => a - b),
    );
  }

  function handleSaveDays() {
    startSaveDays(async () => {
      const res =
        schedule.scheduleKind === "program"
          ? await setProgramDaysAction(selectedDays)
          : schedule.coachPlan
            ? await saveTrainingDaysAction(schedule.coachPlan.programId, selectedDays)
            : { ok: false as const, error: "Could not save training days." };
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Training days updated");
      router.refresh();
    });
  }

  function handleSelectCoachDay(dayPosition: number) {
    if (!schedule.coachPlan || dayPosition === schedule.coachPlan.currentDayPosition) return;
    setSwappingPos(dayPosition);
    startSwap(async () => {
      const res = await setCoachPlanDayAction(schedule.coachPlan!.programId, dayPosition);
      setSwappingPos(null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Switched next workout to ${res.dayName}`);
      router.refresh();
      onClose();
    });
  }

  return (
    <div
      className="la-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="This week schedule"
      onClick={onClose}
    >
      <div className="la-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="la-sheet-head">
          <div style={{ minWidth: 0 }}>
            <div className="la-mono" style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)" }}>
              {schedule.programTitle}
            </div>
            <h2 className="la-display" style={{ margin: "2px 0 0", fontSize: 21, color: "var(--text-primary)" }}>
              This Week
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="la-press"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
              color: "var(--text-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>

        <div className="la-sheet-body">
          <div style={{ display: "grid", gap: 8 }}>
            {schedule.days.map((d, idx) => {
              const isToday = d.date === schedule.todayKey;
              const isActive = idx === activeIdx && schedule.skipTarget !== null;
              const isRest = d.status === "rest";
              const isDone = d.status === "done";
              const isMissed = d.status === "missed";
              return (
                <div key={d.date} className="la-week-row">
                  <div className={`la-week-row-rail ${isToday ? "is-today" : ""}`}>
                    <span className="la-mono" style={{ fontSize: 10, fontWeight: 600, textTransform: "uppercase", color: isToday ? "var(--accent-ink)" : "var(--text-tertiary)" }}>
                      {d.label}
                    </span>
                    <span className="la-mono" style={{ fontSize: 13, fontWeight: 700, color: isToday ? "var(--accent-ink)" : "var(--text-primary)" }}>
                      {dayNumber(d.date)}
                    </span>
                  </div>

                  <div className={`la-week-row-card ${isToday ? "is-today" : ""} ${isRest ? "is-rest" : ""}`}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: isRest ? 500 : 600,
                          color: isRest || isMissed ? "var(--text-tertiary)" : "var(--text-primary)",
                          textDecoration: isMissed ? "line-through" : "none",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {d.title ?? (isRest ? "Rest day" : "Session")}
                      </div>
                      <div className="la-mono" style={{ fontSize: 10.5, color: isDone ? "var(--accent-ink)" : "var(--text-tertiary)", marginTop: 2, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                        {isDone ? "Completed" : isToday ? "Today" : isMissed ? "Missed" : isRest ? "Recovery" : "Scheduled"}
                      </div>
                    </div>

                    {isDone ? (
                      <span
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: "50%",
                          background: "var(--accent)",
                          color: "var(--accent-contrast)",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Check size={13} strokeWidth={2.6} />
                      </span>
                    ) : isActive && schedule.skipTarget ? (
                      <QuickSkipButton target={schedule.skipTarget} variant="compact" label="Skip" />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {schedule.coachPlan && schedule.coachPlan.allDayNames.length > 1 && (
            <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--hairline)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)" }} className="la-mono">
                <ArrowRightLeft size={12} strokeWidth={1.75} />
                <span>Swap next workout day</span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {schedule.coachPlan.allDayNames.map((name, pos) => {
                  const current = pos === schedule.coachPlan!.currentDayPosition;
                  const busy = swappingPos === pos;
                  return (
                    <button
                      key={`${name}-${pos}`}
                      type="button"
                      disabled={current || swappingPos !== null}
                      onClick={() => handleSelectCoachDay(pos)}
                      className="la-press"
                      style={{
                        height: 34,
                        padding: "0 11px",
                        borderRadius: 8,
                        border: current ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                        background: current ? "var(--accent-soft)" : "var(--surface-1)",
                        color: current ? "var(--accent-ink)" : "var(--text-primary)",
                        fontFamily: "inherit",
                        fontSize: 12.5,
                        fontWeight: current ? 700 : 500,
                        cursor: current ? "default" : "pointer",
                      }}
                    >
                      {busy ? "Switching..." : name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--hairline)" }}>
            <div className="la-mono" style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)" }}>
              Training days
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
              {WEEKDAY_SHORT.map((lbl, i) => {
                const dayNum = i + 1;
                const on = selectedDays.includes(dayNum);
                return (
                  <button
                    key={lbl}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleDay(dayNum)}
                    className="la-press"
                    style={{
                      height: 38,
                      borderRadius: 8,
                      border: on ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                      background: on ? "var(--accent)" : "var(--surface-1)",
                      color: on ? "var(--accent-contrast)" : "var(--text-secondary)",
                      fontFamily: "var(--font-mono), monospace",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {lbl.slice(0, 1)}
                  </button>
                );
              })}
            </div>
            {daysChanged && (
              <button
                type="button"
                disabled={savingDays}
                onClick={handleSaveDays}
                className="la-press"
                style={{
                  height: 40,
                  borderRadius: 10,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--accent-contrast)",
                  fontFamily: "inherit",
                  fontSize: 13.5,
                  fontWeight: 700,
                  cursor: savingDays ? "wait" : "pointer",
                }}
              >
                {savingDays ? "Saving..." : "Save training days"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

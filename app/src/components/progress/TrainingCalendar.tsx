"use client";

import { useMemo, useState } from "react";

import type { CalendarDay, TrainingCalendarData } from "./trainingCalendarModel";

type FilterMode = "all" | "workouts" | "classes";

const DOW_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

function formatLongDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function visibleState(day: CalendarDay, filter: FilterMode): {
  active: boolean;
  kind: "none" | "workout" | "class" | "both";
  items: string[];
} {
  if (day.isFuture) return { active: false, kind: "none", items: [] };
  if (filter === "workouts") {
    return {
      active: day.workouts.length > 0,
      kind: day.workouts.length > 0 ? "workout" : "none",
      items: day.workouts,
    };
  }
  if (filter === "classes") {
    return {
      active: day.classes.length > 0,
      kind: day.classes.length > 0 ? "class" : "none",
      items: day.classes,
    };
  }
  return {
    active: day.kind !== "none",
    kind: day.kind,
    items: [...day.workouts, ...day.classes],
  };
}

/**
 * Honest 12-week Mon to Sun training calendar grid.
 * Every square represents one exact calendar day (never auto-scaled), combining
 * logged workouts and attended classes with tap-to-inspect day breakdown.
 */
export function TrainingCalendar({
  data,
  showClassLegend = true,
}: {
  data: TrainingCalendarData;
  showClassLegend?: boolean;
}) {
  const hasBothTypes = data.stats.totalWorkouts > 0 && data.stats.totalClasses > 0;
  const [filter, setFilter] = useState<FilterMode>("all");

  const defaultSelected = useMemo(() => {
    // Pick today if trained, else the most recent active day, else today.
    let recentActive: string | null = null;
    for (const col of data.columns) {
      for (const d of col.days) {
        if (d.kind !== "none") recentActive = d.date;
      }
    }
    return recentActive ?? data.todayKey;
  }, [data]);

  const [selectedDate, setSelectedDate] = useState<string>(defaultSelected);

  const dayLookup = useMemo(() => {
    const map = new Map<string, CalendarDay>();
    for (const col of data.columns) {
      for (const d of col.days) map.set(d.date, d);
    }
    return map;
  }, [data]);

  const filteredStats = useMemo(() => {
    if (filter === "all") return data.stats;
    let activeDays = 0;
    let totalSessions = 0;
    let activeWeeks = 0;
    for (const col of data.columns) {
      let wkActive = 0;
      for (const d of col.days) {
        const s = visibleState(d, filter);
        if (s.active) {
          activeDays++;
          wkActive++;
          totalSessions += s.items.length;
        }
      }
      if (wkActive > 0) activeWeeks++;
    }
    return {
      ...data.stats,
      activeDays,
      totalSessions,
      activeWeeks,
    };
  }, [data, filter]);

  const selectedDay = dayLookup.get(selectedDate) ?? dayLookup.get(data.todayKey) ?? null;
  const selectedView = selectedDay ? visibleState(selectedDay, filter) : null;

  return (
    <div className="la-cal-card">
      <div className="la-cal-head">
        <div style={{ minWidth: 0 }}>
          <div className="la-mono la-cal-kicker">Last 12 weeks</div>
          <div className="la-cal-title">
            {filteredStats.activeDays} {filteredStats.activeDays === 1 ? "day" : "days"} trained
          </div>
        </div>

        {hasBothTypes && (
          <div className="la-cal-seg" role="tablist" aria-label="Filter training type">
            {(
              [
                { id: "all", label: "All" },
                { id: "workouts", label: "Lifts" },
                { id: "classes", label: "Classes" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={filter === opt.id}
                onClick={() => setFilter(opt.id)}
                className={`la-cal-seg-btn ${filter === opt.id ? "is-active" : ""}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Month header row aligned with the 12 week columns */}
      <div className="la-cal-wrap">
        <div className="la-cal-months" aria-hidden>
          <span />
          <div className="la-cal-months-cols">
            {data.columns.map((col) => (
              <span key={col.weekStart} className="la-mono la-cal-month">
                {col.monthLabel ?? ""}
              </span>
            ))}
          </div>
        </div>

        {/* Mon to Sun rows x 12 week columns */}
        <div className="la-cal-body" role="grid" aria-label="12-week training calendar">
          <div className="la-cal-dows" aria-hidden>
            {DOW_LABELS.map((lbl, idx) => (
              <span key={idx} className="la-mono la-cal-dow">
                {lbl}
              </span>
            ))}
          </div>

          <div className="la-cal-grid">
            {data.columns.map((col) => (
              <div key={col.weekStart} className="la-cal-col">
                {col.days.map((day) => {
                  const view = visibleState(day, filter);
                  const isSelected = selectedDate === day.date;
                  const label = day.isFuture
                    ? `${formatLongDate(day.date)}: upcoming`
                    : view.active
                      ? `${formatLongDate(day.date)}: ${view.items.join(", ")}`
                      : `${formatLongDate(day.date)}: rest day`;
                  return (
                    <button
                      key={day.date}
                      type="button"
                      disabled={day.isFuture}
                      onClick={() => setSelectedDate(day.date)}
                      aria-label={label}
                      aria-pressed={isSelected}
                      data-kind={view.kind}
                      data-today={day.isToday ? "true" : undefined}
                      data-future={day.isFuture ? "true" : undefined}
                      data-selected={isSelected ? "true" : undefined}
                      className="la-cal-cell"
                    >
                      {view.kind === "both" && <span className="la-cal-pip" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Tap-to-inspect day breakdown */}
      {selectedDay && selectedView && (
        <div className="la-cal-inspect">
          <span className="la-mono la-cal-inspect-date">
            {selectedDay.isToday ? "Today" : formatLongDate(selectedDay.date)}
          </span>
          <span className="la-cal-inspect-text">
            {selectedView.items.length > 0 ? selectedView.items.join(" · ") : "Rest day"}
          </span>
        </div>
      )}

      {/* Honest summary metrics */}
      <div className="la-cal-stats">
        <div className="la-cal-stat">
          <span className="la-mono la-cal-stat-num">{filteredStats.activeDays}</span>
          <span className="la-mono la-cal-stat-lbl">Active days</span>
        </div>
        <div className="la-cal-stat">
          <span className="la-mono la-cal-stat-num">{filteredStats.totalSessions}</span>
          <span className="la-mono la-cal-stat-lbl">Sessions</span>
        </div>
        <div className="la-cal-stat">
          <span className="la-mono la-cal-stat-num">
            {filteredStats.activeWeeks}/{filteredStats.totalWeeks}
          </span>
          <span className="la-mono la-cal-stat-lbl">Weeks active</span>
        </div>
      </div>

      {/* Compact legend */}
      <div className="la-cal-legend">
        <span className="la-cal-leg-item">
          <span className="la-cal-swatch" data-kind="workout" />
          <span>Workout</span>
        </span>
        {(showClassLegend || data.stats.totalClasses > 0) && (
          <span className="la-cal-leg-item">
            <span className="la-cal-swatch" data-kind="class" />
            <span>Class</span>
          </span>
        )}
        {hasBothTypes && (
          <span className="la-cal-leg-item">
            <span className="la-cal-swatch" data-kind="both">
              <span className="la-cal-pip" />
            </span>
            <span>Both</span>
          </span>
        )}
        <span className="la-cal-leg-item">
          <span className="la-cal-swatch" data-kind="none" />
          <span>Rest</span>
        </span>
      </div>
    </div>
  );
}

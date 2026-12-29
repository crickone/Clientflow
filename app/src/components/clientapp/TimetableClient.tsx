"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Lock } from "lucide-react";
import { toast } from "sonner";

import { Card, dayLabel } from "@/components/clientapp/ui";
import { UsualWeekCard } from "@/components/clientapp/UsualWeekCard";
import { bookClassAction, cancelClassAction } from "@/app/app/actions";
import type { UsualSlot } from "@/lib/clientapp/usualWeekModel";

interface ClientClass {
  id: number;
  date: string;
  name: string;
  startTime: string;
  endTime: string;
  location: string | null;
  instructor: string | null;
  color: string;
  capacity: number;
  filled: number;
  booked: boolean;
  status: string;
  requiresCredit?: boolean;
}

function weekLabel(weekStart: string) {
  const a = new Date(`${weekStart}T00:00:00`);
  const b = new Date(a);
  b.setDate(b.getDate() + 6);
  const mo = (d: Date) => d.toLocaleDateString("en-IE", { month: "short" });
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} to ${b.getDate()} ${mo(b)}`
    : `${a.getDate()} ${mo(a)} to ${b.getDate()} ${mo(b)}`;
}

function shortDow(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IE", { weekday: "short" }).slice(0, 3);
}

function dayNum(iso: string): string {
  const p = iso.split("-");
  return p[2] ? String(Number(p[2])) : "";
}

function durationMinutes(startTime: string, endTime: string): string | null {
  const m1 = /^(\d{1,2}):(\d{2})/.exec(startTime);
  const m2 = /^(\d{1,2}):(\d{2})/.exec(endTime);
  if (!m1 || !m2) return null;
  const mins = Number(m2[1]) * 60 + Number(m2[2]) - (Number(m1[1]) * 60 + Number(m1[2]));
  return mins > 0 ? `${mins}m` : null;
}

export function TimetableClient({
  weekStart,
  today,
  prevWeek,
  nextWeek,
  classes,
  canBook,
  frozenBlocked = false,
  creditSummary = null,
  usualSlots = [],
  usualCreditsLeft = null,
  usualHasLastWeekMatch = false,
}: {
  weekStart: string;
  today: string;
  prevWeek: string;
  nextWeek: string;
  classes: ClientClass[];
  canBook: boolean;
  frozenBlocked?: boolean;
  creditSummary?: string | null;
  usualSlots?: UsualSlot[];
  usualCreditsLeft?: number | null;
  usualHasLastWeekMatch?: boolean;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [, start] = useTransition();

  const byDay = useMemo(() => {
    const m = new Map<string, ClientClass[]>();
    for (const c of classes) {
      if (c.status === "cancelled") continue;
      const arr = m.get(c.date) ?? [];
      arr.push(c);
      m.set(c.date, arr);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [classes]);

  const defaultSelected = useMemo(() => {
    if (byDay.length === 0) return "all";
    const hasToday = byDay.some(([d]) => d === today);
    if (hasToday) return today;
    const firstUpcoming = byDay.find(([d]) => d >= today);
    return firstUpcoming ? firstUpcoming[0] : byDay[0][0];
  }, [byDay, today]);

  const [selectedDay, setSelectedDay] = useState<string>(defaultSelected);

  useEffect(() => {
    setSelectedDay(defaultSelected);
  }, [defaultSelected, weekStart]);

  const visibleDays = useMemo(() => {
    if (selectedDay === "all") return byDay;
    return byDay.filter(([d]) => d === selectedDay);
  }, [byDay, selectedDay]);

  const go = (week: string) => router.push(`/app/timetable?week=${week}`);

  const act = (c: ClientClass) => {
    if (!c.booked && !canBook) {
      toast.error(
        frozenBlocked
          ? "Your membership is currently frozen."
          : "You need an active membership or session package to book classes.",
      );
      return;
    }
    setPendingId(c.id);
    start(async () => {
      const res = c.booked ? await cancelClassAction(c.id) : await bookClassAction(c.id);
      setPendingId(null);
      if (res.ok) {
        toast.success(c.booked ? "Booking cancelled" : "Booked in");
        router.refresh();
      } else toast.error(res.error);
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h1 className="la-display" style={{ margin: 0, fontSize: 26, color: "var(--text-primary)" }}>
          Classes
        </h1>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <button type="button" onClick={() => go(prevWeek)} aria-label="Previous week" className="la-press" style={navBtn}>
            <ChevronLeft size={16} strokeWidth={1.75} />
          </button>
          <span className="la-mono" style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", padding: "0 4px" }}>
            {weekLabel(weekStart)}
          </span>
          <button type="button" onClick={() => go(nextWeek)} aria-label="Next week" className="la-press" style={navBtn}>
            <ChevronRight size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {!canBook ? (
        <div
          onClick={() => router.push("/app/membership")}
          className="la-press"
          style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--accent)", background: "var(--accent-soft)", cursor: "pointer" }}
        >
          <Lock size={15} strokeWidth={1.75} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
              {frozenBlocked ? "Membership frozen" : "Membership or package required"}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {frozenBlocked
                ? "Your membership is currently frozen. Contact the gym to resume booking."
                : "Activate a membership or session package to book classes."}
            </div>
          </div>
          <ChevronRight size={15} strokeWidth={1.7} style={{ color: "var(--accent-ink)" }} />
        </div>
      ) : creditSummary ? (
        <div
          onClick={() => router.push("/app/membership")}
          className="la-press"
          style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 13px", borderRadius: 10, border: "1px solid var(--hairline)", background: "var(--surface-1)", cursor: "pointer" }}
        >
          <div style={{ flex: 1, fontSize: 12.5, fontWeight: 500, color: "var(--text-secondary)" }}>
            {creditSummary}
          </div>
          <ChevronRight size={15} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
        </div>
      ) : null}

      {canBook && usualSlots.length > 0 && (
        <UsualWeekCard
          slots={usualSlots}
          creditsLeft={usualCreditsLeft}
          hasLastWeekMatch={usualHasLastWeekMatch}
          todayIso={today}
          compact
        />
      )}

      {byDay.length > 1 && (
        <div className="la-day-tabs" role="tablist" aria-label="Choose day">
          <button
            type="button"
            role="tab"
            aria-selected={selectedDay === "all"}
            onClick={() => setSelectedDay("all")}
            className={`la-day-tab la-press ${selectedDay === "all" ? "is-selected" : ""}`}
          >
            <span className="la-day-tab-dow">Week</span>
            <span className="la-day-tab-num">All</span>
          </button>
          {byDay.map(([date, list]) => {
            const active = selectedDay === date;
            const hasBooked = list.some((c) => c.booked);
            return (
              <button
                key={date}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedDay(date)}
                className={`la-day-tab la-press ${active ? "is-selected" : ""}`}
              >
                <span className="la-day-tab-dow">{date === today ? "Today" : shortDow(date)}</span>
                <span className="la-day-tab-num">{dayNum(date)}</span>
                {hasBooked && !active && (
                  <span style={{ width: 4, height: 4, borderRadius: "50%", background: "var(--accent)" }} aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      )}

      {visibleDays.length === 0 && (
        <Card>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)", textAlign: "center", padding: "12px 0" }}>
            No classes scheduled this week.
          </div>
        </Card>
      )}

      {visibleDays.map(([date, list]) => (
        <div key={date} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="la-mono" style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em", color: date === today ? "var(--accent-ink)" : "var(--text-tertiary)", margin: "2px 2px 0" }}>
            {dayLabel(date, { weekday: "long", day: "numeric", month: "short" })}
            {date === today ? " · Today" : ""}
          </div>
          {list.map((c) => {
            const full = c.filled >= c.capacity;
            const busy = pendingId === c.id;
            const locked = !c.booked && !canBook;
            const spotsLeft = Math.max(0, c.capacity - c.filled);
            const dur = durationMinutes(c.startTime, c.endTime);
            return (
              <div
                key={c.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "11px 12px",
                  borderRadius: 10,
                  border: c.booked ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                  background: "var(--surface-1)",
                }}
              >
                <div
                  style={{
                    width: 54,
                    padding: "7px 4px",
                    borderRadius: 8,
                    background: "var(--surface-2)",
                    border: "1px solid var(--hairline)",
                    borderLeft: `3px solid ${c.color}`,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <span className="la-mono" style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.1 }}>
                    {c.startTime}
                  </span>
                  {dur && (
                    <span className="la-mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginTop: 2 }}>
                      {dur}
                    </span>
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{c.name}</span>
                    {c.requiresCredit === false && (
                      <span
                        className="la-mono"
                        style={{
                          fontSize: 9.5,
                          fontWeight: 600,
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                          padding: "2px 6px",
                          borderRadius: 6,
                          border: "1px solid var(--hairline)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        Free
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                    {c.instructor ? c.instructor : "Coach led"}
                    {c.location ? ` · ${c.location}` : ""}
                  </div>
                  <div className="la-mono" style={{ fontSize: 11, color: full && !c.booked ? "var(--accent-ink)" : "var(--text-tertiary)", marginTop: 2 }}>
                    {full ? "Class full" : `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left · ${c.filled}/${c.capacity}`}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => act(c)}
                  disabled={busy || (!c.booked && full)}
                  className="la-press"
                  style={{
                    flexShrink: 0,
                    height: 36,
                    padding: "0 13px",
                    borderRadius: 8,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: busy || (!c.booked && full) ? "default" : "pointer",
                    border: c.booked ? "1px solid var(--accent)" : full || locked ? "1px solid var(--hairline)" : "1px solid transparent",
                    background: c.booked ? "var(--accent-soft)" : full || locked ? "transparent" : "var(--accent)",
                    color: c.booked ? "var(--accent-ink)" : full || locked ? "var(--text-tertiary)" : "var(--accent-contrast)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    fontFamily: "inherit",
                  }}
                >
                  {busy ? "..." : c.booked ? (<><Check size={13} strokeWidth={2.5} /> Booked</>) : full ? "Full" : locked ? (<><Lock size={12} strokeWidth={1.8} /> Book</>) : "Book"}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const navBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: 8,
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-secondary)",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, Check, Loader2, Repeat } from "lucide-react";
import { toast } from "sonner";

import { bookUsualWeekAction } from "@/app/app/actions";
import { dayLabel } from "@/components/clientapp/ui";
import type { UsualSlot } from "@/lib/clientapp/usualWeekModel";

function shortDay(iso: string, todayIso: string): string {
  if (iso === todayIso) return "Today";
  return dayLabel(iso, { weekday: "short", day: "numeric", month: "short" });
}

export function UsualWeekCard({
  slots,
  creditsLeft,
  hasLastWeekMatch,
  todayIso,
  compact = false,
}: {
  slots: UsualSlot[];
  creditsLeft: number | null;
  hasLastWeekMatch: boolean;
  todayIso: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [bookedCount, setBookedCount] = useState<number | null>(null);

  // Pre-select up to the member's remaining credit balance (free classes don't count against cap).
  const initialSelected = useMemo(() => {
    const out = new Set<number>();
    let budget = creditsLeft;
    for (const s of slots) {
      if (!s.requiresCredit || budget === null) {
        out.add(s.sessionId);
      } else if (budget > 0) {
        out.add(s.sessionId);
        budget -= 1;
      }
    }
    return out;
  }, [slots, creditsLeft]);

  const [selected, setSelected] = useState<Set<number>>(initialSelected);

  if (slots.length === 0) return null;

  const toggle = (id: number) => {
    if (pending || bookedCount !== null) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedIds = slots.filter((s) => selected.has(s.sessionId)).map((s) => s.sessionId);

  const bookAll = () => {
    if (selectedIds.length === 0 || pending) return;
    start(async () => {
      const res = await bookUsualWeekAction(selectedIds);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.bookedIds.length > 0) {
        setBookedCount(res.bookedIds.length);
        const msg =
          res.bookedIds.length === 1
            ? "Booked your usual class."
            : `Booked ${res.bookedIds.length} classes for this week.`;
        toast.success(msg);
        if (res.failed.length > 0) {
          toast.info(res.failed[0].error);
        }
        window.setTimeout(() => router.refresh(), 550);
      } else if (res.failed.length > 0) {
        toast.error(res.failed[0].error);
      }
    });
  };

  if (bookedCount !== null) {
    return (
      <section className="pk-magic-card pk-usual-done" aria-live="polite">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            style={{
              width: 38,
              height: 38,
              borderRadius: 999,
              background: "color-mix(in srgb, var(--success) 18%, transparent)",
              color: "var(--success)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <CalendarCheck2 size={20} />
          </span>
          <div style={{ display: "grid", gap: 2 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>
              {bookedCount === 1 ? "You're booked in" : `${bookedCount} classes locked in`}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Your week is set. See you on the floor.
            </div>
          </div>
        </div>
      </section>
    );
  }

  const headline =
    slots.length === 1
      ? `Book ${shortDay(slots[0].date, todayIso)} ${slots[0].startTime}?`
      : `Book your usual ${slots.length} classes?`;

  return (
    <section
      className="pk-magic-card"
      aria-label="One-tap usual week rebooking"
      style={compact ? { padding: 14, gap: 10 } : undefined}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--accent-ink)" }}>
          <Repeat size={12.5} aria-hidden />
          <span>{hasLastWeekMatch ? "Same as last week" : "Your usual week"}</span>
        </div>
        {creditsLeft !== null && (
          <span style={{ fontSize: 11.5, color: "var(--text-tertiary)", fontVariantNumeric: "tabular-nums" }}>
            {creditsLeft} {creditsLeft === 1 ? "credit" : "credits"} left
          </span>
        )}
      </div>

      <div style={{ display: "grid", gap: 3 }}>
        <h2 style={{ margin: 0, fontSize: compact ? 17 : 19, fontWeight: 800, lineHeight: 1.2, letterSpacing: "-0.015em", color: "var(--text-primary)" }}>
          {headline}
        </h2>
        {slots.length > 1 && (
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
            Tap any slot to skip it, or book them all in one tap.
          </p>
        )}
      </div>

      <div style={{ display: "grid", gap: 7 }}>
        {slots.map((s) => {
          const on = selected.has(s.sessionId);
          return (
            <button
              key={s.sessionId}
              type="button"
              onClick={() => toggle(s.sessionId)}
              aria-pressed={on}
              className={`pk-usual-slot${on ? " pk-usual-slot--on" : ""}`}
            >
              <span
                aria-hidden
                style={{
                  width: 3,
                  alignSelf: "stretch",
                  borderRadius: 99,
                  background: s.color || "var(--accent)",
                  opacity: on ? 1 : 0.35,
                  flexShrink: 0,
                }}
              />
              <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-primary)" }}>
                    {shortDay(s.date, todayIso)} · {s.startTime}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {s.name}
                  </span>
                </div>
                {(s.instructor || s.spotsLeft <= 3) && (
                  <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 1 }}>
                    {s.instructor ? s.instructor : ""}
                    {s.instructor && s.spotsLeft <= 3 ? " · " : ""}
                    {s.spotsLeft <= 3 ? (
                      <span style={{ color: "var(--accent-ink)" }}>
                        {s.spotsLeft} {s.spotsLeft === 1 ? "spot" : "spots"} left
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
              <span
                aria-hidden
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 999,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  border: on ? "1.5px solid var(--success)" : "1.5px solid var(--field-border)",
                  background: on ? "var(--success)" : "transparent",
                  color: on ? "#06140c" : "transparent",
                  transition: "background-color 140ms ease, border-color 140ms ease",
                }}
              >
                <Check size={13} strokeWidth={2.8} />
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={bookAll}
        disabled={pending || selectedIds.length === 0}
        className="pk-magic-cta"
      >
        {pending ? (
          <>
            <Loader2 size={16} className="spin" />
            <span>Booking…</span>
          </>
        ) : selectedIds.length === 0 ? (
          <span>Select at least one class</span>
        ) : selectedIds.length === 1 ? (
          <span>Book 1 class in 1 tap</span>
        ) : (
          <span>Book {selectedIds.length} classes in 1 tap</span>
        )}
      </button>
    </section>
  );
}

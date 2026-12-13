"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CalendarCheck2, Clock, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Logo } from "@/components/ui/Logo";
import { dayLabel } from "@/components/clientapp/ui";
import { confirmOneTapRebookAction } from "@/app/app/rebook/actions";

export function OneTapRebookCard({
  token,
  logoSrc,
  businessName,
  firstName,
  status,
  sessionName,
  date,
  startTime,
  endTime,
  instructor,
  spotsLeft,
}: {
  token: string;
  logoSrc: string | null;
  businessName: string;
  firstName: string;
  status: "ready" | "already_booked" | "full" | "passed";
  sessionName: string;
  date: string;
  startTime: string;
  endTime: string;
  instructor: string | null;
  spotsLeft: number;
}) {
  const [booked, setBooked] = useState(status === "already_booked");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const grabSpot = () => {
    setError(null);
    start(async () => {
      const res = await confirmOneTapRebookAction(token);
      if (res.ok) {
        setBooked(true);
        toast.success(`Booked into ${res.sessionName} at ${res.startTime}.`);
      } else {
        setError(res.error);
      }
    });
  };

  const formattedDay = dayLabel(date, { weekday: "long", day: "numeric", month: "long" });

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "24px", gap: 22, maxWidth: 420, margin: "0 auto" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
        <Logo src={logoSrc} alt={businessName} height={34} />
      </div>

      <section className="pk-magic-card" style={{ padding: 20, gap: 14 }}>
        <div className="pk-magic-sheen" aria-hidden />
        {booked ? (
          <>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--success)", fontSize: 12, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", fontFamily: "var(--font-mono), monospace" }}>
              <CalendarCheck2 size={15} />
              <span>Spot reserved</span>
            </div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "var(--text-primary)", lineHeight: 1.15 }}>
              You&apos;re booked in{firstName ? `, ${firstName}` : ""}.
            </h1>
            <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              <strong style={{ color: "var(--text-primary)" }}>{sessionName}</strong> · {formattedDay}, {startTime}–{endTime}
              {instructor ? ` with ${instructor}` : ""}.
            </p>
            <Link href="/app/timetable" className="pk-magic-cta" style={{ marginTop: 4 }}>
              Open my timetable
            </Link>
          </>
        ) : status === "full" || status === "passed" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800, color: "var(--text-primary)" }}>
              {status === "full" ? "That class just filled up" : "That class has already started"}
            </h1>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {sessionName} ({formattedDay}, {startTime}) is no longer open, but you can pick another time on your timetable.
            </p>
            <Link href="/app/timetable" className="pk-magic-cta" style={{ marginTop: 4 }}>
              Browse open classes
            </Link>
          </>
        ) : (
          <>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--accent-ink)", fontFamily: "var(--font-mono), monospace" }}>
              1-TAP REBOOK
            </div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "var(--text-primary)", lineHeight: 1.15 }}>
              {firstName ? `Jump into this one, ${firstName}?` : "Grab this spot instead?"}
            </h1>
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 14,
                border: "1px solid var(--hairline)",
                background: "var(--surface-2)",
                display: "grid",
                gap: 4,
              }}
            >
              <div style={{ fontSize: 15.5, fontWeight: 700, color: "var(--text-primary)" }}>{sessionName}</div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
                <Clock size={13} />
                <span>{formattedDay} · {startTime}–{endTime}</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                {instructor ? `${instructor} · ` : ""}
                {spotsLeft} {spotsLeft === 1 ? "spot" : "spots"} left
              </div>
            </div>

            {error && <div style={{ color: "#f87171", fontSize: 13 }}>{error}</div>}

            <button type="button" onClick={grabSpot} disabled={pending} className="pk-magic-cta">
              {pending ? <Loader2 size={16} className="spin" /> : "Reserve this spot in 1 tap"}
            </button>
            <Link href="/app/timetable" style={{ textAlign: "center", fontSize: 12.5, color: "var(--text-secondary)", textDecoration: "none" }}>
              Pick a different time instead
            </Link>
          </>
        )}
      </section>
    </div>
  );
}

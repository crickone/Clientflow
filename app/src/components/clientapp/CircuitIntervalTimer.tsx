"use client";

import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, Timer } from "lucide-react";

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

/**
 * Tactile work/rest interval & circuit timer embedded inside cardio/circuit
 * cards in the player workout logger. Supports Rounds, EMOM, AMRAP, and
 * work/rest interval repeats.
 */
export function CircuitIntervalTimer({
  workSec,
  restSec,
  rounds = 1,
  modeLabel,
}: {
  workSec: number;
  restSec: number;
  rounds?: number;
  modeLabel?: string;
}) {
  const safeWork = Math.max(5, Math.round(workSec || 45));
  const safeRest = Math.max(0, Math.round(restSec || 0));
  const totalRounds = Math.max(1, Math.min(30, Math.round(rounds || 1)));

  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<"work" | "rest" | "done">("work");
  const [round, setRound] = useState(1);
  const [remaining, setRemaining] = useState(safeWork);

  useEffect(() => {
    if (!running || phase === "done") return;
    const id = setInterval(() => {
      setRemaining((prev) => {
        if (prev > 1) return prev - 1;
        // Phase transition
        if (phase === "work") {
          if (safeRest > 0 && round < totalRounds) {
            setPhase("rest");
            return safeRest;
          }
          if (round < totalRounds) {
            setRound((r) => r + 1);
            return safeWork;
          }
          setPhase("done");
          setRunning(false);
          return 0;
        }
        // Rest finished -> next work round
        if (round < totalRounds) {
          setRound((r) => r + 1);
          setPhase("work");
          return safeWork;
        }
        setPhase("done");
        setRunning(false);
        return 0;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [running, phase, round, totalRounds, safeWork, safeRest]);

  const reset = () => {
    setRunning(false);
    setPhase("work");
    setRound(1);
    setRemaining(safeWork);
  };

  const phaseColor =
    phase === "done"
      ? "var(--status-ok, #3fb950)"
      : phase === "rest"
        ? "var(--status-warn, #d29922)"
        : "var(--accent-ink, var(--text-primary))";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "10px 12px",
        borderRadius: "var(--radius)",
        background: "var(--surface-2)",
        border: "1px solid var(--hairline)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
        <Timer size={16} style={{ color: phaseColor, flexShrink: 0 }} aria-hidden />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
            {modeLabel ? `${modeLabel} · ` : ""}
            {phase === "done"
              ? "Complete"
              : `${phase === "work" ? "Work" : "Rest"} · Round ${round}/${totalRounds}`}
          </div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
              color: phaseColor,
              lineHeight: 1.15,
            }}
          >
            {fmt(remaining)}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => {
            if (phase === "done") reset();
            setRunning((v) => !v);
          }}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "6px 11px",
            borderRadius: 999,
            border: "none",
            background: "var(--text-primary)",
            color: "var(--surface-1)",
            fontSize: 12,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {running ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
          {running ? "Pause" : phase === "done" ? "Restart" : "Start"}
        </button>
        <button
          type="button"
          onClick={reset}
          aria-label="Reset timer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 30,
            height: 30,
            borderRadius: 999,
            border: "1px solid var(--hairline)",
            background: "transparent",
            color: "var(--text-secondary)",
            cursor: "pointer",
          }}
        >
          <RotateCcw size={13} aria-hidden />
        </button>
      </div>
    </div>
  );
}

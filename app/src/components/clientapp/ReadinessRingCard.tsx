import Link from "next/link";
import { ChevronRight } from "lucide-react";

import type { ReadinessSnapshot } from "@/lib/wearables/readiness";

const R = 32;
const CIRC = 2 * Math.PI * R;

function bandStroke(band: ReadinessSnapshot["band"]): string {
  if (band === "peak") return "var(--success)";
  if (band === "recover") return "var(--warning)";
  return "var(--accent)";
}

/**
 * Whoop/Oura-style biometric readiness radial ring with latest recovery cues
 * and tabular-nums vitals. Pure markup (no client JS required).
 */
export function ReadinessRingCard({
  snapshot,
  href,
  deviceLabel,
}: {
  snapshot: ReadinessSnapshot;
  href?: string;
  deviceLabel?: string;
}) {
  const stroke = bandStroke(snapshot.band);
  const pct = Math.max(0.04, Math.min(1, snapshot.score / 100));
  const chips: Array<{ label: string; value: string }> = [];
  if (snapshot.metrics.sleep) chips.push({ label: "Sleep", value: snapshot.metrics.sleep });
  if (snapshot.metrics.hrvMs !== undefined) chips.push({ label: "HRV", value: `${snapshot.metrics.hrvMs} ms` });
  if (snapshot.metrics.restingHr !== undefined) chips.push({ label: "RHR", value: `${snapshot.metrics.restingHr} bpm` });
  if (chips.length < 3 && snapshot.metrics.steps !== undefined) {
    chips.push({ label: "Steps", value: snapshot.metrics.steps.toLocaleString("en-IE") });
  }

  const inner = (
    <section
      aria-label={`Readiness score ${snapshot.score} out of 100`}
      style={{
        background: "var(--surface-1)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius-lg, 14px)",
        padding: 16,
        boxShadow: "var(--shadow-1)",
        display: "grid",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <svg
          width="78"
          height="78"
          viewBox="0 0 78 78"
          role="img"
          aria-label={`Readiness ${snapshot.score}`}
          style={{ flexShrink: 0 }}
        >
          <circle
            cx="39"
            cy="39"
            r={R}
            fill="none"
            stroke="var(--surface-2)"
            strokeWidth="6.5"
          />
          <circle
            cx="39"
            cy="39"
            r={R}
            fill="none"
            stroke={stroke}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={`${(pct * CIRC).toFixed(1)} ${CIRC.toFixed(1)}`}
            transform="rotate(-90 39 39)"
          />
          <text
            x="39"
            y="41"
            textAnchor="middle"
            style={{
              fill: "var(--text-primary)",
              fontSize: 20,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {snapshot.score}
          </text>
          <text
            x="39"
            y="53"
            textAnchor="middle"
            style={{
              fill: "var(--text-tertiary)",
              fontSize: 8.5,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            READY
          </text>
        </svg>

        <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span
              style={{
                fontFamily: "var(--font-mono), monospace",
                fontSize: 10.5,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--accent-ink)",
              }}
            >
              {deviceLabel ? `${deviceLabel} · ` : ""}
              {snapshot.source === "device" ? "Recovery" : "Recovery est."}
            </span>
            {href && <ChevronRight size={15} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />}
          </div>
          <div style={{ fontSize: 15.5, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.25 }}>
            {snapshot.label}
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {snapshot.cue}
          </div>
        </div>
      </div>

      {chips.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${chips.length}, minmax(0, 1fr))`,
            gap: 8,
            paddingTop: 10,
            borderTop: "1px solid var(--hairline)",
          }}
        >
          {chips.map((c) => (
            <div
              key={c.label}
              style={{
                background: "var(--surface-2)",
                borderRadius: 10,
                padding: "8px 10px",
                display: "grid",
                gap: 2,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>{c.label}</span>
              <strong
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {c.value}
              </strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  if (href) {
    return (
      <Link href={href} style={{ display: "block", textDecoration: "none" }}>
        {inner}
      </Link>
    );
  }
  return inner;
}

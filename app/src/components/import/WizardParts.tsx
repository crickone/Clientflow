"use client";

/**
 * The look the import wizards share (members: components/clients/ImportWizard,
 * leads: components/leads/LeadImportWizard): the step bar, stat chips,
 * headings and the card, drop zone, hint and dropdown styles.
 */
import { Check } from "lucide-react";

export function Stepper({ step, labels }: { step: number; labels: readonly string[] }) {
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 18, flexWrap: "wrap" }}>
      {labels.map((label, i) => {
        const n = i + 1;
        const active = n === step;
        const done = n < step;
        return (
          <div
            key={label}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12.5,
              color: active ? "var(--text-primary)" : done ? "var(--text-secondary)" : "var(--text-tertiary)",
            }}
          >
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: 999,
                display: "grid",
                placeItems: "center",
                fontSize: 11,
                background: active ? "var(--accent)" : done ? "rgba(34,197,94,0.16)" : "var(--surface-2)",
                color: active ? "#0a0a0c" : done ? "#22c55e" : "var(--text-tertiary)",
                border: "1px solid var(--hairline)",
              }}
            >
              {done ? <Check size={12} /> : n}
            </span>
            {label}
            {n < labels.length && <span style={{ color: "var(--text-tertiary)", marginLeft: 2 }}>›</span>}
          </div>
        );
      })}
    </div>
  );
}

export function Stat({ label, tone }: { label: string; tone: "good" | "bad" | "muted" | "accent" }) {
  const c = {
    good: { bg: "rgba(34,197,94,0.12)", fg: "#22c55e" },
    bad: { bg: "rgba(239,68,68,0.12)", fg: "#f87171" },
    muted: { bg: "var(--surface-2)", fg: "var(--text-secondary)" },
    accent: { bg: "rgba(201,162,76,0.14)", fg: "var(--accent)" },
  }[tone];
  return (
    <span style={{ fontSize: 12.5, fontWeight: 500, padding: "4px 10px", borderRadius: 7, background: c.bg, color: c.fg }}>
      {label}
    </span>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{children}</div>;
}
export function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 12, fontSize: 12.5, color: "#fbbf24", background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.2)", padding: "8px 12px", borderRadius: "var(--radius)" }}>
      {children}
    </div>
  );
}
export function Dim({ children }: { children: React.ReactNode }) {
  return <span className="dt-muted">{children}</span>;
}

export const card: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  background: "var(--surface-1)",
  padding: 20,
};
export const dropzone: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 12,
  padding: "48px 24px",
  border: "1.5px dashed var(--hairline)",
  borderRadius: "var(--radius)",
  cursor: "pointer",
  background: "var(--surface-2)",
};
export const hint: React.CSSProperties = { fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.55, margin: 0 };
export const select: React.CSSProperties = {
  height: 36,
  padding: "0 10px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 13,
};

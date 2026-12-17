import { riskShown, stageLabel } from "@/lib/labels";
import type { Risk } from "@/lib/types";

export function RiskCard({ risk, stage }: { risk: Risk; stage?: string | null }) {
  if (stage && !riskShown(stage)) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="chip" style={{ alignSelf: "flex-start" }}>{stageLabel(stage)}</span>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          Churn risk is paused while this business is marked as {stageLabel(stage).toLowerCase()}.
        </p>
      </div>
    );
  }

  const colour = risk.level === "high" ? "var(--red)" : risk.level === "medium" ? "var(--amber)" : "var(--green)";
  const chipClass = risk.level === "high" ? "suspended" : risk.level === "medium" ? "past_due" : "active";

  return (
    <div style={{ display: "flex", gap: 18, alignItems: "flex-start" }}>
      <div
        style={{
          minWidth: 64,
          padding: "10px 12px",
          borderRadius: "var(--radius)",
          background: "var(--surface-2)",
          border: "1px solid var(--hairline)",
          textAlign: "center",
        }}
      >
        <div
          style={{
            fontFamily: "var(--font-mono), ui-monospace, monospace",
            fontSize: 28,
            fontWeight: 500,
            lineHeight: 1,
            color: colour,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {risk.score}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 4 }}>/ 100</div>
      </div>

      <div style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>
        <div style={{ marginBottom: 8 }}>
          <span className={`chip ${chipClass}`}>{risk.level} risk</span>
        </div>
        {risk.reasons.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            No churn signals detected.
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4, lineHeight: 1.45 }}>
            {risk.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

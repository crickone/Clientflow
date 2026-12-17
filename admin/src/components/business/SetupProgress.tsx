import type { SetupView } from "@/lib/types";

/** How far through setup the business is, and where it is stuck. */
export function SetupProgress({ setup }: { setup: SetupView }) {
  if (setup.total === 0 && setup.steps.length === 0) {
    return (
      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
        Setup checklist is not available for this business yet.
      </p>
    );
  }

  const pct = setup.total === 0 ? 0 : Math.round((setup.resolved / setup.total) * 100);
  const allRequiredDone = setup.requiredTotal > 0 && setup.requiredDone >= setup.requiredTotal;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ fontSize: 13.5, color: "var(--text-primary)" }}>
          <strong>{setup.requiredDone}</strong> of <strong>{setup.requiredTotal}</strong> required steps done
          {setup.nextTitle ? (
            <span style={{ color: "var(--text-secondary)" }}> · Next: {setup.nextTitle}</span>
          ) : (
            <span style={{ color: allRequiredDone ? "var(--green)" : "var(--text-secondary)" }}> · Complete</span>
          )}
        </div>
        <span
          style={{
            fontFamily: "var(--font-mono), ui-monospace, monospace",
            fontSize: 12.5,
            fontVariantNumeric: "tabular-nums",
            color: pct === 100 ? "var(--green)" : "var(--text-secondary)",
          }}
        >
          {pct}%
        </span>
      </div>

      <div className="bar" aria-label={`${pct}% of setup done`}>
        <i style={{ width: `${pct}%` }} />
      </div>

      <ul className="steps">
        {setup.steps.map((s) => (
          <li key={s.id} className={s.done ? "is-done" : s.skipped ? "is-skipped" : undefined}>
            <i aria-hidden />
            <span>
              {s.title}
              {s.skipped && <span className="step-opt"> · skipped</span>}
              {s.optional && !s.done && !s.skipped ? <span className="step-opt"> · optional</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

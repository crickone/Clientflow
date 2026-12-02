export function FunnelView({ steps, empty }: { steps: { label: string; value: number }[]; empty: string }) {
  const first = steps[0]?.value ?? 0;
  if (steps.length === 0 || first === 0) {
    return <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 14 }}>{empty}</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {steps.map((s, i) => {
        const ofFirst = Math.round((s.value / first) * 1000) / 10;
        const prev = i > 0 ? steps[i - 1]!.value : 0;
        const conv = i > 0 && prev > 0 ? Math.round((s.value / prev) * 1000) / 10 : null;
        const widthPct = s.value > 0 ? Math.max(4, Math.min(100, (s.value / first) * 100)) : 0;
        return (
          <div key={`${s.label}:${i}`} style={{ display: "grid", gap: 5 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, fontSize: 12.5 }}>
              <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{s.label}</span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  color: "var(--text-primary)",
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span>{s.value.toLocaleString("en-IE")}</span>
                <span style={{ fontSize: 11.5, color: "var(--text-tertiary)", fontWeight: 400 }}>{ofFirst}%</span>
                {conv !== null && (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontFamily: "var(--font-mono), monospace",
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: "var(--accent-soft)",
                      color: "var(--accent-ink)",
                      fontWeight: 600,
                    }}
                  >
                    {conv}% step
                  </span>
                )}
              </span>
            </div>
            <div style={{ height: 9, background: "var(--surface-2)", borderRadius: 999, overflow: "hidden" }}>
              <div
                className="bar-grow"
                style={{
                  width: `${widthPct}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: "linear-gradient(90deg, var(--accent) 0%, var(--accent-hover) 100%)",
                  opacity: Math.max(0.55, 1 - i * 0.1),
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

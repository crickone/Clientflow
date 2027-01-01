const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function HeatmapView({ grid, empty }: { grid: number[][]; empty: string }) {
  const max = Math.max(0, ...grid.flat());
  if (max === 0) {
    return <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 15 }}>{empty}</div>;
  }
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ overflowX: "auto" }}>
        <div
          style={{
            minWidth: 380,
            display: "grid",
            gridTemplateColumns: "34px repeat(24, 1fr)",
            gap: 3,
            alignItems: "center",
          }}
        >
          <div />
          {Array.from({ length: 24 }, (_, h) => (
            <div
              key={h}
              style={{
                fontFamily: "var(--font-mono), monospace",
                fontSize: 10.5,
                color: "var(--text-tertiary)",
                textAlign: "left",
              }}
            >
              {h % 6 === 0 ? `${String(h).padStart(2, "0")}` : ""}
            </div>
          ))}
          {DAYS.map((d, r) => (
            <HeatRow key={d} day={d} row={grid[r] ?? []} max={max} />
          ))}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 6,
          fontSize: 12,
          color: "var(--text-tertiary)",
        }}
      >
        <span>Less</span>
        {[0, 0.25, 0.5, 0.75, 1].map((lvl) => (
          <span
            key={lvl}
            style={{
              width: 11,
              height: 11,
              borderRadius: 3,
              background: lvl === 0 ? "var(--surface-2)" : "var(--accent)",
              opacity: lvl === 0 ? 1 : Math.max(0.2, lvl),
            }}
          />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

function HeatRow({ day, row, max }: { day: string; row: number[]; max: number }) {
  return (
    <>
      <div style={{ fontSize: 12, color: "var(--text-tertiary)", fontWeight: 500 }}>{day}</div>
      {Array.from({ length: 24 }, (_, h) => {
        const v = row[h] ?? 0;
        return (
          <div
            key={h}
            title={`${day} ${String(h).padStart(2, "0")}:00 — ${v}`}
            style={{
              height: 18,
              borderRadius: 4,
              background: v > 0 ? "var(--accent)" : "var(--surface-2)",
              opacity: v > 0 ? Math.max(0.22, v / max) : 1,
            }}
          />
        );
      })}
    </>
  );
}

import { fmtDate } from "@/lib/format";
import type { ModuleUsage } from "@/lib/types";

/** Which modules they open, last 30 days, with the change on the month before. */
export function UsagePanel({ modules }: { modules: ModuleUsage[] }) {
  const max = Math.max(1, ...modules.map((m) => m.hits));
  const used = modules.filter((m) => m.hits > 0 || m.prevHits > 0).sort((a, b) => b.hits - a.hits);
  const unused = modules.filter((m) => m.hits === 0 && m.prevHits === 0);

  if (used.length === 0) {
    return (
      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
        No module activity recorded in the last 30 days.
      </p>
    );
  }

  return (
    <ul className="usage">
      {used.map((m) => {
        const delta = m.prevHits === 0 ? null : Math.round(((m.hits - m.prevHits) / m.prevHits) * 100);
        const deltaColor =
          delta === null
            ? "var(--accent-ink)"
            : delta < 0
              ? "var(--red)"
              : delta > 0
                ? "var(--green)"
                : "var(--text-tertiary)";
        return (
          <li key={m.key} title={m.lastAt ? `Last opened ${fmtDate(m.lastAt)}` : undefined}>
            <span className="usage-label" style={{ color: "var(--text-primary)" }}>
              {m.label}
            </span>
            <span className="usage-bar">
              <i style={{ width: `${(m.hits / max) * 100}%` }} />
            </span>
            <span className="usage-n">{m.hits.toLocaleString("en-IE")}</span>
            <span className="usage-delta" style={{ color: deltaColor }}>
              {delta === null ? "New" : delta === 0 ? "0%" : `${delta > 0 ? "+" : ""}${delta}%`}
            </span>
          </li>
        );
      })}
      {unused.length > 0 && (
        <li className="usage-unused" style={{ paddingTop: 6, borderTop: "1px solid var(--grid)" }}>
          Not opened in 30 days: {unused.map((m) => m.label).join(", ")}
        </li>
      )}
    </ul>
  );
}

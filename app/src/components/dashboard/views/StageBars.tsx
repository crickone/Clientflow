import type { LucideIcon } from "lucide-react";

import { computeBarWidths } from "@/lib/charts/chartModel";
import { WidgetEmpty } from "./WidgetEmpty";

export function StageBars({
  stages,
  empty,
  emptyIcon,
  emptyAction,
}: {
  stages: { id: number; name: string; count: number }[];
  empty: string;
  emptyIcon?: LucideIcon;
  emptyAction?: { href: string; label: string };
}) {
  if (stages.every((s) => s.count === 0)) {
    return <WidgetEmpty text={empty} icon={emptyIcon} action={emptyAction} />;
  }

  const active = stages.filter((s) => s.count > 0);
  const zeroStages = stages.filter((s) => s.count === 0);
  const total = active.reduce((sum, s) => sum + s.count, 0);
  const { widths, scaledPerceptually } = computeBarWidths(active.map((s) => s.count), { minVisiblePct: 5 });

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
        {active.map((s, i) => {
          const share = total > 0 ? Math.round((s.count / total) * 100) : 0;
          return (
            <div
              key={s.id}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(108px, 36%) 1fr minmax(48px, auto)",
                gap: 12,
                alignItems: "center",
              }}
            >
              <div
                title={s.name}
                style={{
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {s.name}
              </div>
              <div
                style={{
                  height: 7,
                  background: "var(--surface-2)",
                  borderRadius: 999,
                  overflow: "hidden",
                }}
              >
                <div
                  className="bar-grow"
                  style={{
                    width: `${widths[i]}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: "linear-gradient(90deg, var(--accent) 0%, var(--accent-hover) 100%)",
                  }}
                />
              </div>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "baseline",
                  justifyContent: "flex-end",
                  gap: 6,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <strong style={{ fontSize: 12.5, color: "var(--text-primary)", fontWeight: 600 }}>
                  {s.count.toLocaleString("en-IE")}
                </strong>
                <span style={{ fontSize: 11, color: "var(--text-tertiary)", minWidth: 28, textAlign: "right" }}>
                  {share < 1 ? "<1%" : `${share}%`}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {(zeroStages.length > 0 || scaledPerceptually) && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingTop: 8,
            borderTop: "1px solid var(--hairline)",
            fontSize: 11.5,
            color: "var(--text-tertiary)",
          }}
        >
          {zeroStages.length > 0 && (
            <span>
              Empty ({zeroStages.length}): {zeroStages.map((s) => s.name).join(", ")}
            </span>
          )}
          {scaledPerceptually && (
            <span style={{ fontFamily: "var(--font-mono), monospace", fontSize: 10.5, marginLeft: "auto" }}>
              SQRT SCALE
            </span>
          )}
        </div>
      )}
    </div>
  );
}

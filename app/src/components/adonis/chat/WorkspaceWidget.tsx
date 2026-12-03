"use client";

import { useState } from "react";
import { ArrowRight, Check, Download } from "lucide-react";

import { tableToCsv } from "./tableModel";
import {
  formatChartValue,
  type AdonisWidgetSpec,
  type ChartWidgetSpec,
  type ChecklistWidgetSpec,
  type DiffWidgetSpec,
  type MetricsWidgetSpec,
} from "./widgetModel";

function MetricsView({ spec }: { spec: MetricsWidgetSpec }) {
  return (
    <div className="ax-wid">
      {spec.title && <div className="ax-wid-head"><span className="ax-wid-title">{spec.title}</span></div>}
      <div className="ax-wid-metrics">
        {spec.items.map((item, i) => (
          <div key={i} className="ax-wid-metric">
            <div className="ax-wid-m-label">{item.label}</div>
            <div className="ax-wid-m-val tabular">{item.value}</div>
            {(item.delta || item.note) && (
              <div className="ax-wid-m-sub">
                {item.delta && (
                  <span className="ax-wid-delta tabular" data-tone={item.tone ?? "neutral"}>
                    {item.delta}
                  </span>
                )}
                {item.note && <span>{item.note}</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChartView({ spec }: { spec: ChartWidgetSpec }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(...spec.points.map((p) => p.value), 0);
  const minVal = Math.min(...spec.points.map((p) => p.value), 0);
  const span = maxVal - minVal || 1;

  function downloadCsv() {
    const csv = tableToCsv(
      ["Label", "Value", "Note"],
      spec.points.map((p) => [p.label, formatChartValue(p.value, spec.unitPrefix, spec.unitSuffix), p.note ?? ""]),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "chart"}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const active = hoverIdx !== null ? spec.points[hoverIdx] : null;

  return (
    <div className="ax-wid">
      <div className="ax-wid-head">
        <div>
          <div className="ax-wid-title">{spec.title}</div>
          {spec.subtitle && <div className="ax-wid-sub">{spec.subtitle}</div>}
        </div>
        <div className="ax-wid-head-end">
          {active && (
            <span className="ax-wid-tip tabular">
              {active.label}: <strong>{formatChartValue(active.value, spec.unitPrefix, spec.unitSuffix)}</strong>
              {active.note ? ` · ${active.note}` : ""}
            </span>
          )}
          <button type="button" className="ax-itbl-btn" onClick={downloadCsv}>
            <Download size={12} aria-hidden />
            CSV
          </button>
        </div>
      </div>

      {spec.chartType === "bar" ? (
        <div className="ax-wid-bars" role="img" aria-label={spec.title}>
          {spec.points.map((pt, i) => {
            const pct = maxVal > 0 ? Math.max(2, Math.round((Math.max(0, pt.value) / maxVal) * 100)) : 0;
            return (
              <div
                key={i}
                className="ax-wid-bar-row"
                data-active={hoverIdx === i ? "true" : "false"}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                <span className="ax-wid-bar-label" title={pt.label}>
                  {pt.label}
                </span>
                <div className="ax-wid-bar-track">
                  <div className="ax-wid-bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="ax-wid-bar-val tabular">
                  {formatChartValue(pt.value, spec.unitPrefix, spec.unitSuffix)}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="ax-wid-line-wrap">
          {(() => {
            const W = 560;
            const H = 170;
            const padX = 24;
            const padTop = 18;
            const padBot = 28;
            const innerW = W - padX * 2;
            const innerH = H - padTop - padBot;
            const stepX = spec.points.length > 1 ? innerW / (spec.points.length - 1) : 0;
            const coords = spec.points.map((pt, i) => ({
              x: padX + i * stepX,
              y: padTop + innerH - ((pt.value - minVal) / span) * innerH,
              pt,
            }));
            const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
            const areaPath = `${linePath} L${coords[coords.length - 1]!.x.toFixed(1)},${(padTop + innerH).toFixed(1)} L${coords[0]!.x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`;
            const labelStride = Math.max(1, Math.ceil(spec.points.length / 6));

            return (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="ax-wid-svg"
                role="img"
                aria-label={spec.title}
                onMouseLeave={() => setHoverIdx(null)}
              >
                <line x1={padX} y1={padTop} x2={W - padX} y2={padTop} className="ax-wid-grid" />
                <line x1={padX} y1={padTop + innerH / 2} x2={W - padX} y2={padTop + innerH / 2} className="ax-wid-grid" />
                <line x1={padX} y1={padTop + innerH} x2={W - padX} y2={padTop + innerH} className="ax-wid-grid" />
                <path d={areaPath} className="ax-wid-area" />
                <path d={linePath} className="ax-wid-path" />
                {coords.map((c, i) => (
                  <g key={i} onMouseEnter={() => setHoverIdx(i)} style={{ cursor: "pointer" }}>
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={hoverIdx === i ? 5 : 3.2}
                      className={hoverIdx === i ? "ax-wid-dot ax-wid-dot--active" : "ax-wid-dot"}
                    />
                    <circle cx={c.x} cy={c.y} r={14} fill="transparent" />
                    {(i % labelStride === 0 || i === coords.length - 1) && (
                      <text x={c.x} y={H - 8} textAnchor="middle" className="ax-wid-axis">
                        {c.pt.label.slice(0, 12)}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            );
          })()}
        </div>
      )}
    </div>
  );
}

function DiffView({ spec }: { spec: DiffWidgetSpec }) {
  return (
    <div className="ax-wid">
      <div className="ax-wid-head">
        <div>
          <div className="ax-wid-title">{spec.title}</div>
          {spec.subtitle && <div className="ax-wid-sub">{spec.subtitle}</div>}
        </div>
        <span className="ax-wid-diff-cols">
          {spec.beforeLabel} <ArrowRight size={11} aria-hidden /> {spec.afterLabel}
        </span>
      </div>
      <div className="ax-wid-diff-list">
        {spec.rows.map((row, i) => (
          <div key={i} className="ax-wid-diff-row">
            <div className="ax-wid-diff-k">{row.label}</div>
            <div className="ax-wid-diff-vals tabular">
              <span className="ax-wid-before">{row.before}</span>
              <ArrowRight size={12} aria-hidden className="ax-wid-arrow" />
              <span className="ax-wid-after">{row.after}</span>
              {row.delta && <span className="ax-wid-delta">{row.delta}</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChecklistView({ spec }: { spec: ChecklistWidgetSpec }) {
  const [checked, setChecked] = useState<boolean[]>(() => spec.items.map((it) => it.done));
  const doneCount = checked.filter(Boolean).length;

  function toggle(i: number) {
    setChecked((prev) => prev.map((v, idx) => (idx === i ? !v : v)));
  }

  return (
    <div className="ax-wid">
      <div className="ax-wid-head">
        <span className="ax-wid-title">{spec.title}</span>
        <span className="ax-itbl-count tabular">
          {doneCount} of {spec.items.length} done
        </span>
      </div>
      <div className="ax-wid-check-list">
        {spec.items.map((item, i) => {
          const isDone = checked[i] ?? false;
          return (
            <button
              key={i}
              type="button"
              role="checkbox"
              aria-checked={isDone}
              className="ax-wid-check-row"
              data-done={isDone ? "true" : "false"}
              onClick={() => toggle(i)}
            >
              <span className="ax-wid-box" aria-hidden>
                {isDone && <Check size={11} strokeWidth={2.5} />}
              </span>
              <span className="ax-wid-check-body">
                <span className="ax-wid-check-label">{item.label}</span>
                {item.detail && <span className="ax-wid-check-detail">{item.detail}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function WorkspaceWidget({ spec }: { spec: AdonisWidgetSpec }) {
  switch (spec.kind) {
    case "metrics":
      return <MetricsView spec={spec} />;
    case "chart":
      return <ChartView spec={spec} />;
    case "diff":
      return <DiffView spec={spec} />;
    case "checklist":
      return <ChecklistView spec={spec} />;
  }
}

export function WorkspaceWidgetPending() {
  return (
    <div className="ax-wid ax-wid--pending" role="status" aria-live="polite">
      <span className="ax-wid-sub">Preparing interactive view...</span>
    </div>
  );
}

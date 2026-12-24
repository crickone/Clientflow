"use client";

import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { RankHistorySample } from "@/lib/tracker/analytics";

interface RankBadgeProps {
  rank: number | null;
  checked?: boolean;
  emptyLabel?: string;
  size?: "sm" | "md";
}

export function RankBadge({
  rank,
  checked = true,
  emptyLabel = "NOT RANKED",
  size = "md",
}: RankBadgeProps) {
  const pad = size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";

  if (rank === null) {
    return (
      <span
        className={`inline-flex items-center justify-center font-mono uppercase tracking-[0.05em] tabular-nums border ${pad} ${
          checked
            ? "bg-[var(--surface-2)] text-[var(--text-tertiary)] border-[var(--hairline)]"
            : "bg-transparent text-[var(--text-tertiary)] border-transparent"
        }`}
      >
        {checked ? emptyLabel : "--"}
      </span>
    );
  }

  let tone =
    "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline)]";
  if (rank <= 3) {
    tone =
      "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)] font-bold";
  } else if (rank <= 10) {
    tone =
      "bg-[var(--info-soft)] text-[var(--info)] border-[var(--info)] font-semibold";
  } else if (rank <= 20) {
    tone =
      "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)] font-semibold";
  }

  return (
    <span
      className={`inline-flex items-center justify-center font-mono tabular-nums border min-w-[2.6rem] ${pad} ${tone}`}
    >
      #{rank}
    </span>
  );
}

interface DeltaBadgeProps {
  delta: number | null;
  current?: number | null;
  previous?: number | null;
  hasPreviousCheck?: boolean;
}

export function DeltaBadge({
  delta,
  current,
  previous,
  hasPreviousCheck = false,
}: DeltaBadgeProps) {
  if (delta !== null) {
    if (delta === 0) {
      return (
        <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
          <Minus className="w-3 h-3" />0
        </span>
      );
    }

    if (delta > 0) {
      return (
        <span className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-[var(--success)] tabular-nums">
          <ArrowUp className="w-3 h-3" />+{delta}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-[var(--danger)] tabular-nums">
        <ArrowDown className="w-3 h-3" />
        {delta}
      </span>
    );
  }

  if (hasPreviousCheck) {
    if (previous === null && current !== null && current !== undefined) {
      return (
        <span className="font-mono text-[10px] uppercase tracking-[0.06em] font-semibold text-[var(--success)]">
          NEW
        </span>
      );
    }
    if (previous !== null && previous !== undefined && current === null) {
      return (
        <span className="font-mono text-[10px] uppercase tracking-[0.05em] font-semibold text-[var(--danger)] tabular-nums">
          OUT (WAS #{previous})
        </span>
      );
    }
  }

  return (
    <span className="font-mono text-[10px] text-[var(--text-tertiary)] tabular-nums uppercase">
      --
    </span>
  );
}

interface RankSparklineProps {
  organic: RankHistorySample[];
  maps: RankHistorySample[];
  width?: number;
  height?: number;
}

export function RankSparkline({
  organic,
  maps,
  width = 88,
  height = 28,
}: RankSparklineProps) {
  const padX = 4;
  const padY = 4;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const allNumeric = [...organic, ...maps]
    .map((p) => p.rank)
    .filter((v): v is number => v !== null);

  if (allNumeric.length === 0) {
    return (
      <div
        className="inline-flex items-center justify-center font-mono text-[10px] uppercase text-[var(--text-tertiary)] border border-dashed border-[var(--hairline)]"
        style={{ width, height }}
      >
        UNRANKED
      </div>
    );
  }

  const maxRank = Math.max(10, ...allNumeric);
  const minRank = 1;

  const toY = (rank: number) => {
    const ratio = (rank - minRank) / Math.max(1, maxRank - minRank);
    return padY + ratio * plotH;
  };

  const buildPath = (series: RankHistorySample[]) => {
    const count = series.length;
    if (count === 0) return { segments: [] as string[], points: [] as Array<{ x: number; y: number }> };
    const points: Array<{ x: number; y: number }> = [];
    const segments: string[] = [];
    let currentSeg: string[] = [];

    series.forEach((sample, idx) => {
      const x =
        count === 1 ? width / 2 : padX + (idx / (count - 1)) * plotW;
      if (sample.rank === null) {
        if (currentSeg.length > 0) {
          segments.push(currentSeg.join(" "));
          currentSeg = [];
        }
        return;
      }
      const y = toY(sample.rank);
      points.push({ x, y });
      currentSeg.push(`${currentSeg.length === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    });

    if (currentSeg.length > 0) {
      segments.push(currentSeg.join(" "));
    }

    return { segments, points };
  };

  const org = buildPath(organic);
  const mp = buildPath(maps);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block border border-[var(--hairline)] bg-[var(--surface-2)]"
      aria-label="Rank trend sparkline"
    >
      <line
        x1={padX}
        y1={height / 2}
        x2={width - padX}
        y2={height / 2}
        stroke="var(--hairline)"
        strokeDasharray="2 2"
        strokeWidth="1"
      />
      {org.segments.map((d, i) => (
        <path
          key={`org-${i}`}
          d={d}
          fill="none"
          stroke="var(--text-primary)"
          strokeWidth="1.75"
        />
      ))}
      {org.points.map((pt, i) => (
        <rect
          key={`org-p-${i}`}
          x={pt.x - 1.5}
          y={pt.y - 1.5}
          width="3"
          height="3"
          fill="var(--text-primary)"
        />
      ))}
      {mp.segments.map((d, i) => (
        <path
          key={`maps-${i}`}
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.75"
        />
      ))}
      {mp.points.map((pt, i) => (
        <rect
          key={`maps-p-${i}`}
          x={pt.x - 1.75}
          y={pt.y - 1.75}
          width="3.5"
          height="3.5"
          fill="var(--accent)"
        />
      ))}
    </svg>
  );
}

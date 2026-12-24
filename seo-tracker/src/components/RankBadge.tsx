"use client";

import { ArrowDown, ArrowUp, Minus } from "lucide-react";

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

export function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta === null) {
    return (
      <span className="font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
        --
      </span>
    );
  }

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

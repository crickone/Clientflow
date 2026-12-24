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
  emptyLabel = "Not ranked",
  size = "md",
}: RankBadgeProps) {
  const pad = size === "sm" ? "px-1.5 py-0.5 text-xs" : "px-2 py-0.5 text-[13px]";

  if (rank === null) {
    return (
      <span
        className={`inline-flex items-center rounded-md font-medium tabular-nums border ${pad} ${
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
    "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline-strong)]";
  if (rank <= 3) {
    tone =
      "bg-[var(--success-soft)] text-[var(--success)] border-[rgba(63,185,80,0.3)]";
  } else if (rank <= 10) {
    tone =
      "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.3)]";
  } else if (rank <= 20) {
    tone =
      "bg-[var(--warning-soft)] text-[var(--warning)] border-[rgba(229,180,73,0.3)]";
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-md font-semibold tabular-nums border min-w-[2.25rem] ${pad} ${tone}`}
    >
      #{rank}
    </span>
  );
}

export function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta === null) {
    return (
      <span className="text-[11px] text-[var(--text-tertiary)] tabular-nums">
        --
      </span>
    );
  }

  if (delta === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--text-tertiary)] tabular-nums">
        <Minus className="w-3 h-3" />0
      </span>
    );
  }

  if (delta > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--success)] tabular-nums">
        <ArrowUp className="w-3 h-3" />+{delta}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--danger)] tabular-nums">
      <ArrowDown className="w-3 h-3" />
      {delta}
    </span>
  );
}

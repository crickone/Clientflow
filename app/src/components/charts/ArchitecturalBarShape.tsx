"use client";

export interface ArchitecturalBarProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color: string;
  /** Softens non-highlighted sibling context bars (e.g. prior days next to Today). */
  muted?: boolean;
  /** Draw a subtle 2px baseline notch when height is 0 so zero-value periods read intentionally. */
  showZeroTick?: boolean;
  /** Optional hover emphasis. */
  capThickness?: number;
}

/**
 * Architectural Cap vertical bar shape for Recharts:
 * hairline-bordered translucent glass column crowned with a razor-sharp solid
 * top edge. Eliminates muddy dark-mode gradient fades while reading crisply on
 * both Obsidian OLED and Daylight Cream surfaces.
 */
export function ArchitecturalVerticalBar({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  color,
  muted = false,
  showZeroTick = false,
  capThickness,
}: ArchitecturalBarProps) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || width <= 0) {
    return null;
  }

  const h = Number.isFinite(height) ? height : 0;

  // Zero-value slot: subtle baseline tick so empty days look intentional, not missing.
  if (h <= 0.5) {
    if (!showZeroTick) return null;
    return (
      <rect
        x={x}
        y={y - 2}
        width={width}
        height={2}
        rx={1}
        fill="var(--hairline-strong)"
      />
    );
  }

  const barColor = muted ? "var(--text-tertiary)" : color;
  const capColor = muted ? "var(--text-secondary)" : color;
  const fillOpacity = muted ? 0.13 : 0.22;
  const strokeOpacity = muted ? 0.26 : 0.55;
  const capH = Math.min(h, capThickness ?? (muted ? 2 : 2.5));

  return (
    <g>
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={Math.max(0, width - 1)}
        height={Math.max(0, h - 0.5)}
        rx={2}
        fill={barColor}
        fillOpacity={fillOpacity}
        stroke={barColor}
        strokeOpacity={strokeOpacity}
        strokeWidth={1}
      />
      <rect
        x={x}
        y={y}
        width={width}
        height={capH}
        rx={1}
        fill={capColor}
      />
    </g>
  );
}

/**
 * Architectural Cap horizontal bar shape for Recharts (`layout="vertical"`):
 * translucent tinted bar body with hairline frame and a crisp solid right-end cap.
 */
export function ArchitecturalHorizontalBar({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  color,
  muted = false,
  capThickness = 2.5,
}: ArchitecturalBarProps) {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return null;
  }

  if (width <= 0.5) return null;

  const barColor = muted ? "var(--text-tertiary)" : color;
  const capColor = muted ? "var(--text-secondary)" : color;
  const fillOpacity = muted ? 0.14 : 0.22;
  const strokeOpacity = muted ? 0.28 : 0.5;
  const capW = Math.min(width, capThickness);

  return (
    <g>
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={Math.max(0, width - 1)}
        height={Math.max(0, height - 1)}
        rx={2}
        fill={barColor}
        fillOpacity={fillOpacity}
        stroke={barColor}
        strokeOpacity={strokeOpacity}
        strokeWidth={1}
      />
      <rect
        x={x + width - capW}
        y={y}
        width={capW}
        height={height}
        rx={1}
        fill={capColor}
      />
    </g>
  );
}

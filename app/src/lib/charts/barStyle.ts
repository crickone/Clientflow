import type { CSSProperties } from "react";

/** Shared track style for CSS-rendered horizontal Architectural Cap bar rows. */
export const ARCHITECTURAL_BAR_TRACK: CSSProperties = {
  height: 10,
  background: "var(--surface-2)",
  borderRadius: 3,
  overflow: "hidden",
};

/**
 * Shared fill style for horizontal Architectural Cap bar rows
 * (StageBars, BarListView, FunnelView): hairline-framed translucent body
 * crowned with a crisp 2.5px leading accent cap.
 */
export function architecturalHorizontalFillStyle({
  widthPct,
  emphasized = true,
  opacity,
}: {
  widthPct: number;
  emphasized?: boolean;
  opacity?: number;
}): CSSProperties {
  const capColor = emphasized
    ? "var(--accent)"
    : "color-mix(in srgb, var(--accent) 62%, var(--text-secondary))";
  const fillBg = emphasized
    ? "color-mix(in srgb, var(--accent) 22%, transparent)"
    : "color-mix(in srgb, var(--accent) 13%, transparent)";
  const borderCol = emphasized
    ? "color-mix(in srgb, var(--accent) 44%, transparent)"
    : "color-mix(in srgb, var(--accent) 26%, transparent)";
  return {
    width: `${widthPct}%`,
    height: "100%",
    borderRadius: "2px 0 0 2px",
    background: fillBg,
    borderTop: `1px solid ${borderCol}`,
    borderBottom: `1px solid ${borderCol}`,
    borderLeft: `1px solid ${borderCol}`,
    borderRight: `2.5px solid ${capColor}`,
    boxSizing: "border-box",
    ...(opacity !== undefined ? { opacity } : {}),
  };
}

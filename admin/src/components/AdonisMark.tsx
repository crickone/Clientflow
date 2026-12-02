import type { CSSProperties } from "react";

import { ADONIS_MARK_PATH, ADONIS_MARK_VIEWBOX } from "./adonisLogoPath";

export interface AdonisMarkProps {
  size?: number;
  pulse?: boolean;
  className?: string;
  style?: CSSProperties;
  label?: string;
}

/**
 * Canonical ADONIS wide-arch A mark for the platform console. Mirrors the
 * main app component and renders in `currentColor`.
 */
export function AdonisMark({
  size = 18,
  pulse = false,
  className,
  style,
  label,
}: AdonisMarkProps) {
  return (
    <span
      className={className}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        flexShrink: 0,
        ...style,
      }}
    >
      <svg
        viewBox={ADONIS_MARK_VIEWBOX}
        width={size}
        height={size}
        aria-hidden
        style={{ display: "block", width: "100%", height: "100%" }}
      >
        <path d={ADONIS_MARK_PATH} fill="currentColor" />
      </svg>
      {pulse ? <span className="adonis-mark-pulse" aria-hidden /> : null}
    </span>
  );
}

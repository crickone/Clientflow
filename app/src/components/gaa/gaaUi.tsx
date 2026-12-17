import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** Styled <select> matching Adonis `<Input>` (.field) pixel-for-pixel. */
export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { compact?: boolean }
>(({ className, style, compact, ...rest }, ref) => (
  <select
    ref={ref}
    className={cn("field", className)}
    style={{
      width: "100%",
      background: "var(--field-bg)",
      border: "1px solid var(--field-border)",
      borderRadius: compact ? "var(--radius)" : "var(--radius-field)",
      padding: compact ? "7px 34px 7px 11px" : "11px 36px 11px 14px",
      color: "var(--text-primary)",
      fontSize: compact ? 13 : 14,
      outline: "none",
      fontFamily: "inherit",
      transition: "border-color 0.15s var(--ease), box-shadow 0.15s var(--ease)",
      ...style,
    }}
    {...rest}
  />
));
Select.displayName = "Select";

/** Styled <Link> wearing the exact Adonis `.btn` classes (never unstyled anchors). */
export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  external,
  className,
  style,
  children,
}: {
  href: string;
  variant?: "primary" | "secondary" | "ghost" | "destructive" | "outline";
  size?: "sm" | "md" | "lg";
  external?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const cls = cn("btn", `btn--${variant}`, `btn--${size}`, className);
  const baseStyle: React.CSSProperties = { textDecoration: "none", ...style };
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls} style={baseStyle}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={cls} style={baseStyle}>
      {children}
    </Link>
  );
}

/** Calm sentence-case status pill using Adonis semantic tokens (no noisy uppercase mono). */
export function StatusPill({
  tone = "neutral",
  dot = false,
  children,
}: {
  tone?: "neutral" | "accent" | "success" | "warning" | "danger" | "info";
  dot?: boolean;
  children: React.ReactNode;
}) {
  const map: Record<string, { bg: string; fg: string; ring: string }> = {
    neutral: { bg: "var(--surface-2)", fg: "var(--text-secondary)", ring: "var(--hairline)" },
    accent: { bg: "var(--accent-soft)", fg: "var(--accent-ink)", ring: "var(--accent-ring)" },
    info: { bg: "var(--info-soft)", fg: "var(--info)", ring: "rgba(96, 165, 250, 0.28)" },
    success: { bg: "var(--success-soft)", fg: "var(--success)", ring: "rgba(63, 185, 80, 0.28)" },
    warning: { bg: "var(--warning-soft)", fg: "var(--warning)", ring: "rgba(229, 180, 73, 0.28)" },
    danger: { bg: "var(--danger-soft)", fg: "var(--danger)", ring: "rgba(248, 81, 73, 0.28)" },
  };
  const t = map[tone] ?? map.neutral;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 500,
        lineHeight: 1.35,
        background: t.bg,
        color: t.fg,
        border: `1px solid ${t.ring}`,
        whiteSpace: "nowrap",
      }}
    >
      {dot && (
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: "currentColor",
            flexShrink: 0,
          }}
        />
      )}
      {children}
    </span>
  );
}

/** Squad crest / jersey badge with primary fill + trim ring. */
export function JerseyCrest({
  label,
  primaryColour,
  secondaryColour,
  size = 40,
}: {
  label: string | number;
  primaryColour?: string | null;
  secondaryColour?: string | null;
  size?: number;
}) {
  const bg = primaryColour?.trim() || "#1d4ed8";
  const ring = secondaryColour?.trim() || "#facc15";
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        background: `linear-gradient(155deg, ${bg} 0%, color-mix(in srgb, ${bg} 72%, #000) 100%)`,
        border: `2px solid ${ring}`,
        color: "#FFFFFF",
        fontWeight: 700,
        fontSize: Math.max(12, Math.round(size * 0.36)),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        fontVariantNumeric: "tabular-nums",
        boxShadow: "0 2px 10px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.22)",
      }}
    >
      {label}
    </span>
  );
}

/** Shared table header + row styles aligned with WorkoutProgramsView & ClientsTable. */
export const gaaSurfaceStyle: React.CSSProperties = {
  background: "var(--surface-1)",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-1)",
  overflow: "hidden",
};

export const gaaSectionHeadStyle: React.CSSProperties = {
  padding: "16px 20px",
  borderBottom: "1px solid var(--hairline)",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
};

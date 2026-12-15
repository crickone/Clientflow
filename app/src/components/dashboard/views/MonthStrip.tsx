"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import Link from "next/link";

export interface MonthFigureBreakdownRow {
  label: string;
  meta?: string;
  value: string;
}

export interface MonthFigureBreakdown {
  title?: string;
  rows: MonthFigureBreakdownRow[];
  empty?: string;
  footer?: string;
}

export interface MonthFigure {
  label: string;
  value: string;
  sub: string;
  href: string;
  breakdown?: MonthFigureBreakdown;
}

/**
 * A row of figures on the Dashboard, under a small label: This month on a
 * gym, Today (the money figures) on a clinic. Borderless, each a small
 * label, the figure and a sub-line. Each figure opens its page, and optional
 * `breakdown` items show on hover so staff can see exactly what makes up the total.
 */
export function MonthStrip({ figures, label = "This month" }: { figures: MonthFigure[]; label?: string }) {
  return (
    <section className="month" aria-label={label}>
      <div className="bare-label">{label}</div>
      <div className="month-row">
        {figures.map((f) => {
          const link = (
            <Link key={f.label} href={f.href} className="month-fig">
              <span
                className="month-label"
                style={
                  f.breakdown
                    ? {
                        textDecoration: "underline dotted",
                        textDecorationColor: "var(--hairline-strong, rgba(255,255,255,0.22))",
                        textUnderlineOffset: "3px",
                      }
                    : undefined
                }
              >
                {f.label}
              </span>
              <span className="month-value">{f.value}</span>
              <span className="month-sub">{f.sub}</span>
            </Link>
          );

          if (!f.breakdown) return link;

          return (
            <TooltipPrimitive.Root key={f.label} delayDuration={180}>
              <TooltipPrimitive.Trigger asChild>{link}</TooltipPrimitive.Trigger>
              <TooltipPrimitive.Portal>
                <TooltipPrimitive.Content
                  side="top"
                  align="start"
                  sideOffset={8}
                  style={{
                    background: "var(--surface-3)",
                    border: "1px solid var(--hairline)",
                    color: "var(--text-primary)",
                    fontSize: 12,
                    padding: "11px 13px",
                    borderRadius: "var(--radius-md, 10px)",
                    boxShadow: "var(--shadow-3)",
                    zIndex: 95,
                    minWidth: 250,
                    maxWidth: 340,
                    display: "grid",
                    gap: 8,
                    transformOrigin: "var(--radix-tooltip-content-transform-origin)",
                    animation: "pop-in 0.12s var(--ease)",
                  }}
                >
                  {f.breakdown.title && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        textTransform: "uppercase",
                        letterSpacing: "0.04em",
                        color: "var(--text-tertiary)",
                      }}
                    >
                      {f.breakdown.title}
                    </div>
                  )}

                  {f.breakdown.rows.length > 0 ? (
                    <div style={{ display: "grid", gap: 6 }}>
                      {f.breakdown.rows.map((row, idx) => (
                        <div
                          key={`${row.label}-${idx}`}
                          style={{
                            display: "flex",
                            alignItems: "baseline",
                            justifyContent: "space-between",
                            gap: 12,
                          }}
                        >
                          <div style={{ minWidth: 0, display: "grid", gap: 1 }}>
                            <span
                              style={{
                                color: "var(--text-primary)",
                                fontWeight: 500,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {row.label}
                            </span>
                            {row.meta && (
                              <span
                                style={{
                                  fontSize: 11,
                                  color: "var(--text-tertiary)",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {row.meta}
                              </span>
                            )}
                          </div>
                          <span
                            style={{
                              fontVariantNumeric: "tabular-nums",
                              fontWeight: 600,
                              color: "var(--text-primary)",
                              flexShrink: 0,
                            }}
                          >
                            {row.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ color: "var(--text-tertiary)", lineHeight: 1.4 }}>
                      {f.breakdown.empty ?? "Nothing recorded yet."}
                    </div>
                  )}

                  {f.breakdown.footer && (
                    <div
                      style={{
                        borderTop: "1px solid var(--hairline)",
                        paddingTop: 7,
                        fontSize: 11,
                        color: "var(--text-tertiary)",
                        lineHeight: 1.4,
                      }}
                    >
                      {f.breakdown.footer}
                    </div>
                  )}
                  <TooltipPrimitive.Arrow style={{ fill: "var(--surface-3)" }} />
                </TooltipPrimitive.Content>
              </TooltipPrimitive.Portal>
            </TooltipPrimitive.Root>
          );
        })}
      </div>
    </section>
  );
}

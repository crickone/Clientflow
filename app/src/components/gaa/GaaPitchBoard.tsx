"use client";

import { useMemo } from "react";
import { Shield, X } from "lucide-react";

import {
  firstSubSlotNumber,
  formationLines,
  normaliseGaaFormat,
  type GaaAvailabilityStatus,
  type GaaFormat,
  type GaaRoleBadge,
  type GaaRsvpStatus,
} from "@/lib/gaa/model";

export interface PitchBoardSlot {
  slotNumber: number;
  clientId: number | null;
  playerName: string | null;
  customLabel?: string | null;
  roleBadge?: GaaRoleBadge | null;
  note?: string | null;
  availabilityStatus?: GaaAvailabilityStatus | null;
  rsvpStatus?: GaaRsvpStatus | null;
}

interface Props {
  format: GaaFormat | number;
  slots: PitchBoardSlot[];
  primaryColour?: string | null;
  secondaryColour?: string | null;
  squadName?: string;
  /** Interactive coach selection mode vs read-only player view. */
  editable?: boolean;
  selectedSlot?: number | null;
  onSelectSlot?: (slotNumber: number) => void;
  onClearSlot?: (slotNumber: number) => void;
  onAddSubSlot?: () => void;
  /** Highlight a specific player (e.g. the logged-in player in the Player App). */
  highlightClientId?: number | null;
  /** Compact padding for mobile Player App viewport. */
  compact?: boolean;
}

function rsvpDotColor(status: GaaRsvpStatus | null | undefined): string | null {
  if (status === "in") return "#22c55e";
  if (status === "doubtful") return "#f59e0b";
  if (status === "out") return "#ef4444";
  return null;
}

function shortPlayerName(name: string | null | undefined): { line1: string; line2: string } {
  const clean = (name ?? "").trim();
  if (!clean) return { line1: "", line2: "" };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { line1: parts[0], line2: "" };
  return {
    line1: parts[0],
    line2: parts.slice(1).join(" "),
  };
}

/**
 * Interactive & read-only GAA 1–15 (plus 13 / 11 / 9-a-side) pitch visualiser.
 * Renders the authentic 1-3-3-2-3-3 GAA pitch layout with squad jersey colours,
 * Captain/VC badges, live RSVP/injury flags, and substitutes bench.
 */
export function GaaPitchBoard({
  format,
  slots,
  primaryColour,
  secondaryColour,
  squadName,
  editable = false,
  selectedSlot = null,
  onSelectSlot,
  onClearSlot,
  onAddSubSlot,
  highlightClientId = null,
  compact = false,
}: Props) {
  const fmt = normaliseGaaFormat(format);
  const lines = useMemo(() => formationLines(fmt), [fmt]);
  const firstSub = firstSubSlotNumber(fmt);

  const slotMap = useMemo(() => {
    const m = new Map<number, PitchBoardSlot>();
    for (const s of slots) m.set(s.slotNumber, s);
    return m;
  }, [slots]);

  const jerseyBg = primaryColour?.trim() || "#1d4ed8";
  const jerseyAccent = secondaryColour?.trim() || "#facc15";

  // Substitutes: all filled slots >= firstSub, plus at least 6 sub slots in edit mode
  const maxFilledSub = slots
    .filter((s) => s.slotNumber >= firstSub)
    .reduce((max, s) => Math.max(max, s.slotNumber), firstSub - 1);
  const subSlotNumbers: number[] = [];
  if (editable) {
    const end = Math.max(firstSub + 5, maxFilledSub);
    for (let n = firstSub; n <= end; n++) subSlotNumbers.push(n);
  } else {
    for (let n = firstSub; n <= maxFilledSub; n++) {
      if (slotMap.has(n)) subSlotNumbers.push(n);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 12 : 16 }}>
      {/* Authentic GAA Pitch Surface */}
      <div
        style={{
          position: "relative",
          borderRadius: 16,
          overflow: "hidden",
          border: "1px solid rgba(255,255,255,0.14)",
          background:
            "repeating-linear-gradient(180deg, #134427 0px, #134427 56px, #103a21 56px, #103a21 112px)",
          padding: compact ? "16px 8px 18px" : "24px 16px 26px",
          boxShadow: "inset 0 0 40px rgba(0,0,0,0.35)",
        }}
      >
        {/* Subtle GAA pitch line markings */}
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: compact ? 8 : 12,
            border: "1.5px solid rgba(255,255,255,0.22)",
            borderRadius: 8,
            pointerEvents: "none",
          }}
        >
          {/* Top 13m/20m box */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: "32%",
              right: "32%",
              height: "8%",
              borderLeft: "1.5px solid rgba(255,255,255,0.22)",
              borderRight: "1.5px solid rgba(255,255,255,0.22)",
              borderBottom: "1.5px solid rgba(255,255,255,0.22)",
            }}
          />
          {/* Top 20m line */}
          <div style={{ position: "absolute", top: "17%", left: 0, right: 0, borderTop: "1px solid rgba(255,255,255,0.16)" }} />
          {/* Top 45m line */}
          <div style={{ position: "absolute", top: "34%", left: 0, right: 0, borderTop: "1px dashed rgba(255,255,255,0.14)" }} />
          {/* Halfway line */}
          <div style={{ position: "absolute", top: "50%", left: 0, right: 0, borderTop: "1.5px solid rgba(255,255,255,0.25)" }} />
          {/* Bottom 45m line */}
          <div style={{ position: "absolute", top: "66%", left: 0, right: 0, borderTop: "1px dashed rgba(255,255,255,0.14)" }} />
          {/* Bottom 20m line */}
          <div style={{ position: "absolute", top: "83%", left: 0, right: 0, borderTop: "1px solid rgba(255,255,255,0.16)" }} />
          {/* Bottom 13m/20m box */}
          <div
            style={{
              position: "absolute",
              bottom: 0,
              left: "32%",
              right: "32%",
              height: "8%",
              borderLeft: "1.5px solid rgba(255,255,255,0.22)",
              borderRight: "1.5px solid rgba(255,255,255,0.22)",
              borderTop: "1.5px solid rgba(255,255,255,0.22)",
            }}
          />
        </div>

        {/* Squad water-mark top right */}
        {squadName && (
          <div
            style={{
              position: "relative",
              zIndex: 1,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: compact ? "0 8px 10px" : "0 12px 14px",
              fontSize: 11,
              color: "rgba(255,255,255,0.72)",
              fontWeight: 600,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Shield size={12} />
              {squadName}
            </span>
            <span>{fmt}-a-side</span>
          </div>
        )}

        {/* Formation Rows (Goalkeeper -> Full-Forward) */}
        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            flexDirection: "column",
            gap: compact ? 12 : 18,
          }}
        >
          {lines.map((line) => (
            <div key={line.lineKey} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: `repeat(${line.slots.length}, minmax(0, 1fr))`,
                  gap: compact ? 6 : 12,
                  maxWidth: line.slots.length === 1 ? 150 : line.slots.length === 2 ? 320 : "100%",
                  width: "100%",
                  margin: "0 auto",
                }}
              >
                {line.slots.map((def) => {
                  const filled = slotMap.get(def.slot);
                  const isSelected = editable && selectedSlot === def.slot;
                  const isMe = highlightClientId != null && filled?.clientId === highlightClientId;
                  const name = filled?.playerName || filled?.customLabel || null;
                  const { line1, line2 } = shortPlayerName(name);
                  const rsvpDot = rsvpDotColor(filled?.rsvpStatus);
                  const injured =
                    filled?.availabilityStatus === "injured" || filled?.availabilityStatus === "unavailable";

                  return (
                    <div
                      key={def.slot}
                      role={editable ? "button" : undefined}
                      tabIndex={editable ? 0 : undefined}
                      onClick={() => editable && onSelectSlot?.(def.slot)}
                      onKeyDown={(e) => {
                        if (editable && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          onSelectSlot?.(def.slot);
                        }
                      }}
                      style={{
                        position: "relative",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 4,
                        padding: compact ? "8px 4px" : "10px 8px",
                        borderRadius: 12,
                        background: isSelected
                          ? "rgba(255,255,255,0.22)"
                          : isMe
                            ? "rgba(250,204,21,0.20)"
                            : name
                              ? "rgba(9, 25, 16, 0.62)"
                              : "rgba(9, 25, 16, 0.34)",
                        border: isSelected
                          ? `2px solid ${jerseyAccent}`
                          : isMe
                            ? "2px solid #facc15"
                            : name
                              ? "1px solid rgba(255,255,255,0.22)"
                              : "1px dashed rgba(255,255,255,0.28)",
                        cursor: editable ? "pointer" : "default",
                        transition: "border-color 120ms ease, background 120ms ease",
                        minHeight: compact ? 76 : 86,
                        justifyContent: "center",
                      }}
                    >
                      {/* Clear slot button */}
                      {editable && name && onClearSlot && (
                        <button
                          type="button"
                          title={`Clear #${def.slot}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClearSlot(def.slot);
                          }}
                          style={{
                            position: "absolute",
                            top: 4,
                            right: 4,
                            width: 18,
                            height: 18,
                            borderRadius: 999,
                            border: "none",
                            background: "rgba(0,0,0,0.45)",
                            color: "rgba(255,255,255,0.85)",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                            padding: 0,
                          }}
                        >
                          <X size={11} />
                        </button>
                      )}

                      {/* Jersey circle with number + role badge */}
                      <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                        <div
                          style={{
                            width: compact ? 30 : 34,
                            height: compact ? 30 : 34,
                            borderRadius: 999,
                            background: name ? jerseyBg : "rgba(255,255,255,0.12)",
                            border: `2px solid ${name ? jerseyAccent : "rgba(255,255,255,0.28)"}`,
                            color: "#fff",
                            fontWeight: 700,
                            fontSize: compact ? 12 : 14,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontVariantNumeric: "tabular-nums",
                            boxShadow: name ? "0 2px 6px rgba(0,0,0,0.35)" : "none",
                          }}
                        >
                          {def.slot}
                        </div>

                        {filled?.roleBadge && (
                          <span
                            style={{
                              position: "absolute",
                              top: -5,
                              right: -10,
                              fontSize: 9,
                              fontWeight: 800,
                              padding: "1px 4px",
                              borderRadius: 4,
                              background: "#facc15",
                              color: "#111827",
                              lineHeight: 1.2,
                            }}
                          >
                            {filled.roleBadge === "captain" ? "C" : "VC"}
                          </span>
                        )}

                        {rsvpDot && (
                          <span
                            title={`RSVP: ${filled?.rsvpStatus}`}
                            style={{
                              position: "absolute",
                              bottom: -1,
                              right: -2,
                              width: 9,
                              height: 9,
                              borderRadius: 999,
                              background: rsvpDot,
                              border: "1.5px solid #0d2f1c",
                            }}
                          />
                        )}
                      </div>

                      {/* Player name or empty position label */}
                      {name ? (
                        <div style={{ textAlign: "center", lineHeight: 1.2, maxWidth: "100%", overflow: "hidden" }}>
                          <div
                            style={{
                              fontSize: compact ? 11 : 12.5,
                              fontWeight: 600,
                              color: "#fff",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {line2 ? `${line1.charAt(0)}. ${line2}` : line1}
                          </div>
                          <div style={{ fontSize: 10, color: injured ? "#fca5a5" : "rgba(255,255,255,0.62)" }}>
                            {injured ? `${def.shortLabel} · Injured` : def.shortLabel}
                          </div>
                        </div>
                      ) : (
                        <div style={{ textAlign: "center", lineHeight: 1.2 }}>
                          <div style={{ fontSize: 11, fontWeight: 500, color: "rgba(255,255,255,0.62)" }}>
                            {def.shortLabel}
                          </div>
                          {editable && (
                            <div style={{ fontSize: 10, color: "rgba(255,255,255,0.42)" }}>Select</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Substitutes Bench */}
      {(subSlotNumbers.length > 0 || editable) && (
        <div
          style={{
            borderRadius: 14,
            border: "1px solid var(--border)",
            background: "var(--surface)",
            padding: compact ? 12 : 16,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>Substitutes</div>
            {editable && onAddSubSlot && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: 12, padding: "4px 10px" }}
                onClick={onAddSubSlot}
              >
                + Add sub slot
              </button>
            )}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: compact ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fill, minmax(150px, 1fr))",
              gap: 8,
            }}
          >
            {subSlotNumbers.map((n) => {
              const filled = slotMap.get(n);
              const name = filled?.playerName || filled?.customLabel || null;
              const isSelected = editable && selectedSlot === n;
              const isMe = highlightClientId != null && filled?.clientId === highlightClientId;
              const rsvpDot = rsvpDotColor(filled?.rsvpStatus);

              return (
                <div
                  key={n}
                  role={editable ? "button" : undefined}
                  tabIndex={editable ? 0 : undefined}
                  onClick={() => editable && onSelectSlot?.(n)}
                  onKeyDown={(e) => {
                    if (editable && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelectSlot?.(n);
                    }
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 10px",
                    borderRadius: 10,
                    background: isSelected
                      ? "color-mix(in srgb, var(--accent) 14%, var(--surface))"
                      : isMe
                        ? "rgba(250,204,21,0.14)"
                        : "var(--surface-2, var(--bg))",
                    border: isSelected
                      ? "1.5px solid var(--accent)"
                      : isMe
                        ? "1.5px solid #facc15"
                        : "1px solid var(--border)",
                    cursor: editable ? "pointer" : "default",
                  }}
                >
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      background: name ? jerseyBg : "var(--surface)",
                      border: `1.5px solid ${name ? jerseyAccent : "var(--border)"}`,
                      color: name ? "#fff" : "var(--muted)",
                      fontSize: 11,
                      fontWeight: 700,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {n}
                  </span>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12.5,
                      fontWeight: name ? 500 : 400,
                      color: name ? "var(--ink)" : "var(--muted)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {name ?? "Empty sub"}
                  </span>
                  {rsvpDot && (
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 999,
                        background: rsvpDot,
                        flexShrink: 0,
                      }}
                    />
                  )}
                  {editable && name && onClearSlot && (
                    <button
                      type="button"
                      title={`Clear #${n}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearSlot(n);
                      }}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--muted)",
                        cursor: "pointer",
                        padding: 2,
                        display: "inline-flex",
                      }}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

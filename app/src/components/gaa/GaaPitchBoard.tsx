"use client";

import { useMemo } from "react";
import { Plus, Shield, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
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
  editable?: boolean;
  selectedSlot?: number | null;
  onSelectSlot?: (slotNumber: number) => void;
  onClearSlot?: (slotNumber: number) => void;
  onAddSubSlot?: () => void;
  highlightClientId?: number | null;
  compact?: boolean;
}

function rsvpDotColor(status: GaaRsvpStatus | null | undefined): string | null {
  if (status === "in") return "#3FB950";
  if (status === "doubtful") return "#E5B449";
  if (status === "out") return "#F85149";
  return null;
}

function formatPitchName(name: string | null | undefined): string {
  const clean = (name ?? "").trim();
  if (!clean) return "";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0].charAt(0)}. ${parts.slice(1).join(" ")}`;
}

/**
 * Broadcast-grade GAA 1–15 (plus 13 / 11 / 9-a-side) tactical pitch visualiser.
 * Renders authentic GAA 1-3-3-2-3-3 lines over an emerald pitch with SVG 13m,
 * 20m, 45m, 65m, halfway lines & H-goalposts, sculpted squad jerseys, live
 * RSVP/injury badges, and an Obsidian substitutes bench.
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
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 14 : 18 }}>
      {/* Broadcast GAA Pitch Card */}
      <div
        style={{
          position: "relative",
          borderRadius: "var(--radius-lg)",
          overflow: "hidden",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          background:
            "radial-gradient(ellipse at 50% 0%, rgba(42, 138, 76, 0.34) 0%, rgba(12, 52, 29, 0.1) 55%, rgba(6, 22, 13, 0.55) 100%), repeating-linear-gradient(180deg, #103b22 0px, #103b22 62px, #0d321c 62px, #0d321c 124px)",
          padding: compact ? "16px 10px 20px" : "22px 20px 28px",
          boxShadow: "var(--shadow-2), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
        }}
      >
        {/* Crisp SVG GAA Pitch Markings (13m, 20m, 45m, halfway, goalposts) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 600 840"
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: compact ? 8 : 14,
            width: compact ? "calc(100% - 16px)" : "calc(100% - 28px)",
            height: compact ? "calc(100% - 16px)" : "calc(100% - 28px)",
            pointerEvents: "none",
          }}
        >
          {/* Outer touchlines & endlines */}
          <rect x="6" y="12" width="588" height="816" rx="6" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
          {/* Top small & large rectangles + 13m / 20m / 45m */}
          <rect x="235" y="12" width="130" height="44" fill="none" stroke="rgba(255,255,255,0.20)" strokeWidth="1.25" />
          <rect x="195" y="12" width="210" height="84" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <line x1="6" y1="140" x2="594" y2="140" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <path d="M 238 140 A 62 44 0 0 0 362 140" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <line x1="6" y1="278" x2="594" y2="278" stroke="rgba(255,255,255,0.14)" strokeWidth="1" strokeDasharray="6 6" />
          {/* Halfway line + centre mark */}
          <line x1="6" y1="420" x2="594" y2="420" stroke="rgba(255,255,255,0.26)" strokeWidth="1.5" />
          <line x1="286" y1="414" x2="314" y2="426" stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" />
          <circle cx="300" cy="420" r="3.5" fill="rgba(255,255,255,0.32)" />
          {/* Bottom 45m / 20m / 13m + boxes */}
          <line x1="6" y1="562" x2="594" y2="562" stroke="rgba(255,255,255,0.14)" strokeWidth="1" strokeDasharray="6 6" />
          <line x1="6" y1="700" x2="594" y2="700" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <path d="M 238 700 A 62 44 0 0 1 362 700" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <rect x="195" y="744" width="210" height="84" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.25" />
          <rect x="235" y="784" width="130" height="44" fill="none" stroke="rgba(255,255,255,0.20)" strokeWidth="1.25" />
          {/* Top & Bottom GAA Goalposts */}
          <line x1="278" y1="4" x2="278" y2="14" stroke="rgba(255,255,255,0.45)" strokeWidth="2.5" />
          <line x1="322" y1="4" x2="322" y2="14" stroke="rgba(255,255,255,0.45)" strokeWidth="2.5" />
          <line x1="278" y1="826" x2="278" y2="836" stroke="rgba(255,255,255,0.45)" strokeWidth="2.5" />
          <line x1="322" y1="826" x2="322" y2="836" stroke="rgba(255,255,255,0.45)" strokeWidth="2.5" />
        </svg>

        {/* Subtle Pitch Header */}
        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: compact ? "0 8px 12px" : "0 10px 16px",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12,
              fontWeight: 600,
              color: "rgba(255,255,255,0.84)",
              padding: "4px 10px",
              borderRadius: 999,
              background: "rgba(0, 0, 0, 0.34)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              backdropFilter: "blur(6px)",
            }}
          >
            <Shield size={12} />
            {squadName || "Matchday lineup"}
          </span>
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 500,
              color: "rgba(255,255,255,0.7)",
              padding: "3px 9px",
              borderRadius: 999,
              background: "rgba(0, 0, 0, 0.28)",
              border: "1px solid rgba(255, 255, 255, 0.10)",
            }}
          >
            {fmt}-a-side
          </span>
        </div>

        {/* Formation Lines (Goalkeeper → Full-Forward) */}
        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            flexDirection: "column",
            gap: compact ? 14 : 20,
          }}
        >
          {lines.map((line) => (
            <div
              key={line.lineKey}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${line.slots.length}, minmax(0, 1fr))`,
                gap: compact ? 6 : 14,
                maxWidth: line.slots.length === 1 ? 172 : line.slots.length === 2 ? 360 : "100%",
                width: "100%",
                margin: "0 auto",
              }}
            >
              {line.slots.map((def) => {
                const filled = slotMap.get(def.slot);
                const isSelected = editable && selectedSlot === def.slot;
                const isMe = highlightClientId != null && filled?.clientId === highlightClientId;
                const name = filled?.playerName || filled?.customLabel || null;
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
                      justifyContent: "center",
                      gap: 6,
                      padding: compact ? "9px 5px" : "12px 10px",
                      borderRadius: 12,
                      background: isSelected
                        ? "rgba(255, 255, 255, 0.16)"
                        : isMe
                          ? "rgba(250, 204, 21, 0.18)"
                          : name
                            ? "rgba(7, 17, 11, 0.68)"
                            : "rgba(7, 17, 11, 0.34)",
                      border: isSelected
                        ? `1.5px solid ${jerseyAccent}`
                        : isMe
                          ? "1.5px solid #facc15"
                          : name
                            ? "1px solid rgba(255, 255, 255, 0.18)"
                            : "1px dashed rgba(255, 255, 255, 0.24)",
                      boxShadow: isSelected
                        ? `0 0 0 3px color-mix(in srgb, ${jerseyAccent} 24%, transparent), 0 8px 20px rgba(0,0,0,0.4)`
                        : name
                          ? "0 4px 12px rgba(0, 0, 0, 0.32)"
                          : "none",
                      backdropFilter: "blur(6px)",
                      cursor: editable ? "pointer" : "default",
                      transition: "border-color 140ms ease, background 140ms ease, box-shadow 140ms ease",
                      minHeight: compact ? 78 : 90,
                    }}
                  >
                    {editable && name && onClearSlot && (
                      <button
                        type="button"
                        title={`Remove #${def.slot}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onClearSlot(def.slot);
                        }}
                        style={{
                          position: "absolute",
                          top: 5,
                          right: 5,
                          width: 19,
                          height: 19,
                          borderRadius: 999,
                          border: "1px solid rgba(255,255,255,0.16)",
                          background: "rgba(0,0,0,0.55)",
                          color: "rgba(255,255,255,0.82)",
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

                    {/* Sculpted Jersey Disc */}
                    <div style={{ position: "relative", display: "inline-flex" }}>
                      <div
                        style={{
                          width: compact ? 32 : 38,
                          height: compact ? 32 : 38,
                          borderRadius: 999,
                          background: name
                            ? `linear-gradient(160deg, ${jerseyBg} 0%, color-mix(in srgb, ${jerseyBg} 68%, #000) 100%)`
                            : "rgba(255, 255, 255, 0.09)",
                          border: `2px solid ${name ? jerseyAccent : "rgba(255,255,255,0.24)"}`,
                          color: "#FFFFFF",
                          fontWeight: 700,
                          fontSize: compact ? 12.5 : 14.5,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontVariantNumeric: "tabular-nums",
                          boxShadow: name
                            ? "0 3px 10px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.25)"
                            : "none",
                        }}
                      >
                        {def.slot}
                      </div>

                      {filled?.roleBadge && (
                        <span
                          style={{
                            position: "absolute",
                            top: -5,
                            right: -11,
                            fontSize: 9.5,
                            fontWeight: 800,
                            padding: "1px 5px",
                            borderRadius: 5,
                            background: "#facc15",
                            color: "#0b0f17",
                            lineHeight: 1.25,
                            boxShadow: "0 2px 6px rgba(0,0,0,0.4)",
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
                            width: 10,
                            height: 10,
                            borderRadius: 999,
                            background: rsvpDot,
                            border: "2px solid #091d11",
                          }}
                        />
                      )}
                    </div>

                    {/* Player Name + Position */}
                    {name ? (
                      <div style={{ textAlign: "center", lineHeight: 1.25, maxWidth: "100%", overflow: "hidden" }}>
                        <div
                          style={{
                            fontSize: compact ? 11.5 : 13,
                            fontWeight: 600,
                            color: "#FFFFFF",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {formatPitchName(name)}
                        </div>
                        <div
                          style={{
                            fontSize: 10.5,
                            fontWeight: 500,
                            color: injured ? "#FCA5A5" : "rgba(255, 255, 255, 0.62)",
                          }}
                        >
                          {injured ? `${def.shortLabel} · Injured` : def.shortLabel}
                        </div>
                      </div>
                    ) : (
                      <div style={{ textAlign: "center", lineHeight: 1.25 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 500, color: "rgba(255,255,255,0.68)" }}>
                          {def.shortLabel}
                        </div>
                        {editable && (
                          <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.42)" }}>Tap to pick</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Substitutes Bench */}
      {(subSlotNumbers.length > 0 || editable) && (
        <div
          style={{
            borderRadius: "var(--radius-lg)",
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            boxShadow: "var(--shadow-1)",
            padding: compact ? 14 : 18,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>Substitutes</div>
              {editable && (
                <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                  Click a jersey number to assign or swap bench players
                </div>
              )}
            </div>
            {editable && onAddSubSlot && (
              <Button type="button" variant="secondary" size="sm" onClick={onAddSubSlot}>
                <Plus size={13} />
                Add sub
              </Button>
            )}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: compact ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fill, minmax(170px, 1fr))",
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
                    gap: 9,
                    padding: "8px 10px",
                    borderRadius: "var(--radius)",
                    background: isSelected
                      ? "var(--accent-soft)"
                      : isMe
                        ? "rgba(250, 204, 21, 0.14)"
                        : "var(--surface-2)",
                    border: isSelected
                      ? "1px solid var(--accent)"
                      : isMe
                        ? "1px solid rgba(250, 204, 21, 0.55)"
                        : "1px solid var(--hairline)",
                    cursor: editable ? "pointer" : "default",
                    transition: "border-color 120ms ease, background 120ms ease",
                  }}
                >
                  <span
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 999,
                      background: name ? jerseyBg : "var(--surface-3)",
                      border: `1.5px solid ${name ? jerseyAccent : "var(--hairline-strong)"}`,
                      color: name ? "#FFFFFF" : "var(--text-tertiary)",
                      fontSize: 11.5,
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
                      fontSize: 13,
                      fontWeight: name ? 500 : 400,
                      color: name ? "var(--text-primary)" : "var(--text-tertiary)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {name ?? "Open sub"}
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
                        color: "var(--text-tertiary)",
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

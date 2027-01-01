"use client";

import { useMemo, type RefObject } from "react";
import { ArrowLeftRight, Plus, Shield, X } from "lucide-react";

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
import type { ActiveMagneticDrag, DragPayload } from "./useMagneticPitchDrag";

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
  /** Magnetic drag-and-drop wiring (provided by TeamSheetEditor when editable). */
  activeDrag?: ActiveMagneticDrag | null;
  snappedSlots?: Set<number>;
  ghostRef?: RefObject<HTMLDivElement | null>;
  onSlotPointerDown?: (e: React.PointerEvent, payload: DragPayload) => void;
}

function rsvpDotColor(status: GaaRsvpStatus | null | undefined): string | null {
  if (status === "in") return "#3FB950";
  if (status === "doubtful") return "#E5B449";
  if (status === "out") return "#F85149";
  return null;
}

export function formatPitchName(name: string | null | undefined): string {
  const clean = (name ?? "").trim();
  if (!clean) return "";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0].charAt(0)}. ${parts.slice(1).join(" ")}`;
}

/**
 * Broadcast-grade GAA 1–15 (plus 13 / 11 / 9-a-side) tactical pitch visualiser.
 * Renders clean circular jersey tokens directly over the emerald GAA pitch with
 * player names underneath (no bulky boxes), SVG 13m/20m/45m/halfway markings,
 * magnetic drag-and-drop position swapping, and an Obsidian substitutes bench.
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
  activeDrag = null,
  snappedSlots,
  ghostRef,
  onSlotPointerDown,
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

  // If dragging a filled pitch/bench player onto another occupied slot, preview the incoming swapped player in the origin dock.
  const magnetOccupant =
    activeDrag?.magnetSlot != null && activeDrag.magnetSlot !== activeDrag.sourceSlot
      ? slotMap.get(activeDrag.magnetSlot) ?? null
      : null;
  const magnetOccupantName = magnetOccupant?.playerName || magnetOccupant?.customLabel || null;
  const isSwapPreview = Boolean(activeDrag?.sourceSlot != null && magnetOccupantName);

  const discSize = compact ? 38 : 48;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 14 : 18 }}>
      {/* Broadcast Emerald GAA Pitch */}
      <div
        style={{
          position: "relative",
          borderRadius: "var(--radius-lg)",
          overflow: "hidden",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          background:
            "radial-gradient(ellipse at 50% 0%, rgba(44, 150, 82, 0.34) 0%, rgba(12, 54, 30, 0.12) 55%, rgba(6, 22, 13, 0.52) 100%), repeating-linear-gradient(180deg, #114024 0px, #114024 64px, #0d341d 64px, #0d341d 128px)",
          padding: compact ? "16px 10px 22px" : "22px 20px 30px",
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
          <rect x="6" y="12" width="588" height="816" rx="6" fill="none" stroke="rgba(255,255,255,0.24)" strokeWidth="1.5" />
          {/* Top small & large rectangles + 13m / 20m / 45m */}
          <rect x="235" y="12" width="130" height="44" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.25" />
          <rect x="195" y="12" width="210" height="84" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <line x1="6" y1="140" x2="594" y2="140" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <path d="M 238 140 A 62 44 0 0 0 362 140" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <line x1="6" y1="278" x2="594" y2="278" stroke="rgba(255,255,255,0.15)" strokeWidth="1" strokeDasharray="6 6" />
          {/* Halfway line + centre mark */}
          <line x1="6" y1="420" x2="594" y2="420" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />
          <line x1="286" y1="414" x2="314" y2="426" stroke="rgba(255,255,255,0.24)" strokeWidth="1.2" />
          <circle cx="300" cy="420" r="3.5" fill="rgba(255,255,255,0.34)" />
          {/* Bottom 45m / 20m / 13m + boxes */}
          <line x1="6" y1="562" x2="594" y2="562" stroke="rgba(255,255,255,0.15)" strokeWidth="1" strokeDasharray="6 6" />
          <line x1="6" y1="700" x2="594" y2="700" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <path d="M 238 700 A 62 44 0 0 1 362 700" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <rect x="195" y="744" width="210" height="84" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.25" />
          <rect x="235" y="784" width="130" height="44" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.25" />
          {/* Top & Bottom GAA Goalposts */}
          <line x1="278" y1="4" x2="278" y2="14" stroke="rgba(255,255,255,0.48)" strokeWidth="2.5" />
          <line x1="322" y1="4" x2="322" y2="14" stroke="rgba(255,255,255,0.48)" strokeWidth="2.5" />
          <line x1="278" y1="826" x2="278" y2="836" stroke="rgba(255,255,255,0.48)" strokeWidth="2.5" />
          <line x1="322" y1="826" x2="322" y2="836" stroke="rgba(255,255,255,0.48)" strokeWidth="2.5" />
        </svg>

        {/* Subtle Pitch Header */}
        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: compact ? "0 8px 14px" : "0 10px 18px",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontSize: 13,
              fontWeight: 600,
              color: "rgba(255,255,255,0.88)",
              padding: "4px 11px",
              borderRadius: 999,
              background: "rgba(0, 0, 0, 0.32)",
              border: "1px solid rgba(255, 255, 255, 0.14)",
              backdropFilter: "blur(6px)",
            }}
          >
            <Shield size={12} />
            {squadName || "Matchday lineup"}
          </span>
          <span
            style={{
              fontSize: 12.5,
              fontWeight: 500,
              color: "rgba(255,255,255,0.74)",
              padding: "3px 10px",
              borderRadius: 999,
              background: "rgba(0, 0, 0, 0.28)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
            }}
          >
            {editable ? "Drag players to swap" : `${fmt}-a-side`}
          </span>
        </div>

        {/* Formation Lines (Goalkeeper → Full-Forward) — Clean Boxless Circles */}
        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            flexDirection: "column",
            gap: compact ? 16 : 24,
          }}
        >
          {lines.map((line) => (
            <div
              key={line.lineKey}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${line.slots.length}, minmax(0, 1fr))`,
                gap: compact ? 6 : 14,
                maxWidth: line.slots.length === 1 ? 156 : line.slots.length === 2 ? 330 : "100%",
                width: "100%",
                margin: "0 auto",
              }}
            >
              {line.slots.map((def) => {
                const filled = slotMap.get(def.slot);
                const isSelected = editable && selectedSlot === def.slot;
                const isMe = highlightClientId != null && filled?.clientId === highlightClientId;
                const rawName = filled?.playerName || filled?.customLabel || null;

                const isDragSource = activeDrag?.sourceSlot === def.slot;
                const isMagnetTarget = activeDrag?.magnetSlot === def.slot && !isDragSource;
                const isSnapped = snappedSlots?.has(def.slot) ?? false;

                // When dragging out of this slot onto an occupied slot, preview the incoming player right here
                const previewIncoming = isDragSource && isSwapPreview ? magnetOccupant : null;
                const shownName = isDragSource
                  ? previewIncoming
                    ? previewIncoming.playerName || previewIncoming.customLabel || null
                    : null
                  : rawName;
                const shownRole = isDragSource ? previewIncoming?.roleBadge : filled?.roleBadge;
                const shownRsvp = isDragSource ? previewIncoming?.rsvpStatus : filled?.rsvpStatus;
                const shownAvail = isDragSource
                  ? previewIncoming?.availabilityStatus
                  : filled?.availabilityStatus;

                const rsvpDot = rsvpDotColor(shownRsvp);
                const injured = shownAvail === "injured" || shownAvail === "unavailable";
                const canDrag = Boolean(editable && rawName && onSlotPointerDown);

                const classNames = [
                  "gaa-pitch-node",
                  editable ? "is-editable" : "",
                  isSelected ? "is-selected" : "",
                  isDragSource ? "is-drag-source" : "",
                  isMagnetTarget ? "is-magnet-target" : "",
                  isSnapped ? "gaa-slot-snapped" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                const discShadow = isSelected
                  ? `0 0 0 3px ${jerseyAccent}, 0 0 22px color-mix(in srgb, ${jerseyAccent} 50%, transparent), 0 6px 18px rgba(0,0,0,0.55)`
                  : isMe
                    ? "0 0 0 3px #facc15, 0 0 24px rgba(250, 204, 21, 0.55), 0 6px 18px rgba(0,0,0,0.55)"
                    : shownName
                      ? "0 6px 16px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.28)"
                      : "inset 0 1px 4px rgba(0,0,0,0.35)";

                return (
                  <div
                    key={def.slot}
                    className={classNames}
                    role={editable ? "button" : undefined}
                    tabIndex={editable ? 0 : undefined}
                    onClick={() => editable && onSelectSlot?.(def.slot)}
                    onKeyDown={(e) => {
                      if (editable && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onSelectSlot?.(def.slot);
                      }
                    }}
                    onPointerDown={
                      canDrag
                        ? (e) => {
                            if ((e.target as HTMLElement).closest("[data-gaa-clear-btn]")) return;
                            onSlotPointerDown?.(e, {
                              sourceSlot: def.slot,
                              clientId: filled?.clientId ?? null,
                              playerName: rawName!,
                              customLabel: filled?.customLabel ?? null,
                              roleBadge: filled?.roleBadge ?? null,
                              rsvpStatus: filled?.rsvpStatus ?? null,
                              originNumber: def.slot,
                            });
                          }
                        : undefined
                    }
                    style={{ cursor: canDrag ? "grab" : editable ? "pointer" : "default" }}
                  >
                    {/* Circular Jersey Disc + Magnetic Dock Target */}
                    <div
                      data-gaa-drop-slot={def.slot}
                      data-gaa-drop-kind="pitch"
                      style={{
                        position: "relative",
                        width: discSize,
                        height: discSize,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {/* Luminous Magnetic Field Ring when pointer locks onto this position */}
                      {isMagnetTarget && (
                        <span
                          className="gaa-magnet-ring"
                          style={{
                            width: discSize + 18,
                            height: discSize + 18,
                            border: `2.5px solid ${jerseyAccent}`,
                            boxShadow: `0 0 24px color-mix(in srgb, ${jerseyAccent} 60%, transparent), inset 0 0 14px color-mix(in srgb, ${jerseyAccent} 35%, transparent)`,
                          }}
                        />
                      )}

                      {/* Subtle open-dock ring across all positions while dragging */}
                      {activeDrag && !isMagnetTarget && !isDragSource && (
                        <span
                          aria-hidden="true"
                          style={{
                            position: "absolute",
                            left: "50%",
                            top: "50%",
                            width: discSize + 10,
                            height: discSize + 10,
                            borderRadius: 999,
                            transform: "translate(-50%, -50%)",
                            border: "1.5px dashed rgba(255,255,255,0.22)",
                            pointerEvents: "none",
                          }}
                        />
                      )}

                      {/* Hover-only Remove Button (zero visual clutter at rest) */}
                      {editable && rawName && !activeDrag && onClearSlot && (
                        <button
                          type="button"
                          data-gaa-clear-btn="1"
                          className="gaa-pitch-clear"
                          title={`Remove #${def.slot}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClearSlot(def.slot);
                          }}
                        >
                          <X size={10} />
                        </button>
                      )}

                      {/* The Circle Itself */}
                      <div
                        className="gaa-pitch-disc"
                        style={{
                          width: discSize,
                          height: discSize,
                          background: shownName
                            ? isDragSource
                              ? `linear-gradient(160deg, color-mix(in srgb, ${jerseyBg} 68%, transparent) 0%, rgba(0,0,0,0.45) 100%)`
                              : `linear-gradient(160deg, ${jerseyBg} 0%, color-mix(in srgb, ${jerseyBg} 64%, #000) 100%)`
                            : "rgba(5, 16, 10, 0.42)",
                          border: shownName
                            ? isDragSource
                              ? `2px dashed ${jerseyAccent}`
                              : `2.5px solid ${jerseyAccent}`
                            : isSelected
                              ? `2px solid ${jerseyAccent}`
                              : "2px dashed rgba(255, 255, 255, 0.34)",
                          color: shownName ? "#FFFFFF" : "rgba(255, 255, 255, 0.62)",
                          fontWeight: 700,
                          fontSize: compact ? 15 : 17,
                          boxShadow: discShadow,
                        }}
                      >
                        {def.slot}
                      </div>

                      {/* Incoming Swap Badge on Origin Slot */}
                      {isDragSource && isSwapPreview && (
                        <span
                          style={{
                            position: "absolute",
                            top: -6,
                            right: -8,
                            width: 20,
                            height: 20,
                            borderRadius: 999,
                            background: jerseyAccent,
                            color: "#0b0f17",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            boxShadow: "0 2px 8px rgba(0,0,0,0.5)",
                          }}
                        >
                          <ArrowLeftRight size={11} strokeWidth={2.5} />
                        </span>
                      )}

                      {/* Captain / Vice-Captain Pill */}
                      {shownRole && !isDragSource && (
                        <span
                          style={{
                            position: "absolute",
                            top: -5,
                            right: -10,
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: "1px 5px",
                            borderRadius: 6,
                            background: "#facc15",
                            color: "#0b0f17",
                            lineHeight: 1.25,
                            boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
                          }}
                        >
                          {shownRole === "captain" ? "C" : "VC"}
                        </span>
                      )}

                      {/* Live RSVP Dot */}
                      {rsvpDot && !isDragSource && (
                        <span
                          title={`RSVP: ${shownRsvp}`}
                          style={{
                            position: "absolute",
                            bottom: 0,
                            right: -1,
                            width: 11,
                            height: 11,
                            borderRadius: 999,
                            background: rsvpDot,
                            border: "2px solid #0b2b18",
                            boxShadow: "0 1px 4px rgba(0,0,0,0.45)",
                          }}
                        />
                      )}
                    </div>

                    {/* Player Name & Position Directly Underneath on the Grass (NO BOX) */}
                    <div
                      style={{
                        textAlign: "center",
                        lineHeight: 1.22,
                        maxWidth: "100%",
                        padding: "0 4px",
                        opacity: isMagnetTarget ? 0.25 : 1,
                        transition: "opacity 140ms ease",
                      }}
                    >
                      {shownName ? (
                        <>
                          <div
                            style={{
                              fontSize: compact ? 13 : 14.5,
                              fontWeight: 600,
                              color: isMe ? "#fde047" : "#FFFFFF",
                              textShadow: "0 1px 4px rgba(0,0,0,0.92), 0 0 12px rgba(0,0,0,0.65)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              maxWidth: compact ? 92 : 140,
                            }}
                          >
                            {formatPitchName(shownName)}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              color: injured ? "#FCA5A5" : "rgba(255, 255, 255, 0.68)",
                              textShadow: "0 1px 3px rgba(0,0,0,0.88)",
                              marginTop: 1,
                            }}
                          >
                            {injured ? `${def.shortLabel} · Injured` : def.shortLabel}
                          </div>
                        </>
                      ) : (
                        <>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 600,
                              color: "rgba(255, 255, 255, 0.72)",
                              textShadow: "0 1px 3px rgba(0,0,0,0.85)",
                            }}
                          >
                            {def.shortLabel}
                          </div>
                          {editable && (
                            <div
                              style={{
                                fontSize: 11.5,
                                color: "rgba(255, 255, 255, 0.45)",
                                textShadow: "0 1px 2px rgba(0,0,0,0.8)",
                              }}
                            >
                              Drop here
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Substitutes Bench (also magnetic drag-and-drop!) */}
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
              <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Substitutes</div>
              {editable && (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 2 }}>
                  Drag any sub directly onto the pitch to swap with a starter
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
              const rawName = filled?.playerName || filled?.customLabel || null;
              const isSelected = editable && selectedSlot === n;
              const isMe = highlightClientId != null && filled?.clientId === highlightClientId;
              const isDragSource = activeDrag?.sourceSlot === n;
              const isMagnetTarget = activeDrag?.magnetSlot === n && !isDragSource;
              const isSnapped = snappedSlots?.has(n) ?? false;

              const previewIncoming = isDragSource && isSwapPreview ? magnetOccupant : null;
              const shownName = isDragSource
                ? previewIncoming
                  ? previewIncoming.playerName || previewIncoming.customLabel || null
                  : null
                : rawName;
              const rsvpDot = rsvpDotColor(isDragSource ? previewIncoming?.rsvpStatus : filled?.rsvpStatus);
              const canDrag = Boolean(editable && rawName && onSlotPointerDown);

              const benchClass = [
                "gaa-bench-slot",
                canDrag ? "is-editable" : "",
                isMagnetTarget ? "is-magnet-target" : "",
                isSnapped ? "is-snapped" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <div
                  key={n}
                  data-gaa-drop-slot={n}
                  data-gaa-drop-kind="bench"
                  className={benchClass}
                  role={editable ? "button" : undefined}
                  tabIndex={editable ? 0 : undefined}
                  onClick={() => editable && onSelectSlot?.(n)}
                  onKeyDown={(e) => {
                    if (editable && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelectSlot?.(n);
                    }
                  }}
                  onPointerDown={
                    canDrag
                      ? (e) => {
                          if ((e.target as HTMLElement).closest("[data-gaa-clear-btn]")) return;
                          onSlotPointerDown?.(e, {
                            sourceSlot: n,
                            clientId: filled?.clientId ?? null,
                            playerName: rawName!,
                            customLabel: filled?.customLabel ?? null,
                            roleBadge: filled?.roleBadge ?? null,
                            rsvpStatus: filled?.rsvpStatus ?? null,
                            originNumber: n,
                          });
                        }
                      : undefined
                  }
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    padding: "8px 10px",
                    borderRadius: "var(--radius)",
                    background: isMagnetTarget
                      ? "var(--accent-soft)"
                      : isSelected
                        ? "var(--accent-soft)"
                        : isMe
                          ? "rgba(250, 204, 21, 0.14)"
                          : "var(--surface-2)",
                    border: isMagnetTarget
                      ? `1.5px solid ${jerseyAccent}`
                      : isSelected
                        ? "1px solid var(--accent)"
                        : isMe
                          ? "1px solid rgba(250, 204, 21, 0.55)"
                          : isDragSource
                            ? `1px dashed ${jerseyAccent}`
                            : "1px solid var(--hairline)",
                    boxShadow: isMagnetTarget
                      ? `0 0 0 3px color-mix(in srgb, ${jerseyAccent} 24%, transparent)`
                      : "none",
                    cursor: canDrag ? "grab" : editable ? "pointer" : "default",
                    opacity: isDragSource && !previewIncoming ? 0.45 : 1,
                  }}
                >
                  <span
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 999,
                      background: shownName ? jerseyBg : "var(--surface-3)",
                      border: `1.5px solid ${shownName ? jerseyAccent : "var(--hairline-strong)"}`,
                      color: shownName ? "#FFFFFF" : "var(--text-tertiary)",
                      fontSize: 12.5,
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
                      fontSize: 14,
                      fontWeight: shownName ? 500 : 400,
                      color: shownName ? "var(--text-primary)" : "var(--text-tertiary)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {shownName ?? "Open sub"}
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
                  {editable && rawName && !activeDrag && onClearSlot && (
                    <button
                      type="button"
                      data-gaa-clear-btn="1"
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

      {/* Floating Magnetic Drag Circle (60/120fps direct GPU transform) */}
      {activeDrag && (
        <div
          ref={ghostRef}
          aria-hidden="true"
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            transform: `translate3d(${activeDrag.initialX}px, ${activeDrag.initialY}px, 0) translate(-50%, -50%)`,
            pointerEvents: "none",
            zIndex: 90,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 6,
            willChange: "transform",
          }}
        >
          <div
            style={{
              width: discSize + 4,
              height: discSize + 4,
              borderRadius: 999,
              background: `linear-gradient(160deg, ${jerseyBg} 0%, color-mix(in srgb, ${jerseyBg} 64%, #000) 100%)`,
              border: `3px solid ${jerseyAccent}`,
              color: "#FFFFFF",
              fontWeight: 700,
              fontSize: 18,
              fontVariantNumeric: "tabular-nums",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: activeDrag.magnetSlot
                ? `0 0 0 4px color-mix(in srgb, ${jerseyAccent} 32%, transparent), 0 16px 36px rgba(0,0,0,0.68)`
                : "0 18px 38px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.3)",
              transform: activeDrag.magnetSlot ? "scale(1.06)" : "scale(1.12)",
              transition: "transform 140ms cubic-bezier(0.23, 1, 0.32, 1), box-shadow 140ms ease",
            }}
          >
            {activeDrag.magnetSlot ?? activeDrag.originNumber ?? "+"}
          </div>
          <div
            style={{
              padding: "2px 9px",
              borderRadius: 999,
              background: "rgba(8, 14, 11, 0.88)",
              border: `1px solid ${activeDrag.magnetSlot ? jerseyAccent : "rgba(255,255,255,0.2)"}`,
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: 600,
              whiteSpace: "nowrap",
              boxShadow: "0 6px 18px rgba(0,0,0,0.55)",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <span>{formatPitchName(activeDrag.playerName)}</span>
            {activeDrag.magnetSlot != null && activeDrag.magnetSlot !== activeDrag.sourceSlot && (
              <span style={{ color: jerseyAccent, fontSize: 11.5, fontWeight: 700 }}>
                {magnetOccupantName
                  ? activeDrag.sourceSlot != null
                    ? "Swap"
                    : "Replace"
                  : `#${activeDrag.magnetSlot}`}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import { Ban, CalendarPlus, ChevronLeft, ChevronRight, FileText, Maximize2, Minimize2, Plus } from "lucide-react";
import type {
  Appointment,
  BlockOut,
  Client,
  Therapy,
} from "@/lib/db/schema";
import type { OpeningHour } from "@/lib/settings";
import { useVocab } from "@/components/providers/VocabProvider";
import { addDays, startOfWeek } from "@/lib/utils";
import {
  CALENDAR_HOUR_PX,
  buildAllTherapyLanes,
  buildDayLanes,
  hmToMin,
  packDaySlots,
  shortTherapyLabel,
  type DayLane,
} from "@/lib/scheduling/calendarLayout";
import {
  blockAppliesToLane,
  buildDayCalendarOverlay,
  computeQuickBlockTimes,
  formatBlockScopeLabel,
} from "@/lib/scheduling/blockOutsModel";
import { CALENDAR_HATCH } from "./WeekCalendar";
import { QuickBlockDialog, type QuickBlockDraft } from "./QuickBlockDialog";
import { compactEur, depositStatusOf } from "@/lib/appointments/depositBalance";

interface Props {
  weekStart: Date;
  dayIso: string;
  weekAppointments: Appointment[];
  clients: Map<number, Client>;
  therapies: Map<number, Therapy>;
  therapyList: Therapy[];
  openingHours: OpeningHour[];
  blockOuts: BlockOut[];
  windowOpen: string;
  windowClose: string;
  paidByAppointment?: Record<number, number>;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TIME_COL = 52;

function isoOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtTime(hm: string) {
  const [h, m] = hm.split(":");
  return `${Number(h)}:${m}`;
}

function parseTherapyIds(raw: string | null | undefined): number[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [];
  } catch {
    return [];
  }
}

/**
 * Full-width (and full-screen expandable) Day schedule organised into vertical
 * treatment/room columns. Supports both grouped room lanes (e.g. HBOT |
 * Infrared | HFEM | Massage & therapies) and individual "All therapies" lanes
 * so every active therapy can be viewed side by side for any day.
 */
export function DayCalendar({
  weekStart,
  dayIso,
  weekAppointments,
  clients,
  therapies,
  therapyList,
  openingHours,
  blockOuts,
  windowOpen,
  windowClose,
  paidByAppointment = {},
}: Props) {
  const vocab = useVocab();
  const startMin = hmToMin(windowOpen);
  const endMin = hmToMin(windowClose);
  const pxPerMin = CALENDAR_HOUR_PX / 60;
  const bodyHeight = (endMin - startMin) * pxPerMin;
  const todayIso = isoOf(new Date());
  const isToday = dayIso === todayIso;
  const activeDate = useMemo(() => new Date(`${dayIso}T12:00:00`), [dayIso]);

  const [fullScreen, setFullScreen] = useState(false);
  const [laneMode, setLaneMode] = useState<"grouped" | "all">("grouped");
  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [blockDraft, setBlockDraft] = useState<QuickBlockDraft | null>(null);

  // Lock background page scroll + support Escape to exit full-screen mode.
  useEffect(() => {
    if (!fullScreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !blockDialogOpen) setFullScreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [fullScreen, blockDialogOpen]);

  const [nowMin, setNowMin] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);

  const hours = useMemo(() => {
    const out: number[] = [];
    for (let h = Math.floor(startMin / 60); h * 60 < endMin; h += 1) out.push(h);
    return out;
  }, [startMin, endMin]);

  const showSunday = useMemo(
    () => activeDate.getDay() === 0 || openingHours.some((o) => o.dow === 0 && !o.closed),
    [activeDate, openingHours],
  );

  const days = useMemo(
    () =>
      Array.from({ length: showSunday ? 7 : 6 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + i);
        return d;
      }),
    [weekStart, showSunday],
  );

  const dayAppts = useMemo(
    () => weekAppointments.filter((a) => a.date === dayIso),
    [weekAppointments, dayIso],
  );

  const groupedLanes = useMemo(() => {
    const bookedIds = new Set<number>();
    for (const a of dayAppts) {
      const tid = parseTherapyIds(a.therapyIds)[0];
      if (tid != null && therapies.has(tid)) bookedIds.add(tid);
    }
    return buildDayLanes(therapyList, bookedIds);
  }, [dayAppts, therapies, therapyList]);

  const allTherapyLanes = useMemo(() => buildAllTherapyLanes(therapyList), [therapyList]);

  const showLaneToggle = allTherapyLanes.length > groupedLanes.length;

  const lanes = useMemo(() => {
    let hasUntyped = false;
    for (const a of dayAppts) {
      const tid = parseTherapyIds(a.therapyIds)[0];
      if (tid == null || !therapies.has(tid)) hasUntyped = true;
    }
    const base = laneMode === "all" && showLaneToggle ? allTherapyLanes : groupedLanes;
    if (hasUntyped || base.length === 0) {
      const extra: DayLane = {
        key: "other",
        label: base.length === 0 ? vocab.bookings : "Other",
        colourHex: "#6b7280",
        therapyIds: [],
        primaryTherapyId: null,
      };
      return [...base, extra];
    }
    return base;
  }, [allTherapyLanes, dayAppts, groupedLanes, laneMode, showLaneToggle, therapies, vocab.bookings]);

  const apptsByLane = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const l of lanes) map.set(l.key, []);
    const therapyToLane = new Map<number, string>();
    for (const l of lanes) {
      for (const tid of l.therapyIds) therapyToLane.set(tid, l.key);
    }
    const fallbackKey = lanes[lanes.length - 1]?.key;
    for (const a of dayAppts) {
      const tid = parseTherapyIds(a.therapyIds)[0];
      const key = (tid != null ? therapyToLane.get(tid) : undefined) ?? fallbackKey;
      if (key) map.get(key)?.push(a);
    }
    return map;
  }, [dayAppts, lanes]);

  const overlay = useMemo(
    () => buildDayCalendarOverlay(activeDate, openingHours, blockOuts, startMin, endMin),
    [activeDate, openingHours, blockOuts, startMin, endMin],
  );
  const { closed, openMin, closeMin, outsideHours, blocks } = overlay;

  function openQuickBlockAt(e: MouseEvent<HTMLDivElement>, lane: DayLane) {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawMin = startMin + (e.clientY - rect.top) / pxPerMin;
    const { startTime, endTime } = computeQuickBlockTimes(rawMin, 60, openMin, closeMin);
    setBlockDraft({
      date: dayIso,
      startTime,
      endTime,
      suggestedLane:
        lane.therapyIds.length > 0 ? { label: lane.label, therapyIds: lane.therapyIds } : null,
    });
    setBlockDialogOpen(true);
  }

  function openHeaderBlock() {
    setBlockDraft({
      date: dayIso,
      startTime: "13:00",
      endTime: "14:00",
      suggestedLane: null,
    });
    setBlockDialogOpen(true);
  }

  function openEditBlock(b: BlockOut) {
    setBlockDraft({
      existing: b,
      date: b.date ?? dayIso,
      startTime: b.startTime,
      endTime: b.endTime,
      suggestedLane: null,
    });
    setBlockDialogOpen(true);
  }

  const prevDay = addDays(activeDate, -1);
  const nextDay = addDays(activeDate, 1);
  const dayHref = (target: Date) =>
    `/appointments?view=day&day=${isoOf(target)}&week=${isoOf(startOfWeek(target))}`;

  const activeDayTitle = activeDate.toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const colMinPx = laneMode === "all" && showLaneToggle ? 170 : 210;
  const gridCols = `${TIME_COL}px repeat(${lanes.length}, minmax(${colMinPx}px, 1fr))`;

  return (
    <div className={`appt-cal-shell${fullScreen ? " is-fullscreen" : ""}`}>
      {/* Full-screen dedicated header bar */}
      {fullScreen && (
        <div className="appt-cal-fsbar">
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Link
              href={dayHref(prevDay)}
              aria-label="Previous day"
              className="appt-cal-laneadd"
            >
              <ChevronLeft size={15} />
            </Link>
            <span
              style={{
                fontSize: 15,
                fontWeight: 600,
                color: "var(--text-primary)",
                padding: "0 8px",
                minWidth: 190,
                textAlign: "center",
              }}
            >
              {activeDayTitle}
            </span>
            <Link
              href={dayHref(nextDay)}
              aria-label="Next day"
              className="appt-cal-laneadd"
            >
              <ChevronRight size={15} />
            </Link>
            <Link href="/appointments?view=day" className="appt-cal-daypill" style={{ marginLeft: 4 }}>
              Today
            </Link>
          </div>

          <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={openHeaderBlock}
              className="appt-cal-daypill"
              style={{ gap: 6, cursor: "pointer" }}
            >
              <Ban size={13} />
              <span>Block time</span>
            </button>
            <Link
              href={`/appointments/new?date=${dayIso}`}
              className="appt-cal-daypill is-active"
              style={{ gap: 6 }}
            >
              <CalendarPlus size={13} />
              <span>{vocab.bookVerb}</span>
            </Link>
            <button
              type="button"
              onClick={() => setFullScreen(false)}
              className="appt-cal-chip is-active"
              title="Exit full screen (Esc)"
            >
              <Minimize2 size={13} />
              <span>Exit full screen</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick day switcher strip + lane mode + full screen toggle */}
      <div className="appt-cal-daypills">
        {days.map((d, i) => {
          const iso = isoOf(d);
          const count = weekAppointments.filter((a) => a.date === iso).length;
          const active = iso === dayIso;
          return (
            <Link
              key={iso}
              href={`/appointments?view=day&day=${iso}&week=${isoOf(weekStart)}`}
              className={`appt-cal-daypill${active ? " is-active" : ""}`}
            >
              <span>
                {DAY_NAMES[i]} {d.getDate()}
              </span>
              {count > 0 && <span className="appt-cal-chip-count">{count}</span>}
            </Link>
          );
        })}

        <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          {showLaneToggle && (
            <div className="appt-cal-seg" role="group" aria-label="Therapy columns">
              <button
                type="button"
                className={`appt-cal-segbtn${laneMode === "grouped" ? " is-active" : ""}`}
                onClick={() => setLaneMode("grouped")}
              >
                Rooms ({groupedLanes.length})
              </button>
              <button
                type="button"
                className={`appt-cal-segbtn${laneMode === "all" ? " is-active" : ""}`}
                onClick={() => setLaneMode("all")}
              >
                All therapies ({allTherapyLanes.length})
              </button>
            </div>
          )}

          {!fullScreen && (
            <button
              type="button"
              onClick={() => setFullScreen(true)}
              className="appt-cal-chip"
              title="Expand daily view to full screen"
            >
              <Maximize2 size={12} />
              <span>Full screen</span>
            </button>
          )}
        </div>
      </div>

      <div className="appt-cal-scroll" style={{ overflow: "auto" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: gridCols,
            minWidth: `calc(${TIME_COL}px + ${lanes.length} * ${colMinPx}px)`,
          }}
        >
          {/* LANE HEADER ROW (sticky vertically in full screen too) */}
          <div
            style={{
              position: "sticky",
              top: 0,
              left: 0,
              zIndex: 9,
              background: "var(--surface-1)",
              borderRight: "1px solid var(--hairline)",
              borderBottom: "1px solid var(--hairline)",
            }}
          />
          {lanes.map((lane) => {
            const laneAppts = apptsByLane.get(lane.key) ?? [];
            const bookParams = new URLSearchParams({ date: dayIso });
            if (lane.primaryTherapyId != null) bookParams.set("therapy", String(lane.primaryTherapyId));
            return (
              <div
                key={lane.key}
                className="appt-cal-lanehead"
                style={{ position: "sticky", top: 0, zIndex: 8 }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: lane.colourHex,
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={lane.label}
                    >
                      {lane.label}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                      {laneAppts.length === 0
                        ? "Open"
                        : `${laneAppts.length} ${laneAppts.length === 1 ? "booking" : "bookings"}`}
                    </div>
                  </div>
                </div>
                <Link
                  href={`/appointments/new?${bookParams.toString()}`}
                  className="appt-cal-laneadd"
                  title={`Book ${lane.label} on ${dayIso}`}
                  aria-label={`Book ${lane.label}`}
                >
                  <Plus size={13} />
                </Link>
              </div>
            );
          })}

          {/* TIME GUTTER */}
          <div
            style={{
              position: "sticky",
              left: 0,
              zIndex: 7,
              height: bodyHeight,
              background: "var(--surface-1)",
              borderRight: "1px solid var(--hairline)",
            }}
          >
            {hours.map((h) => {
              const top = (h * 60 - startMin) * pxPerMin;
              if (top < 0) return null;
              return (
                <div
                  key={`t-${h}`}
                  style={{
                    position: "absolute",
                    top: top - 6,
                    right: 6,
                    fontSize: 11,
                    fontFamily: "var(--font-mono), ui-monospace, monospace",
                    color: "var(--text-tertiary)",
                  }}
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              );
            })}
          </div>

          {/* LANE COLUMNS */}
          {lanes.map((lane) => {
            const laneAppts = apptsByLane.get(lane.key) ?? [];
            const apptById = new Map(laneAppts.map((a) => [a.id, a]));
            const boxes = packDaySlots(
              laneAppts.map((a) => ({
                id: a.id,
                startMin: hmToMin(a.startTime),
                endMin: hmToMin(a.endTime),
                therapyId: parseTherapyIds(a.therapyIds)[0] ?? null,
              })),
              startMin,
              pxPerMin,
            );

            return (
              <div
                key={`col-${lane.key}`}
                className={!closed ? "appt-cal-col-open" : undefined}
                onClick={!closed ? (e) => openQuickBlockAt(e, lane) : undefined}
                style={{
                  position: "relative",
                  height: bodyHeight,
                  borderLeft: "1px solid var(--hairline)",
                }}
              >
                {/* hour bands + half-hour dashed divider */}
                {hours.map((h, hi) => {
                  const bt = Math.max(h * 60, startMin);
                  const bb = Math.min((h + 1) * 60, endMin);
                  const mid = h * 60 + 30;
                  const showHalf = mid > bt && mid < bb;
                  return (
                    <div
                      key={`b-${hi}`}
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: (bt - startMin) * pxPerMin,
                        height: (bb - bt) * pxPerMin,
                        background: hi % 2 === 1 ? "rgba(255,255,255,0.012)" : "transparent",
                        borderTop: h * 60 >= startMin ? "1px solid var(--hairline)" : "none",
                      }}
                    >
                      {showHalf && (
                        <div
                          style={{
                            position: "absolute",
                            left: 0,
                            right: 0,
                            top: (mid - bt) * pxPerMin,
                            borderTop: "1px dashed var(--grid)",
                            pointerEvents: "none",
                          }}
                        />
                      )}
                    </div>
                  );
                })}

                {closed && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: CALENDAR_HATCH,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      textTransform: "uppercase",
                      letterSpacing: "0.1em",
                      color: "var(--text-tertiary)",
                    }}
                  >
                    Closed
                  </div>
                )}

                {!closed &&
                  outsideHours.map((b, bi) => (
                    <div
                      key={`oh-${bi}`}
                      title="Outside opening hours"
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: (b.s - startMin) * pxPerMin,
                        height: (b.e - b.s) * pxPerMin,
                        background: CALENDAR_HATCH,
                        pointerEvents: "none",
                      }}
                    />
                  ))}

                {!closed &&
                  blocks
                    .filter((slice) => blockAppliesToLane(slice.therapyIds, lane.therapyIds))
                    .map((slice) => {
                      const heightPx = (slice.e - slice.s) * pxPerMin;
                      const scopeLabel = slice.isWholeClinic
                        ? "Whole clinic"
                        : formatBlockScopeLabel(slice.therapyIds, therapies, groupedLanes);
                      return (
                        <button
                          key={`bk-${slice.block.id}-${slice.s}`}
                          type="button"
                          className={`appt-cal-block${slice.isWholeClinic ? "" : " is-scoped"}`}
                          title={`${scopeLabel} · ${slice.block.reason} (${slice.block.startTime}–${slice.block.endTime}) — click to edit or remove`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditBlock(slice.block);
                          }}
                          style={
                            {
                              top: (slice.s - startMin) * pxPerMin,
                              height: Math.max(heightPx, 20),
                              ...(!slice.isWholeClinic ? { "--block-colour": lane.colourHex } : {}),
                            } as CSSProperties
                          }
                        >
                          {slice.isWholeClinic ? (
                            <span className="appt-cal-block-label">
                              <Ban size={10} style={{ flexShrink: 0, opacity: 0.7 }} />
                              <span>{slice.block.reason}</span>
                            </span>
                          ) : (
                            <>
                              <span className="appt-cal-block-scope">
                                {slice.block.reason}
                              </span>
                              {heightPx >= 34 && (
                                <span className="appt-cal-block-label" style={{ opacity: 0.75, fontSize: 10.5 }}>
                                  {slice.block.startTime}–{slice.block.endTime} · {scopeLabel}
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      );
                    })}

                {isToday &&
                  nowMin != null &&
                  nowMin >= startMin &&
                  nowMin <= endMin && (
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: (nowMin - startMin) * pxPerMin,
                        height: 2,
                        background: "var(--accent)",
                        zIndex: 6,
                        pointerEvents: "none",
                      }}
                    />
                  )}

                {boxes.map((box) => {
                  const a = apptById.get(box.id);
                  if (!a) return null;
                  const tids = parseTherapyIds(a.therapyIds);
                  const primaryTid = tids[0];
                  const t = primaryTid != null ? therapies.get(primaryTid) : undefined;
                  const colour = t?.colourHex ?? lane.colourHex;
                  const client = clients.get(a.clientId);
                  const fullName = client
                    ? `${client.firstName} ${client.lastName}`.trim()
                    : vocab.member;
                  const label = t ? shortTherapyLabel(t.name) : "";
                  const tall = box.heightPx >= 72;
                  const notePreview = a.notes?.trim() || "";
                  const dep = depositStatusOf({
                    status: a.status,
                    totalPriceEur: a.totalPriceEur,
                    paidEur: paidByAppointment[a.id] ?? 0,
                  });
                  const depositTitle = dep.isPartial
                    ? `\nDeposit paid: €${dep.paidEur.toFixed(2)} · Balance due: €${dep.balanceDueEur.toFixed(2)}`
                    : "";

                  return (
                    <Link
                      key={a.id}
                      href={`/appointments/${a.id}`}
                      onClick={(e) => e.stopPropagation()}
                      title={`${fullName} · ${label || vocab.service} · ${a.startTime}–${a.endTime}${depositTitle}${notePreview ? `\nNotes: ${notePreview}` : ""}`}
                      className={`appt-card${box.compact ? " is-compact" : ""}${dep.isPartial ? " is-deposit" : ""}`}
                      style={
                        {
                          "--appt-colour": colour,
                          top: box.topPx + 1,
                          height: box.heightPx,
                          left: `calc(${box.leftPct}% + 4px)`,
                          width: `calc(${box.widthPct}% - 8px)`,
                        } as CSSProperties
                      }
                    >
                      {box.compact ? (
                        <>
                          <span className="appt-card-name">{fullName}</span>
                          <span className="appt-card-meta">
                            {fmtTime(a.startTime)}–{fmtTime(a.endTime)}
                          </span>
                          {dep.isPartial && (
                            <span className="appt-card-deposit">
                              {compactEur(dep.balanceDueEur)} due
                            </span>
                          )}
                          {notePreview && <FileText size={10} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                        </>
                      ) : tall ? (
                        <>
                          <span className="appt-card-name" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fullName}</span>
                            {notePreview && <FileText size={11} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                          </span>
                          <span className="appt-card-meta">
                            {fmtTime(a.startTime)}–{fmtTime(a.endTime)}
                            {label && label !== lane.label ? ` · ${label}` : ""}
                          </span>
                          {dep.isPartial && (
                            <span className="appt-card-deposit">
                              Deposit · {compactEur(dep.balanceDueEur)} due
                            </span>
                          )}
                          {notePreview && <span className="appt-card-sub">{notePreview}</span>}
                        </>
                      ) : (
                        <>
                          <span className="appt-card-name" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fullName}</span>
                            {dep.isPartial && (
                              <span className="appt-card-deposit">
                                {compactEur(dep.balanceDueEur)} due
                              </span>
                            )}
                            {notePreview && <FileText size={10} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                          </span>
                          <span className="appt-card-meta">
                            {fmtTime(a.startTime)}–{fmtTime(a.endTime)}
                            {label && label !== lane.label ? ` · ${label}` : ""}
                          </span>
                        </>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <QuickBlockDialog
        open={blockDialogOpen}
        onOpenChange={setBlockDialogOpen}
        draft={blockDraft}
        therapies={therapyList}
      />
    </div>
  );
}

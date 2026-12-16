"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Ban, FileText } from "lucide-react";
import type {
  Appointment,
  BlockOut,
  Client,
  Therapy,
} from "@/lib/db/schema";
import type { OpeningHour } from "@/lib/settings";
import { useVocab } from "@/components/providers/VocabProvider";
import {
  CALENDAR_HOUR_PX,
  buildDayLanes,
  buildLegendGroups,
  hmToMin,
  packDaySlots,
  shortTherapyLabel,
} from "@/lib/scheduling/calendarLayout";
import {
  buildDayCalendarOverlay,
  computeQuickBlockTimes,
  formatBlockScopeLabel,
} from "@/lib/scheduling/blockOutsModel";
import { QuickBlockDialog, type QuickBlockDraft } from "./QuickBlockDialog";
import { compactEur, depositStatusOf } from "@/lib/appointments/depositBalance";

interface Props {
  weekStart: Date;
  appointments: Appointment[];
  clients: Map<number, Client>;
  therapies: Map<number, Therapy>;
  /** Active therapies in display order — drives the colour legend + day dots. */
  therapyList: Therapy[];
  openingHours: OpeningHour[];
  blockOuts: BlockOut[];
  windowOpen: string;
  windowClose: string;
  paidByAppointment?: Record<number, number>;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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

export interface DayBlockInterval {
  s: number;
  e: number;
  reason: string;
}

/** Closed/outside-hours/blockout intervals for a day, clamped to the window. */
export function computeDayBlocks(
  d: Date,
  openingHours: OpeningHour[],
  blockOuts: BlockOut[],
  startMin: number,
  endMin: number,
): { closed: boolean; intervals: DayBlockInterval[] } {
  const dow = d.getDay();
  const dateIso = isoOf(d);
  const oh = openingHours.find((o) => o.dow === dow);
  if (!oh || oh.closed) return { closed: true, intervals: [] };

  const openMin = oh.open ? hmToMin(oh.open) : startMin;
  const closeMin = oh.close ? hmToMin(oh.close) : endMin;
  const intervals: DayBlockInterval[] = [];
  if (openMin > startMin) intervals.push({ s: startMin, e: openMin, reason: "" });
  if (closeMin < endMin) intervals.push({ s: closeMin, e: endMin, reason: "" });

  for (const b of blockOuts) {
    let matches = false;
    if (b.type === "recurring") {
      const days = b.daysOfWeek
        ? b.daysOfWeek
            .split(",")
            .map((s) => parseInt(s.trim(), 10))
            .filter((n) => Number.isInteger(n))
        : b.dayOfWeek != null
          ? [b.dayOfWeek]
          : [];
      matches = days.includes(dow);
    } else {
      const bStart = b.date ?? "";
      const bEnd = b.endDate ?? bStart;
      matches = dateIso >= bStart && dateIso <= bEnd;
    }
    if (!matches) continue;
    const s = Math.max(hmToMin(b.startTime), startMin);
    const e = Math.min(hmToMin(b.endTime), endMin);
    if (s < e) intervals.push({ s, e, reason: b.reason });
  }

  return { closed: false, intervals };
}

export const CALENDAR_HATCH =
  "repeating-linear-gradient(135deg, rgba(255,255,255,0.035) 0 6px, transparent 6px 12px)";

export function WeekCalendar({
  weekStart,
  appointments,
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const todayColRef = useRef<HTMLAnchorElement>(null);

  // Optional legend filter: clicking a treatment chip highlights matching slots.
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [blockDraft, setBlockDraft] = useState<QuickBlockDraft | null>(null);

  const groupedLanes = useMemo(() => buildDayLanes(therapyList, new Set()), [therapyList]);

  function openQuickBlockAt(
    e: MouseEvent<HTMLDivElement>,
    dateIso: string,
    openMin: number,
    closeMin: number,
  ) {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawMin = startMin + (e.clientY - rect.top) / pxPerMin;
    const { startTime, endTime } = computeQuickBlockTimes(rawMin, 60, openMin, closeMin);
    setBlockDraft({ date: dateIso, startTime, endTime });
    setBlockDialogOpen(true);
  }

  function openEditBlock(b: BlockOut, fallbackDate: string) {
    setBlockDraft({
      existing: b,
      date: b.date ?? fallbackDate,
      startTime: b.startTime,
      endTime: b.endTime,
    });
    setBlockDialogOpen(true);
  }

  // Now-line: client-only so SSR/CSR stay in sync; ticks each minute.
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

  // If the current week includes today and it sits off-screen on a narrow
  // viewport, bring today's column into view once on initial mount.
  useEffect(() => {
    const scroller = scrollRef.current;
    const todayEl = todayColRef.current;
    if (!scroller || !todayEl) return;
    const targetLeft = Math.max(0, todayEl.offsetLeft - TIME_COL - 120);
    if (targetLeft > scroller.clientWidth * 0.45) {
      scroller.scrollLeft = targetLeft;
    }
  }, [weekStart]);

  const hours = useMemo(() => {
    const out: number[] = [];
    for (let h = Math.floor(startMin / 60); h * 60 < endMin; h += 1) out.push(h);
    return out;
  }, [startMin, endMin]);

  const days = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + i);
        return d;
      }),
    [weekStart],
  );

  const bookedCountsByTherapy = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of appointments) {
      const tids = parseTherapyIds(a.therapyIds);
      const primary = tids[0];
      if (primary != null) map.set(primary, (map.get(primary) ?? 0) + 1);
    }
    return map;
  }, [appointments]);

  const legendGroups = useMemo(
    () => buildLegendGroups(therapyList, bookedCountsByTherapy),
    [therapyList, bookedCountsByTherapy],
  );

  const activeTherapyIdSet = useMemo(() => {
    if (!activeGroupKey) return null;
    const found = legendGroups.find((g) => g.key === activeGroupKey);
    return found ? new Set(found.therapyIds) : null;
  }, [activeGroupKey, legendGroups]);

  const gridCols = `${TIME_COL}px repeat(6, minmax(var(--day-col-min), 1fr))`;

  return (
    <div className="appt-cal-shell">
      {/* Compact filterable legend */}
      <div className="appt-cal-bar">
        <button
          type="button"
          className={`appt-cal-chip${activeGroupKey === null ? " is-active" : ""}`}
          onClick={() => setActiveGroupKey(null)}
        >
          <span>All</span>
          <span className="appt-cal-chip-count">{appointments.length}</span>
        </button>
        {legendGroups.map((g) => {
          const active = activeGroupKey === g.key;
          return (
            <button
              key={g.key}
              type="button"
              title={g.therapyNames.length > 1 ? g.therapyNames.join(", ") : g.label}
              className={`appt-cal-chip${active ? " is-active" : ""}`}
              onClick={() => setActiveGroupKey(active ? null : g.key)}
            >
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 2,
                  background: g.colourHex,
                  flexShrink: 0,
                }}
              />
              <span>{g.label}</span>
              {g.bookedCount > 0 && (
                <span className="appt-cal-chip-count">{g.bookedCount}</span>
              )}
            </button>
          );
        })}
        <span className="appt-cal-hint">Click any open slot to block time · Click a day header for treatment lanes</span>
      </div>

      <div ref={scrollRef} style={{ overflow: "auto" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: gridCols,
            minWidth: `calc(${TIME_COL}px + 6 * var(--day-col-min))`,
          }}
        >
          {/* HEADER ROW */}
          <div
            style={{
              position: "sticky",
              left: 0,
              zIndex: 7,
              background: "var(--surface-1)",
              borderRight: "1px solid var(--hairline)",
              borderBottom: "1px solid var(--hairline)",
            }}
          />
          {days.map((d, i) => {
            const dateIso = isoOf(d);
            const isToday = dateIso === todayIso;
            const dayAppts = appointments.filter((a) => a.date === dateIso);
            const bookedColours = Array.from(
              new Set(
                dayAppts
                  .map((a) => {
                    const tid = parseTherapyIds(a.therapyIds)[0];
                    return tid != null ? therapies.get(tid)?.colourHex : undefined;
                  })
                  .filter((c): c is string => Boolean(c)),
              ),
            );
            return (
              <Link
                key={`h-${i}`}
                ref={isToday ? todayColRef : undefined}
                href={`/appointments?view=day&day=${dateIso}`}
                className={`appt-cal-dayhead${isToday ? " is-today" : ""}`}
                title={`Open ${DAY_NAMES[i]} ${d.getDate()} in Day lane view`}
              >
                <div
                  style={{
                    fontSize: 10,
                    letterSpacing: "0.12em",
                    textTransform: "uppercase",
                    color: isToday ? "var(--accent-ink)" : "var(--text-tertiary)",
                    fontWeight: 600,
                  }}
                >
                  {DAY_NAMES[i]}
                </div>
                <div
                  style={{
                    fontFamily: "var(--font-heading)",
                    fontSize: 20,
                    lineHeight: 1.15,
                    color: isToday ? "var(--accent)" : "var(--text-primary)",
                  }}
                >
                  {d.getDate()}
                </div>
                <div className="appt-cal-daymeta">
                  {dayAppts.length === 0 ? (
                    <span>Open</span>
                  ) : (
                    <>
                      <span>
                        {dayAppts.length} {dayAppts.length === 1 ? "booking" : "bookings"}
                      </span>
                      {bookedColours.length > 0 && (
                        <span style={{ display: "inline-flex", gap: 3, alignItems: "center" }}>
                          {bookedColours.map((hex) => (
                            <span
                              key={hex}
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 999,
                                background: hex,
                              }}
                            />
                          ))}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </Link>
            );
          })}

          {/* BODY ROW */}
          {/* time gutter */}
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
                    fontSize: 10,
                    fontFamily: "var(--font-mono), ui-monospace, monospace",
                    color: "var(--text-tertiary)",
                    letterSpacing: "0.02em",
                  }}
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              );
            })}
          </div>

          {/* day columns */}
          {days.map((d, di) => {
            const dateIso = isoOf(d);
            const isToday = dateIso === todayIso;
            const overlay = buildDayCalendarOverlay(
              d,
              openingHours,
              blockOuts,
              startMin,
              endMin,
            );
            const { closed, openMin, closeMin, outsideHours, blocks } = overlay;
            const dayAppts = appointments.filter((a) => a.date === dateIso);
            const apptById = new Map(dayAppts.map((a) => [a.id, a]));
            const boxes = packDaySlots(
              dayAppts.map((a) => {
                const tids = parseTherapyIds(a.therapyIds);
                return {
                  id: a.id,
                  startMin: hmToMin(a.startTime),
                  endMin: hmToMin(a.endTime),
                  therapyId: tids[0] ?? null,
                };
              }),
              startMin,
              pxPerMin,
            );

            return (
              <div
                key={`d-${di}`}
                className={!closed ? "appt-cal-col-open" : undefined}
                onClick={
                  !closed
                    ? (e) => openQuickBlockAt(e, dateIso, openMin, closeMin)
                    : undefined
                }
                style={{
                  position: "relative",
                  height: bodyHeight,
                  borderLeft: "1px solid var(--hairline)",
                  background: isToday ? "color-mix(in srgb, var(--accent) 4%, transparent)" : undefined,
                }}
              >
                {/* hour bands + subtle half-hour divider */}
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

                {/* closed day */}
                {closed && (
                  <div
                    title="Closed"
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: CALENDAR_HATCH,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 10,
                      textTransform: "uppercase",
                      letterSpacing: "0.1em",
                      color: "var(--text-tertiary)",
                    }}
                  >
                    Closed
                  </div>
                )}

                {/* outside opening hours (non-interactive) */}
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

                {/* clickable block-out bands (whole clinic or scoped room/treatment) */}
                {!closed &&
                  blocks.map((slice) => {
                    const heightPx = (slice.e - slice.s) * pxPerMin;
                    const primaryColour =
                      !slice.isWholeClinic && slice.therapyIds[0] != null
                        ? therapies.get(slice.therapyIds[0])?.colourHex
                        : undefined;
                    const scopeLabel = slice.isWholeClinic
                      ? ""
                      : formatBlockScopeLabel(slice.therapyIds, therapies, groupedLanes);
                    return (
                      <button
                        key={`bk-${slice.block.id}-${slice.s}`}
                        type="button"
                        className={`appt-cal-block${slice.isWholeClinic ? "" : " is-scoped"}`}
                        title={`${slice.isWholeClinic ? "Whole clinic" : scopeLabel} · ${slice.block.reason} (${slice.block.startTime}–${slice.block.endTime}) — click to edit or remove`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditBlock(slice.block, dateIso);
                        }}
                        style={
                          {
                            top: (slice.s - startMin) * pxPerMin,
                            height: Math.max(heightPx, 20),
                            ...(primaryColour ? { "--block-colour": primaryColour } : {}),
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
                              {scopeLabel}
                            </span>
                            {heightPx >= 34 && (
                              <span className="appt-cal-block-label" style={{ opacity: 0.85 }}>
                                {slice.block.reason}
                              </span>
                            )}
                          </>
                        )}
                      </button>
                    );
                  })}

                {/* now line */}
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
                    >
                      <span
                        style={{
                          position: "absolute",
                          left: -3,
                          top: -3,
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          background: "var(--accent)",
                        }}
                      />
                    </div>
                  )}

                {/* appointments */}
                {boxes.map((box) => {
                  const a = apptById.get(box.id);
                  if (!a) return null;
                  const tids = parseTherapyIds(a.therapyIds);
                  const primaryTid = tids[0];
                  const t = primaryTid != null ? therapies.get(primaryTid) : undefined;
                  const colour = t?.colourHex ?? "#6b7280";
                  const client = clients.get(a.clientId);
                  const fullName = client
                    ? `${client.firstName} ${client.lastName}`.trim()
                    : vocab.member;
                  const label = t ? shortTherapyLabel(t.name) : "";
                  const dimmed =
                    activeTherapyIdSet != null &&
                    (primaryTid == null || !activeTherapyIdSet.has(primaryTid));
                  const narrow = box.cols >= 3 && box.colSpan === 1;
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
                      className={`appt-card${box.compact ? " is-compact" : ""}${narrow ? " is-narrow" : ""}${dimmed ? " is-dimmed" : ""}${dep.isPartial ? " is-deposit" : ""}`}
                      style={
                        {
                          "--appt-colour": colour,
                          top: box.topPx + 1,
                          height: box.heightPx,
                          left: `calc(${box.leftPct}% + 2px)`,
                          width: `calc(${box.widthPct}% - 4px)`,
                        } as CSSProperties
                      }
                    >
                      {box.compact ? (
                        <>
                          <span className="appt-card-name">{fullName}</span>
                          <span className="appt-card-meta">{fmtTime(a.startTime)}</span>
                          {dep.isPartial && (
                            <span className="appt-card-deposit">
                              {compactEur(dep.balanceDueEur)} due
                            </span>
                          )}
                          {notePreview && <FileText size={10} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                        </>
                      ) : tall ? (
                        <>
                          <span className="appt-card-name" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fullName}</span>
                            {notePreview && <FileText size={10} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                          </span>
                          <span className="appt-card-meta">
                            {fmtTime(a.startTime)}–{fmtTime(a.endTime)}
                          </span>
                          {dep.isPartial ? (
                            <span className="appt-card-deposit">
                              {narrow ? `${compactEur(dep.balanceDueEur)} due` : `Deposit · ${compactEur(dep.balanceDueEur)} due`}
                            </span>
                          ) : (
                            label && <span className="appt-card-sub">{label}</span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="appt-card-name" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fullName}</span>
                            {dep.isPartial && (
                              <span className="appt-card-deposit">
                                {compactEur(dep.balanceDueEur)} due
                              </span>
                            )}
                            {notePreview && <FileText size={10} style={{ flexShrink: 0, opacity: 0.75 }} aria-label="Has notes" />}
                          </span>
                          <span className="appt-card-meta">
                            {fmtTime(a.startTime)}
                            {label ? ` · ${label}` : ""}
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

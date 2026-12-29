"use client";

import { useEffect, useMemo, useState, useTransition, type CSSProperties, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Pencil,
  Plus,
  Repeat,
  SlidersHorizontal,
  Trash2,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Sheet, SheetContent } from "@/components/ui/Sheet";
import { Avatar } from "@/components/ui/Avatar";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { Tooltip } from "@/components/ui/Tooltip";
import { ClassRow } from "@/components/classes/ClassRow";
import { classSessionHref, dayClassRowStates, dublinHHMM } from "@/lib/classes/classRowState";
import type { TimetableMode } from "@/lib/classes/timetableUrl";
import { initialsOf } from "@/lib/utils";
import {
  DEFAULT_GYM_BOOKING_RULES,
  formatCutoffDuration,
  type GymBookingRules,
} from "@/lib/timetableRulesModel";
import {
  bookAction,
  cancelSessionAction,
  createClassAction,
  deleteSessionAction,
  markAttendanceAction,
  saveBookingRulesAction,
  unbookAction,
  updateSessionAction,
} from "@/app/timetable/actions";

// ── client-side shapes (lean subset of the server rows) ───────────────────────

interface Attendee {
  bookingId: number;
  clientId: number;
  name: string;
  status: string;
}
export interface ClientSession {
  id: number;
  scheduleId: number | null;
  date: string;
  startTime: string;
  endTime: string;
  name: string;
  description: string | null;
  category: string | null;
  color: string;
  capacity: number;
  location: string | null;
  instructor: string | null;
  staffId?: number | null;
  visibility: string;
  status: string;
  requiresCredit: boolean;
  bookingCutoffMinutes: number | null;
  cancelCutoffMinutes: number | null;
  attendees: Attendee[];
  filled: number;
}
interface ClientLite {
  id: number;
  name: string;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SWATCHES = [
  "#3b82f6", "#8b5cf6", "#ec4899", "#ef4444", "#f97316",
  "#eab308", "#22c55e", "#14b8a6", "#06b6d4", "#64748b",
];
const pad2 = (n: number) => String(n).padStart(2, "0");
function parseIso(iso: string) {
  return new Date(`${iso}T00:00:00`);
}
function dowOf(iso: string) {
  return parseIso(iso).getDay();
}
function addDaysIso(iso: string, n: number) {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function dayNum(iso: string) {
  return parseIso(iso).getDate();
}
function hm2min(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}
/** "07:00": the 24-hour clock the class rows use. */
function hourLabel(h: number) {
  return `${pad2(h)}:00`;
}
// Assign overlapping sessions in a day to side-by-side lanes.
function packLanes(list: ClientSession[]) {
  const sorted = list.slice().sort((a, b) => hm2min(a.startTime) - hm2min(b.startTime));
  const laneEnds: number[] = [];
  const packed: { s: ClientSession; lane: number }[] = [];
  for (const s of sorted) {
    const start = hm2min(s.startTime);
    const end = hm2min(s.endTime);
    let lane = laneEnds.findIndex((e) => start >= e);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    packed.push({ s, lane });
  }
  return { packed, lanes: Math.max(1, laneEnds.length) };
}
/** "30 Nov – 6 Dec"; the year only when it is not this year. */
function weekLabel(weekStart: string, today: string) {
  const a = parseIso(weekStart);
  const b = parseIso(addDaysIso(weekStart, 6));
  const mo = (d: Date) => d.toLocaleDateString("en-IE", { month: "short" });
  const yr = b.getFullYear() !== parseIso(today).getFullYear() ? ` ${b.getFullYear()}` : "";
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} – ${b.getDate()} ${mo(b)}${yr}`
    : `${a.getDate()} ${mo(a)} – ${b.getDate()} ${mo(b)}${yr}`;
}
/** "Tue 1 Dec"; the year only when it is not this year. */
function dayLabel(dayIso: string, today: string) {
  const d = parseIso(dayIso);
  const yr = d.getFullYear() !== parseIso(today).getFullYear() ? ` ${d.getFullYear()}` : "";
  return `${DOW[d.getDay()]} ${d.getDate()} ${d.toLocaleDateString("en-IE", { month: "short" })}${yr}`;
}
function initials(name: string) {
  const [a, b = ""] = name.trim().split(/\s+/);
  return initialsOf(a ?? "", b) || "?";
}

// ── main view ─────────────────────────────────────────────────────────────────

export function TimetableView({
  weekStart,
  today,
  mode,
  dayIso,
  sessions,
  clients,
  staffMembers = [],
  initialSessionId = null,
  bookingRules = DEFAULT_GYM_BOOKING_RULES,
}: {
  /** Monday of the loaded week. */
  weekStart: string;
  today: string;
  /**
   * "week" / "day" when the URL names a view (kept on every screen); "auto"
   * shows the week on wide screens and dayIso's class rows on phones. The
   * switch is CSS (.tt-wide / .tt-narrow), so a phone never flashes the week.
   */
  mode: TimetableMode;
  /** The day the day view (and the phone list) shows; inside the loaded week. */
  dayIso: string;
  sessions: ClientSession[];
  clients: ClientLite[];
  /** Active team roster so classes link via staff_id FK for clean payroll. */
  staffMembers?: ClientLite[];
  /** From ?session=<id>: open that class's booking list on arrival. */
  initialSessionId?: number | null;
  /** Tenant default booking/cancellation rules. */
  bookingRules?: GymBookingRules;
}) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [createDate, setCreateDate] = useState<string>(today);
  const [createTime, setCreateTime] = useState<string>("09:00");
  const [selectedId, setSelectedId] = useState<number | null>(initialSessionId);
  // Closing a class opened from a link drops ?session= so a reload or a
  // shared link of the page does not open it again.
  const closeSession = () => {
    setSelectedId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("session")) {
      url.searchParams.delete("session");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  };
  const [editing, setEditing] = useState<ClientSession | null>(null);

  const selected = selectedId
    ? sessions.find((s) => s.id === selectedId) ?? null
    : null;

  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)),
    [weekStart],
  );
  const byDate = useMemo(() => {
    const m = new Map<string, ClientSession[]>();
    for (const s of sessions) {
      const list = m.get(s.date) ?? [];
      list.push(s);
      m.set(s.date, list);
    }
    return m;
  }, [sessions]);

  // Tick every minute so the "next class" highlight stays current.
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // The next upcoming (not-cancelled) session in the loaded set: marked "Up next".
  const nextId = useMemo(() => {
    if (nowMs == null) return null;
    let best: number | null = null;
    let bestT = Infinity;
    for (const s of sessions) {
      if (s.status === "cancelled") continue;
      const t = new Date(`${s.date}T${s.startTime}:00`).getTime();
      if (t >= nowMs && t < bestT) {
        bestT = t;
        best = s.id;
      }
    }
    return best;
  }, [sessions, nowMs]);

  // Visible hour window: default 7am–9pm, widened to fit any session.
  const { startHour, endHour } = useMemo(() => {
    let min = 7 * 60;
    let max = 21 * 60;
    for (const s of sessions) {
      min = Math.min(min, hm2min(s.startTime));
      max = Math.max(max, hm2min(s.endTime));
    }
    return {
      startHour: Math.max(0, Math.floor(min / 60)),
      endHour: Math.min(24, Math.ceil(max / 60)),
    };
  }, [sessions]);

  // Every link names its view, so a phone that steps through weeks stays on
  // the week (no view would put it back on the day list).
  const go = (params: Record<string, string>) => {
    router.push(`/timetable?${new URLSearchParams(params).toString()}`);
  };
  const openCreate = (date: string, time = "09:00") => {
    setCreateDate(date);
    setCreateTime(time);
    setCreateOpen(true);
  };
  // A phone class row opens the class here (the sheet over the list); a
  // modified click (new tab, new window) still follows the row's link.
  const openFromRow = (id: number) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setSelectedId(id);
  };

  const weekBar = (
    <Toolbar
      view="week"
      range={weekLabel(weekStart, today)}
      onPrev={() => go({ view: "week", week: addDaysIso(weekStart, -7) })}
      onCurrent={() => go({ view: "week" })}
      onNext={() => go({ view: "week", week: addDaysIso(weekStart, 7) })}
      onDay={() => go({ view: "day", day: dayIso })}
      onWeek={() => go({ view: "week", week: weekStart })}
      onRules={() => setRulesOpen(true)}
      onAdd={() => openCreate(dayIso)}
    />
  );
  const dayBar = (
    <Toolbar
      view="day"
      range={dayLabel(dayIso, today)}
      onPrev={() => go({ view: "day", day: addDaysIso(dayIso, -1) })}
      onCurrent={() => go({ view: "day" })}
      onNext={() => go({ view: "day", day: addDaysIso(dayIso, 1) })}
      onDay={() => go({ view: "day", day: dayIso })}
      onWeek={() => go({ view: "week", week: weekStart })}
      onRules={() => setRulesOpen(true)}
      onAdd={() => openCreate(dayIso)}
    />
  );
  const grid = (days: string[]) => (
    <TimeGrid
      days={days}
      byDate={byDate}
      startHour={startHour}
      endHour={endHour}
      today={today}
      nextId={nextId}
      onSlot={(date, time) => openCreate(date, time)}
      onSession={(id) => setSelectedId(id)}
      onDayHeader={(d) => go({ view: "day", day: d })}
    />
  );
  const dayList = (
    <DayClassList
      dayIso={dayIso}
      list={byDate.get(dayIso) ?? []}
      today={today}
      nowMs={nowMs}
      onOpen={openFromRow}
    />
  );

  return (
    <>
      {mode === "week" && (
        <>
          {weekBar}
          {grid(weekDays)}
        </>
      )}
      {mode === "day" && (
        <>
          {dayBar}
          <div className="tt-wide">{grid([dayIso])}</div>
          <div className="tt-narrow">{dayList}</div>
        </>
      )}
      {mode === "auto" && (
        <>
          <div className="tt-wide">
            {weekBar}
            {grid(weekDays)}
          </div>
          <div className="tt-narrow">
            {dayBar}
            {dayList}
          </div>
        </>
      )}

      <CreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        date={createDate}
        initialStart={createTime}
        weekStart={weekStart}
        bookingRules={bookingRules}
        staffMembers={staffMembers}
        onCreated={() => {
          setCreateOpen(false);
          router.refresh();
        }}
      />

      <BookingRulesDialog
        open={rulesOpen}
        rules={bookingRules}
        onClose={() => setRulesOpen(false)}
        onSaved={() => {
          setRulesOpen(false);
          router.refresh();
        }}
      />

      <SessionSheet
        session={selected}
        clients={clients}
        onClose={closeSession}
        onChanged={() => router.refresh()}
        onEdit={(s) => setEditing(s)}
      />

      <EditSessionDialog
        session={editing}
        bookingRules={bookingRules}
        staffMembers={staffMembers}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          router.refresh();
        }}
      />
    </>
  );
}

// ── toolbar: one row (title, previous / current / next, range, Day/Week, Add class) ──

function Toolbar({
  view,
  range,
  onPrev,
  onCurrent,
  onNext,
  onDay,
  onWeek,
  onRules,
  onAdd,
}: {
  view: "week" | "day";
  range: string;
  onPrev: () => void;
  onCurrent: () => void;
  onNext: () => void;
  onDay: () => void;
  onWeek: () => void;
  onRules: () => void;
  onAdd: () => void;
}) {
  const unit = view === "day" ? "day" : "week";
  return (
    <div className="tt-bar">
      <h1 className="dash-title tt-title">Timetable</h1>
      <div className="tt-nav">
        <Button variant="outline" size="icon" aria-label={`Previous ${unit}`} onClick={onPrev}>
          <ChevronLeft size={16} />
        </Button>
        <Button variant="outline" onClick={onCurrent}>
          {view === "day" ? "Today" : "This week"}
        </Button>
        <Button variant="outline" size="icon" aria-label={`Next ${unit}`} onClick={onNext}>
          <ChevronRight size={16} />
        </Button>
      </div>
      <span className="tt-range">{range}</span>
      <span className="tt-spacer" aria-hidden />
      <div className="tt-seg" role="group" aria-label="View">
        <button type="button" aria-pressed={view === "day"} onClick={view === "day" ? undefined : onDay}>
          Day
        </button>
        <button type="button" aria-pressed={view === "week"} onClick={view === "week" ? undefined : onWeek}>
          Week
        </button>
      </div>
      <Button variant="outline" onClick={onRules}>
        <SlidersHorizontal size={14} />
        Booking rules
      </Button>
      <Button className="tt-add" onClick={onAdd}>
        <Plus size={15} />
        Add class
      </Button>
    </div>
  );
}

// ── phone day list: the Dashboard's class rows ──────────────────────────────────

function DayClassList({
  dayIso,
  list,
  today,
  nowMs,
  onOpen,
}: {
  dayIso: string;
  list: ClientSession[];
  today: string;
  nowMs: number | null;
  onOpen: (id: number) => (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  if (list.length === 0) return <p className="bare-quiet">No classes on this day.</p>;
  const sorted = list.slice().sort((a, b) => hm2min(a.startTime) - hm2min(b.startTime));
  const states = dayClassRowStates(
    sorted.map((s) => ({ id: s.id, time: s.startTime, endTime: s.endTime, cancelled: s.status === "cancelled" })),
    dayIso,
    today,
    nowMs == null ? null : dublinHHMM(new Date(nowMs)),
  );
  return (
    <div className="tt-daylist">
      {sorted.map((s) => (
        <ClassRow
          key={s.id}
          time={s.startTime}
          name={s.status === "cancelled" ? `${s.name} (cancelled)` : s.name}
          instructor={s.instructor}
          booked={s.filled}
          capacity={s.capacity}
          state={states.get(s.id) ?? "upcoming"}
          href={classSessionHref(dayIso, s.id)}
          onClick={onOpen(s.id)}
        />
      ))}
    </div>
  );
}

// ── time-axis grid (elastic rows: a taller card grows its slot everywhere) ────

const SLOT_MIN = 15; // minutes per grid row
const SLOT_PX = 23; // min pixels per row → ~92px/hour, grows with content
const SLOTS_PER_HOUR = 60 / SLOT_MIN;

function TimeGrid({
  days,
  byDate,
  startHour,
  endHour,
  today,
  nextId,
  onSlot,
  onSession,
  onDayHeader,
}: {
  days: string[];
  byDate: Map<string, ClientSession[]>;
  startHour: number;
  endHour: number;
  today: string;
  nextId: number | null;
  onSlot: (date: string, time: string) => void;
  onSession: (id: number) => void;
  onDayHeader: (date: string) => void;
}) {
  const n = days.length;
  const dayStart = startHour * 60;
  const totalSlots = ((endHour - startHour) * 60) / SLOT_MIN;
  const hours = useMemo(() => {
    const arr: number[] = [];
    for (let h = startHour; h < endHour; h++) arr.push(h);
    return arr;
  }, [startHour, endHour]);

  // body slot i (0-based) sits on grid-row line (i + 2); row 1 is the header.
  const slotOf = (min: number) => Math.round((min - dayStart) / SLOT_MIN);

  // The grid scrolls sideways inside its own box (.tt-scroll); the hour
  // column stays in view while it does.
  return (
    <div className="tt-scroll">
      <div
        className="tt-grid"
        style={{
          gridTemplateColumns: `56px repeat(${n}, minmax(var(--day-col-min), 1fr))`,
          gridTemplateRows: `auto repeat(${totalSlots}, minmax(${SLOT_PX}px, auto))`,
          minWidth: n > 1 ? `calc(56px + ${n} * var(--day-col-min))` : 360,
        }}
      >
        {/* header row */}
        <div className="tt-corner" style={{ gridColumn: 1, gridRow: 1 }} />
        {days.map((d, i) => {
          const isToday = d === today;
          return (
            <button
              key={`h-${d}`}
              type="button"
              className="tt-dayhead"
              onClick={() => onDayHeader(d)}
              aria-label={`Open ${parseIso(d).toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })}`}
              style={{ gridColumn: i + 2, gridRow: 1 }}
            >
              <span>{DOW[dowOf(d)]}</span>
              <span className="tt-dayhead__num">
                {dayNum(d)}
                {isToday && <span className="tt-dayhead__tag">Today</span>}
              </span>
            </button>
          );
        })}

        {/* hour labels (gutter) */}
        {hours.map((h) => (
          <div
            key={`g-${h}`}
            className={`tt-hour${h === startHour ? " is-first" : ""}`}
            style={{ gridColumn: 1, gridRow: `${slotOf(h * 60) + 2} / span ${SLOTS_PER_HOUR}` }}
          >
            {hourLabel(h)}
          </div>
        ))}

        {/* empty hour cells: grid lines + click-to-add */}
        {days.map((d, di) =>
          hours.map((h) => (
            <button
              key={`bg-${d}-${h}`}
              type="button"
              className={`tt-slot${h === startHour ? " is-first" : ""}`}
              onClick={() => onSlot(d, `${pad2(h)}:00`)}
              title={`Add a class at ${hourLabel(h)}`}
              aria-label={`Add a class on ${d} at ${hourLabel(h)}`}
              style={{ gridColumn: di + 2, gridRow: `${slotOf(h * 60) + 2} / span ${SLOTS_PER_HOUR}` }}
            />
          )),
        )}

        {/* session cards: placed by time span; content grows the row */}
        {days.map((d, di) => {
          const { packed, lanes } = packLanes(byDate.get(d) ?? []);
          return packed.map(({ s, lane }) => {
            const startSlot = slotOf(hm2min(s.startTime));
            const endSlot = Math.max(
              startSlot + 1,
              Math.ceil((hm2min(s.endTime) - dayStart) / SLOT_MIN),
            );
            const wLane = 100 / lanes;
            return (
              <div
                key={s.id}
                style={{
                  gridColumn: di + 2,
                  gridRow: `${startSlot + 2} / ${endSlot + 2}`,
                  marginLeft: `${wLane * lane}%`,
                  width: `calc(${wLane}% - 4px)`,
                  padding: 2,
                  zIndex: 2,
                  display: "flex",
                  minHeight: 0,
                }}
              >
                <SessionCard s={s} isNext={s.id === nextId} onClick={() => onSession(s.id)} />
              </div>
            );
          });
        })}
      </div>
    </div>
  );
}

/**
 * One class in the grid, laid out the same way every time: name (bold,
 * ellipsis) with booked/capacity in the top-right corner, the instructor
 * underneath. A full class's count is bold. The class colour is the thin
 * left edge only. Styles: `.tt-sess` in globals.css.
 */
function SessionCard({
  s,
  isNext = false,
  onClick,
}: {
  s: ClientSession;
  isNext?: boolean;
  onClick: () => void;
}) {
  const full = s.capacity > 0 && s.filled >= s.capacity;
  const cancelled = s.status === "cancelled";
  const who = s.instructor?.trim() || "No instructor";
  const cls = ["tt-sess", full && "is-full", cancelled && "is-cancelled", isNext && "is-next"].filter(Boolean).join(" ");
  const label = `${s.startTime} to ${s.endTime} ${s.name}, ${who}, ${s.filled} of ${s.capacity} booked${full ? ", full" : ""}${cancelled ? ", cancelled" : ""}`;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cls}
      aria-label={label}
      title={`${s.startTime}–${s.endTime}${s.location ? ` · ${s.location}` : ""}`}
      style={{ ["--tt-class" as string]: s.color } as CSSProperties}
    >
      <span className="tt-sess__name">{s.name}</span>
      <span className="tt-sess__count">
        {s.filled}/{s.capacity}
      </span>
      <span className="tt-sess__who">{cancelled ? "Cancelled" : who}</span>
      {isNext && !cancelled && <span className="tt-sess__tag">Up next</span>}
    </button>
  );
}

// ── create dialog ─────────────────────────────────────────────────────────────

function CreateDialog({
  open,
  onClose,
  date,
  initialStart,
  weekStart,
  bookingRules,
  staffMembers,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  date: string;
  initialStart: string;
  weekStart: string;
  bookingRules: GymBookingRules;
  staffMembers: ClientLite[];
  onCreated: () => void;
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [theDate, setTheDate] = useState(date);
  const [startTime, setStartTime] = useState(initialStart);
  const [durationMin, setDurationMin] = useState(60);
  const [capacity, setCapacity] = useState(12);
  const [location, setLocation] = useState("");
  const [instructor, setInstructor] = useState("");
  const [staffId, setStaffId] = useState<number | null>(null);
  const [visibility, setVisibility] = useState("public");
  const [color, setColor] = useState(SWATCHES[0]);
  const [repeat, setRepeat] = useState(false);
  const [days, setDays] = useState<number[]>([]);
  const [endDate, setEndDate] = useState("");
  const [requiresCredit, setRequiresCredit] = useState(true);
  const [bookingCutoffInput, setBookingCutoffInput] = useState("");
  const [cancelCutoffInput, setCancelCutoffInput] = useState("");

  // Re-seed the form each time the dialog is opened from a specific slot.
  const seedKey = `${date}T${initialStart}`;
  const [seededFor, setSeededFor] = useState(seedKey);
  if (open && seededFor !== seedKey) {
    setSeededFor(seedKey);
    setTheDate(date);
    setStartTime(initialStart);
    setDays([dowOf(date)]);
  }

  const toggleDay = (d: number) =>
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));

  const submit = () => {
    if (!name.trim()) {
      toast.error("Give the session a name.");
      return;
    }
    const bookingCutoffMinutes =
      bookingCutoffInput.trim() === "" ? null : Number(bookingCutoffInput.trim());
    const cancelCutoffMinutes =
      cancelCutoffInput.trim() === "" ? null : Number(cancelCutoffInput.trim());
    if (
      (bookingCutoffMinutes !== null && (!Number.isFinite(bookingCutoffMinutes) || bookingCutoffMinutes < 0 || bookingCutoffMinutes > 2880)) ||
      (cancelCutoffMinutes !== null && (!Number.isFinite(cancelCutoffMinutes) || cancelCutoffMinutes < 0 || cancelCutoffMinutes > 2880))
    ) {
      toast.error("Cutoffs must be between 0 and 2880 minutes.");
      return;
    }
    start(async () => {
      const res = await createClassAction({
        name,
        category: category || null,
        description: description || null,
        color,
        capacity,
        location: location || null,
        instructor: instructor || null,
        staffId,
        visibility,
        requiresCredit,
        bookingCutoffMinutes,
        cancelCutoffMinutes,
        startTime,
        durationMin,
        repeat,
        date: theDate,
        startDate: theDate,
        daysOfWeek: repeat ? (days.length ? days : [dowOf(theDate)]) : undefined,
        endDate: repeat && endDate ? endDate : null,
        weekStart,
      });
      if (res.ok) {
        toast.success(repeat ? "Recurring class created." : "Session created.");
        setName("");
        setDescription("");
        setCategory("");
        setRequiresCredit(true);
        setBookingCutoffInput("");
        setCancelCutoffInput("");
        onCreated();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Add class" width={620}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <Label htmlFor="ts-name" srOnly>Session name</Label>
            <Input
              id="ts-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Session name"
              autoFocus
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="ts-date">Date</Label>
              <Input id="ts-date" type="date" value={theDate} onChange={(e) => setTheDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="ts-start">Start</Label>
              <Input id="ts-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="ts-dur">Duration (min)</Label>
              <Input
                id="ts-dur"
                type="number"
                min={5}
                step={5}
                value={durationMin}
                onChange={(e) => setDurationMin(Number(e.target.value))}
              />
            </div>
          </div>

          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={repeat}
                onChange={(e) => {
                  setRepeat(e.target.checked);
                  if (e.target.checked && days.length === 0) setDays([dowOf(theDate)]);
                }}
              />
              <span style={{ fontSize: 13, color: "var(--text-primary)" }}>Repeat weekly</span>
            </label>
            {repeat && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[1, 2, 3, 4, 5, 6, 0].map((i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleDay(i)}
                      style={{
                        width: 40,
                        height: 34,
                        borderRadius: "var(--radius)",
                        border: "1px solid var(--hairline)",
                        background: days.includes(i) ? "var(--accent)" : "transparent",
                        color: days.includes(i) ? "#fff" : "var(--text-secondary)",
                        fontSize: 11,
                        cursor: "pointer",
                        fontFamily: "var(--font-mono), monospace",
                      }}
                    >
                      {DOW[i].slice(0, 2)}
                    </button>
                  ))}
                </div>
                <div style={{ marginTop: 12, maxWidth: 220 }}>
                  <Label htmlFor="ts-end">Ends (optional)</Label>
                  <Input id="ts-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="ts-cap">Capacity (clients)</Label>
              <Input id="ts-cap" type="number" min={1} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
            </div>
            <div>
              <Label htmlFor="ts-cat" srOnly>Category</Label>
              <Input id="ts-cat" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
            </div>
            <div>
              <Label htmlFor="ts-loc" srOnly>Location</Label>
              <Input id="ts-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" />
            </div>
            <div>
              <Label htmlFor="ts-inst" srOnly>Instructor</Label>
              {staffMembers.length > 0 ? (
                <select
                  id="ts-inst"
                  value={staffId != null ? String(staffId) : ""}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    const picked = staffMembers.find((m) => m.id === id) ?? null;
                    setStaffId(picked ? picked.id : null);
                    setInstructor(picked ? picked.name : "");
                  }}
                  style={selectStyle}
                >
                  <option value="">Coach / instructor (optional)</option>
                  {staffMembers.map((m) => (
                    <option key={m.id} value={String(m.id)}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input id="ts-inst" value={instructor} onChange={(e) => setInstructor(e.target.value)} placeholder="Instructor" />
              )}
            </div>
          </div>

          <div>
            <Label>Colour</Label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  onClick={() => setColor(c)}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: "50%",
                    background: c,
                    border: color === c ? "2px solid var(--text-primary)" : "2px solid transparent",
                    outline: color === c ? "1px solid var(--text-primary)" : "none",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>
          </div>

          <div style={{ maxWidth: 300 }}>
            <Label htmlFor="ts-vis">Visibility</Label>
            <select id="ts-vis" value={visibility} onChange={(e) => setVisibility(e.target.value)} style={selectStyle}>
              <option value="public">Public — anyone can book</option>
              <option value="clients">All clients</option>
              <option value="private">Just me (internal)</option>
            </select>
          </div>

          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={requiresCredit}
                onChange={(e) => setRequiresCredit(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>
                <span style={{ display: "block", fontSize: 13, color: "var(--text-primary)", fontWeight: 500 }}>
                  Requires session credit
                </span>
                <span style={{ display: "block", fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                  Turn off for free member classes such as mobility or fitness testing.
                </span>
              </span>
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <Label htmlFor="ts-book-cutoff">Booking cutoff (minutes, optional)</Label>
                <Input
                  id="ts-book-cutoff"
                  type="number"
                  min={0}
                  max={2880}
                  value={bookingCutoffInput}
                  onChange={(e) => setBookingCutoffInput(e.target.value)}
                  placeholder={
                    bookingRules.bookingCutoffEnabled
                      ? `Default (${bookingRules.defaultBookingCutoffMinutes} min)`
                      : "Default (off)"
                  }
                />
              </div>
              <div>
                <Label htmlFor="ts-cancel-cutoff">Cancel cutoff (minutes, optional)</Label>
                <Input
                  id="ts-cancel-cutoff"
                  type="number"
                  min={0}
                  max={2880}
                  value={cancelCutoffInput}
                  onChange={(e) => setCancelCutoffInput(e.target.value)}
                  placeholder={
                    bookingRules.cancelCutoffEnabled
                      ? `Default (${bookingRules.defaultCancelCutoffMinutes} min)`
                      : "Default (off)"
                  }
                />
              </div>
            </div>
          </div>

          <div>
            <Label htmlFor="ts-desc" srOnly>Description</Label>
            <Textarea
              id="ts-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Description"
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? "Saving…" : repeat ? "Create class" : "Create session"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── session detail slide-over (booking + attendance) ──────────────────────────

function SessionSheet({
  session,
  clients,
  onClose,
  onChanged,
  onEdit,
}: {
  session: ClientSession | null;
  clients: ClientLite[];
  onClose: () => void;
  onChanged: () => void;
  onEdit: (s: ClientSession) => void;
}) {
  const [pending, start] = useTransition();
  const [q, setQ] = useState("");

  const bookedIds = useMemo(
    () => new Set((session?.attendees ?? []).map((a) => a.clientId)),
    [session],
  );
  const matches = useMemo(() => {
    const query = q.trim().toLowerCase();
    return clients
      .filter((c) => !bookedIds.has(c.id))
      .filter((c) => (query ? c.name.toLowerCase().includes(query) : true))
      .slice(0, 8);
  }, [q, clients, bookedIds]);

  if (!session) return null;
  const full = session.filled >= session.capacity;
  const cancelled = session.status === "cancelled";
  const recurring = session.scheduleId != null;

  const book = (clientId: number) =>
    start(async () => {
      const res = await bookAction(session.id, clientId);
      if (res.ok) {
        setQ("");
        onChanged();
      } else {
        toast.error(res.error);
      }
    });
  const unbook = (clientId: number) =>
    start(async () => {
      await unbookAction(session.id, clientId);
      onChanged();
    });
  const toggleAttended = (bookingId: number, attended: boolean) =>
    start(async () => {
      await markAttendanceAction(bookingId, attended ? "booked" : "attended");
      onChanged();
    });
  const toggleCancel = () =>
    start(async () => {
      await cancelSessionAction(session.id, !cancelled);
      onChanged();
    });
  const remove = () =>
    start(async () => {
      await deleteSessionAction(session.id);
      onClose();
      onChanged();
    });

  return (
    <Sheet open={!!session} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Session details" width={460}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* summary */}
          <div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 3,
                  background: session.color,
                  marginTop: 7,
                  flexShrink: 0,
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h2
                    style={{
                      margin: 0,
                      fontFamily: "var(--font-heading), sans-serif",
                      fontSize: 22,
                      textTransform: "uppercase",
                      lineHeight: 1.1,
                    }}
                  >
                    {session.name}
                  </h2>
                  {recurring && (
                    <span style={chip}>
                      <Repeat size={11} /> Repeats
                    </span>
                  )}
                  {!session.requiresCredit && <span style={chip}>Free class</span>}
                  {cancelled && <span style={{ ...chip, color: "var(--accent-ink)" }}>Cancelled</span>}
                </div>
                <div
                  style={{
                    marginTop: 6,
                    fontSize: 13,
                    color: "var(--text-secondary)",
                    fontFamily: "var(--font-mono), monospace",
                  }}
                >
                  {parseIso(session.date).toLocaleDateString("en-IE", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}{" "}
                  · {session.startTime}–{session.endTime}
                </div>
              </div>
            </div>

            {(session.location || session.instructor || session.category) && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 14,
                  marginTop: 12,
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                }}
              >
                {session.location && (
                  <span style={metaRow}>
                    <MapPin size={13} />
                    {session.location}
                  </span>
                )}
                {session.instructor && (
                  <span style={metaRow}>
                    <User size={13} />
                    {session.instructor}
                  </span>
                )}
                {session.category && <span style={chip}>{session.category}</span>}
              </div>
            )}

            <div
              style={{
                marginTop: 12,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 12px",
                borderRadius: "var(--radius)",
                background: "var(--surface-2)",
              }}
            >
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Spaces filled</span>
              <span
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  fontSize: 14,
                  color: full ? "var(--accent-ink)" : "var(--text-primary)",
                }}
              >
                {session.filled}/{session.capacity}
                {full ? " · Full" : ""}
              </span>
            </div>

            {(session.bookingCutoffMinutes != null || session.cancelCutoffMinutes != null) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {session.bookingCutoffMinutes != null && (
                  <span style={chip}>
                    Booking cutoff: {formatCutoffDuration(session.bookingCutoffMinutes)}
                  </span>
                )}
                {session.cancelCutoffMinutes != null && (
                  <span style={chip}>
                    Cancel cutoff: {formatCutoffDuration(session.cancelCutoffMinutes)}
                  </span>
                )}
              </div>
            )}

            {session.description && (
              <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: "12px 0 0" }}>
                {session.description}
              </p>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 14, alignItems: "center" }}>
              <Button size="sm" onClick={() => onEdit(session)}>
                <Pencil size={13} /> Edit
              </Button>
              <Button size="sm" variant="outline" onClick={toggleCancel} disabled={pending}>
                {cancelled ? "Restore" : "Cancel"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={remove}
                disabled={pending}
                aria-label="Delete session"
                style={{ marginLeft: "auto" }}
              >
                <Trash2 size={14} />
              </Button>
            </div>
          </div>

          <div style={{ height: 1, background: "var(--hairline)" }} />

          {/* bookings */}
          <div>
            <h3 style={{ ...sectionH, marginBottom: 10 }}>
              Bookings <span style={{ color: "var(--text-tertiary)" }}>({session.filled})</span>
            </h3>

            {!cancelled && (
              <div style={{ marginBottom: 10 }}>
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={full ? "Session is full" : "Search a client to book in…"}
                  disabled={full || pending}
                />
                {q.trim() && matches.length > 0 && (
                  <div style={dropdown}>
                    {matches.map((c) => (
                      <button key={c.id} onClick={() => book(c.id)} disabled={pending} style={dropdownItem}>
                        <Avatar initials={initials(c.name)} size={26} />
                        <span style={{ fontSize: 13 }}>{c.name}</span>
                        <UserPlus size={14} style={{ marginLeft: "auto", color: "var(--text-tertiary)" }} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {session.attendees.length === 0 && (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)", padding: "6px 0" }}>
                  No one booked in yet.
                </div>
              )}
              {session.attendees.map((a) => {
                const attended = a.status === "attended";
                return (
                  <div key={a.bookingId} style={rosterRow}>
                    <Avatar initials={initials(a.name)} size={30} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {a.name}
                      </div>
                      {attended && (
                        <div style={{ marginTop: 2 }}>
                          <Badge tone="green">Attended</Badge>
                        </div>
                      )}
                    </div>
                    <Tooltip label={attended ? "Mark not attended" : "Mark attended"}>
                      <button
                        onClick={() => toggleAttended(a.bookingId, attended)}
                        disabled={pending}
                        aria-label="Toggle attendance"
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: "50%",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          border: attended ? "1px solid #22c55e" : "1px solid var(--hairline)",
                          background: attended ? "#22c55e" : "transparent",
                          color: attended ? "#04140a" : "var(--text-tertiary)",
                        }}
                      >
                        <Check size={15} />
                      </button>
                    </Tooltip>
                    <button
                      onClick={() => unbook(a.clientId)}
                      disabled={pending}
                      aria-label={`Remove ${a.name}`}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "var(--text-tertiary)",
                        cursor: "pointer",
                        display: "inline-flex",
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── edit a single occurrence ──────────────────────────────────────────────────

function EditSessionDialog({
  session,
  bookingRules,
  staffMembers,
  onClose,
  onSaved,
}: {
  session: ClientSession | null;
  bookingRules: GymBookingRules;
  staffMembers: ClientLite[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [theDate, setTheDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [durationMin, setDurationMin] = useState(60);
  const [capacity, setCapacity] = useState(12);
  const [location, setLocation] = useState("");
  const [instructor, setInstructor] = useState("");
  const [staffId, setStaffId] = useState<number | null>(null);
  const [visibility, setVisibility] = useState("public");
  const [color, setColor] = useState(SWATCHES[0]);
  const [requiresCredit, setRequiresCredit] = useState(true);
  const [bookingCutoffInput, setBookingCutoffInput] = useState("");
  const [cancelCutoffInput, setCancelCutoffInput] = useState("");

  const [seededId, setSeededId] = useState<number | null>(null);
  if (!session && seededId !== null) {
    setSeededId(null);
  }
  if (session && seededId !== session.id) {
    setSeededId(session.id);
    setName(session.name);
    setCategory(session.category ?? "");
    setDescription(session.description ?? "");
    setTheDate(session.date);
    setStartTime(session.startTime);
    setDurationMin(Math.max(5, hm2min(session.endTime) - hm2min(session.startTime)));
    setCapacity(session.capacity);
    setLocation(session.location ?? "");
    setInstructor(session.instructor ?? "");
    setStaffId(
      session.staffId ??
        staffMembers.find((m) => m.name.trim().toLowerCase() === (session.instructor ?? "").trim().toLowerCase())?.id ??
        null,
    );
    setVisibility(session.visibility);
    setColor(session.color);
    setRequiresCredit(session.requiresCredit);
    setBookingCutoffInput(session.bookingCutoffMinutes == null ? "" : String(session.bookingCutoffMinutes));
    setCancelCutoffInput(session.cancelCutoffMinutes == null ? "" : String(session.cancelCutoffMinutes));
  }

  if (!session) return null;

  const submit = () => {
    if (!name.trim()) {
      toast.error("Give the session a name.");
      return;
    }
    const bookingCutoffMinutes =
      bookingCutoffInput.trim() === "" ? null : Number(bookingCutoffInput.trim());
    const cancelCutoffMinutes =
      cancelCutoffInput.trim() === "" ? null : Number(cancelCutoffInput.trim());
    if (
      (bookingCutoffMinutes !== null && (!Number.isFinite(bookingCutoffMinutes) || bookingCutoffMinutes < 0 || bookingCutoffMinutes > 2880)) ||
      (cancelCutoffMinutes !== null && (!Number.isFinite(cancelCutoffMinutes) || cancelCutoffMinutes < 0 || cancelCutoffMinutes > 2880))
    ) {
      toast.error("Cutoffs must be between 0 and 2880 minutes.");
      return;
    }
    start(async () => {
      const res = await updateSessionAction(session.id, {
        name,
        category: category || null,
        description: description || null,
        color,
        capacity,
        location: location || null,
        instructor: instructor || null,
        staffId,
        visibility,
        requiresCredit,
        bookingCutoffMinutes,
        cancelCutoffMinutes,
        date: theDate,
        startTime,
        durationMin,
      });
      if (res.ok) {
        toast.success("Session updated.");
        onSaved();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <Dialog open={!!session} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Edit session" width={560}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <Label htmlFor="es-name" srOnly>Session name</Label>
            <Input id="es-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Session name" autoFocus />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="es-date">Date</Label>
              <Input id="es-date" type="date" value={theDate} onChange={(e) => setTheDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="es-start">Start</Label>
              <Input id="es-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="es-dur">Duration (min)</Label>
              <Input
                id="es-dur"
                type="number"
                min={5}
                step={5}
                value={durationMin}
                onChange={(e) => setDurationMin(Number(e.target.value))}
              />
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="es-cap">Capacity</Label>
              <Input id="es-cap" type="number" min={1} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
            </div>
            <div>
              <Label htmlFor="es-cat" srOnly>Category</Label>
              <Input id="es-cat" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
            </div>
            <div>
              <Label htmlFor="es-loc" srOnly>Location</Label>
              <Input id="es-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" />
            </div>
            <div>
              <Label htmlFor="es-inst" srOnly>Instructor</Label>
              {staffMembers.length > 0 ? (
                <select
                  id="es-inst"
                  value={staffId != null ? String(staffId) : instructor ? "__custom__" : ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__custom__") return;
                    const id = Number(val);
                    const picked = staffMembers.find((m) => m.id === id) ?? null;
                    setStaffId(picked ? picked.id : null);
                    setInstructor(picked ? picked.name : "");
                  }}
                  style={selectStyle}
                >
                  <option value="">Coach / instructor (optional)</option>
                  {staffId == null && instructor && (
                    <option value="__custom__">{instructor} (unlinked)</option>
                  )}
                  {staffMembers.map((m) => (
                    <option key={m.id} value={String(m.id)}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input id="es-inst" value={instructor} onChange={(e) => setInstructor(e.target.value)} placeholder="Instructor" />
              )}
            </div>
          </div>
          <div>
            <Label>Colour</Label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  onClick={() => setColor(c)}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: "50%",
                    background: c,
                    border: color === c ? "2px solid var(--text-primary)" : "2px solid transparent",
                    outline: color === c ? "1px solid var(--text-primary)" : "none",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>
          </div>
          <div style={{ maxWidth: 300 }}>
            <Label htmlFor="es-vis">Visibility</Label>
            <select id="es-vis" value={visibility} onChange={(e) => setVisibility(e.target.value)} style={selectStyle}>
              <option value="public">Public — anyone can book</option>
              <option value="clients">All clients</option>
              <option value="private">Just me (internal)</option>
            </select>
          </div>
          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={requiresCredit}
                onChange={(e) => setRequiresCredit(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>
                <span style={{ display: "block", fontSize: 13, color: "var(--text-primary)", fontWeight: 500 }}>
                  Requires session credit
                </span>
                <span style={{ display: "block", fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                  Turn off for free member classes such as mobility or fitness testing.
                </span>
              </span>
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <Label htmlFor="es-book-cutoff">Booking cutoff (minutes, optional)</Label>
                <Input
                  id="es-book-cutoff"
                  type="number"
                  min={0}
                  max={2880}
                  value={bookingCutoffInput}
                  onChange={(e) => setBookingCutoffInput(e.target.value)}
                  placeholder={
                    bookingRules.bookingCutoffEnabled
                      ? `Default (${bookingRules.defaultBookingCutoffMinutes} min)`
                      : "Default (off)"
                  }
                />
              </div>
              <div>
                <Label htmlFor="es-cancel-cutoff">Cancel cutoff (minutes, optional)</Label>
                <Input
                  id="es-cancel-cutoff"
                  type="number"
                  min={0}
                  max={2880}
                  value={cancelCutoffInput}
                  onChange={(e) => setCancelCutoffInput(e.target.value)}
                  placeholder={
                    bookingRules.cancelCutoffEnabled
                      ? `Default (${bookingRules.defaultCancelCutoffMinutes} min)`
                      : "Default (off)"
                  }
                />
              </div>
            </div>
          </div>
          <div>
            <Label htmlFor="es-desc" srOnly>Description</Label>
            <Textarea id="es-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Description" />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── tenant booking rules dialog ───────────────────────────────────────────────

function BookingRulesDialog({
  open,
  rules,
  onClose,
  onSaved,
}: {
  open: boolean;
  rules: GymBookingRules;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, start] = useTransition();
  const [windowEnabled, setWindowEnabled] = useState(rules.bookingWindowEnabled);
  const [windowDays, setWindowDays] = useState(rules.bookingWindowDays);
  const [bookingCutoffEnabled, setBookingCutoffEnabled] = useState(rules.bookingCutoffEnabled);
  const [bookingHours, setBookingHours] = useState(Math.floor(rules.defaultBookingCutoffMinutes / 60));
  const [bookingMins, setBookingMins] = useState(rules.defaultBookingCutoffMinutes % 60);
  const [cancelCutoffEnabled, setCancelCutoffEnabled] = useState(rules.cancelCutoffEnabled);
  const [cancelHours, setCancelHours] = useState(Math.floor(rules.defaultCancelCutoffMinutes / 60));
  const [cancelMins, setCancelMins] = useState(rules.defaultCancelCutoffMinutes % 60);
  const [noShowFeeEur, setNoShowFeeEur] = useState((rules.noShowFeeCents / 100).toFixed(2));

  const [wasOpen, setWasOpen] = useState(false);
  if (open && !wasOpen) {
    setWasOpen(true);
    setWindowEnabled(rules.bookingWindowEnabled);
    setWindowDays(rules.bookingWindowDays);
    setBookingCutoffEnabled(rules.bookingCutoffEnabled);
    setBookingHours(Math.floor(rules.defaultBookingCutoffMinutes / 60));
    setBookingMins(rules.defaultBookingCutoffMinutes % 60);
    setCancelCutoffEnabled(rules.cancelCutoffEnabled);
    setCancelHours(Math.floor(rules.defaultCancelCutoffMinutes / 60));
    setCancelMins(rules.defaultCancelCutoffMinutes % 60);
    setNoShowFeeEur((rules.noShowFeeCents / 100).toFixed(2));
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }

  const totalBookingMinutes = Math.max(0, Math.min(2880, Math.round(bookingHours * 60 + bookingMins)));
  const totalCancelMinutes = Math.max(0, Math.min(2880, Math.round(cancelHours * 60 + cancelMins)));

  const submit = () => {
    const parsedEur = Number(noShowFeeEur);
    if (!Number.isFinite(parsedEur) || parsedEur < 0 || parsedEur > 500) {
      toast.error("No-show fee must be between €0 and €500.");
      return;
    }
    if (!Number.isFinite(windowDays) || windowDays < 1 || windowDays > 365) {
      toast.error("Booking window must be between 1 and 365 days.");
      return;
    }
    start(async () => {
      const res = await saveBookingRulesAction({
        bookingWindowEnabled: windowEnabled,
        bookingWindowDays: Math.round(windowDays),
        bookingCutoffEnabled,
        defaultBookingCutoffMinutes: totalBookingMinutes,
        cancelCutoffEnabled,
        defaultCancelCutoffMinutes: totalCancelMinutes,
        noShowFeeCents: Math.round(parsedEur * 100),
      });
      if (res.ok) {
        toast.success("Booking rules saved.");
        onSaved();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Booking rules" width={540}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={windowEnabled}
                onChange={(e) => setWindowEnabled(e.target.checked)}
              />
              <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
                Limit how far in advance members can book
              </span>
            </label>
            {windowEnabled && (
              <div style={{ maxWidth: 220 }}>
                <Label htmlFor="br-window-days">Booking window (days)</Label>
                <Input
                  id="br-window-days"
                  type="number"
                  min={1}
                  max={365}
                  value={windowDays}
                  onChange={(e) => setWindowDays(Number(e.target.value))}
                />
              </div>
            )}
          </div>

          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={bookingCutoffEnabled}
                onChange={(e) => setBookingCutoffEnabled(e.target.checked)}
              />
              <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
                Default booking cutoff before class starts
              </span>
            </label>
            {bookingCutoffEnabled && (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, maxWidth: 320 }}>
                  <div>
                    <Label htmlFor="br-book-h">Hours</Label>
                    <Input
                      id="br-book-h"
                      type="number"
                      min={0}
                      max={48}
                      value={bookingHours}
                      onChange={(e) => setBookingHours(Math.max(0, Number(e.target.value)))}
                    />
                  </div>
                  <div>
                    <Label htmlFor="br-book-m">Minutes</Label>
                    <Input
                      id="br-book-m"
                      type="number"
                      min={0}
                      max={59}
                      value={bookingMins}
                      onChange={(e) => setBookingMins(Math.max(0, Math.min(59, Number(e.target.value))))}
                    />
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                  {totalBookingMinutes > 0
                    ? `Booking closes ${formatCutoffDuration(totalBookingMinutes)} before class starts unless overridden on a class.`
                    : "Members can book right up until class start."}
                </div>
              </>
            )}
          </div>

          <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cancelCutoffEnabled}
                onChange={(e) => setCancelCutoffEnabled(e.target.checked)}
              />
              <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
                Default cancel cutoff before class starts
              </span>
            </label>
            {cancelCutoffEnabled && (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, maxWidth: 320 }}>
                  <div>
                    <Label htmlFor="br-cancel-h">Hours</Label>
                    <Input
                      id="br-cancel-h"
                      type="number"
                      min={0}
                      max={48}
                      value={cancelHours}
                      onChange={(e) => setCancelHours(Math.max(0, Number(e.target.value)))}
                    />
                  </div>
                  <div>
                    <Label htmlFor="br-cancel-m">Minutes</Label>
                    <Input
                      id="br-cancel-m"
                      type="number"
                      min={0}
                      max={59}
                      value={cancelMins}
                      onChange={(e) => setCancelMins(Math.max(0, Math.min(59, Number(e.target.value))))}
                    />
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                  {totalCancelMinutes > 0
                    ? `Cancellations close ${formatCutoffDuration(totalCancelMinutes)} before class starts unless overridden on a class.`
                    : "Members can cancel right up until class start."}
                </div>
              </>
            )}
          </div>

          <div style={{ maxWidth: 220 }}>
            <Label htmlFor="br-noshow">No-show fee (€)</Label>
            <Input
              id="br-noshow"
              type="number"
              min={0}
              max={500}
              step="0.50"
              value={noShowFeeEur}
              onChange={(e) => setNoShowFeeEur(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? "Saving…" : "Save rules"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const selectStyle: React.CSSProperties = {
  width: "100%",
  height: 38,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 13,
};

const chip: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--text-tertiary)",
  border: "1px solid var(--hairline)",
  borderRadius: 5,
  padding: "2px 7px",
  fontFamily: "var(--font-mono), monospace",
};
const metaRow: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5 };
const sectionH: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-secondary)",
  fontFamily: "var(--font-mono), monospace",
};
const dropdown: React.CSSProperties = {
  marginTop: 6,
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  overflow: "hidden",
};
const dropdownItem: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  width: "100%",
  textAlign: "left",
  padding: "8px 10px",
  background: "transparent",
  border: "none",
  borderBottom: "1px solid var(--hairline)",
  color: "var(--text-primary)",
  cursor: "pointer",
};
const rosterRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "7px 10px",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
};

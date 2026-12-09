"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Trash2 } from "lucide-react";
import { toast } from "sonner";

import type { BlockOut, Therapy } from "@/lib/db/schema";
import {
  createBlockAction,
  deleteBlockAction,
  updateBlockAction,
} from "@/app/settings/blocks/actions";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/Dialog";
import { Input, Label } from "@/components/ui/Input";
import {
  buildDayLanes,
  hmToMin,
  shortTherapyLabel,
  type DayLane,
} from "@/lib/scheduling/calendarLayout";
import { minToHm } from "@/lib/scheduling/clock";
import { parseBlockTherapyIds } from "@/lib/scheduling/blockOutsModel";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FULL = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const REASON_PRESETS = ["Lunch", "Maintenance", "Staff meeting", "Closed"] as const;
const DURATION_PRESETS = [
  { label: "30m", minutes: 30 },
  { label: "1h", minutes: 60 },
  { label: "2h", minutes: 120 },
] as const;

export interface BlockScopePickerProps {
  therapies: Therapy[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  /** Optional suggested lane when clicked inside a Day calendar column. */
  suggestedLane?: { label: string; therapyIds: number[] } | null;
}

function sameIdSet(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((id) => b.includes(id));
}

export function BlockScopePicker({
  therapies,
  selectedIds,
  onChange,
  suggestedLane,
}: BlockScopePickerProps) {
  const lanes = useMemo<DayLane[]>(() => buildDayLanes(therapies, new Set()), [therapies]);
  const [customOpen, setCustomOpen] = useState(selectedIds.length > 0);

  useEffect(() => {
    if (selectedIds.length > 0) setCustomOpen(true);
  }, [selectedIds.length]);

  if (therapies.length === 0) return null;

  const isWholeClinic = selectedIds.length === 0 && !customOpen;
  const hasSuggestedLane = Boolean(suggestedLane && suggestedLane.therapyIds.length > 0);
  const isSuggestedSelected =
    hasSuggestedLane &&
    suggestedLane != null &&
    sameIdSet(selectedIds, suggestedLane.therapyIds);

  function toggleTherapy(id: number) {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  }

  function toggleLane(laneIds: number[]) {
    const allIn = laneIds.every((id) => selectedIds.includes(id));
    if (allIn) {
      onChange(selectedIds.filter((id) => !laneIds.includes(id)));
    } else {
      onChange([...new Set([...selectedIds, ...laneIds])]);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Label>Applies to</Label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          className={`appt-cal-chip${isWholeClinic ? " is-active" : ""}`}
          onClick={() => {
            setCustomOpen(false);
            onChange([]);
          }}
        >
          Whole clinic
        </button>

        {hasSuggestedLane && suggestedLane && (
          <button
            type="button"
            className={`appt-cal-chip${isSuggestedSelected ? " is-active" : ""}`}
            onClick={() => {
              setCustomOpen(true);
              onChange([...suggestedLane.therapyIds]);
            }}
          >
            Just {suggestedLane.label}
          </button>
        )}

        <button
          type="button"
          className={`appt-cal-chip${customOpen && !isSuggestedSelected ? " is-active" : ""}`}
          onClick={() => setCustomOpen(true)}
        >
          Specific room / treatment
          {selectedIds.length > 0 && (
            <span className="appt-cal-chip-count">{selectedIds.length}</span>
          )}
        </button>
      </div>

      {customOpen && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: 10,
            borderRadius: "var(--radius)",
            border: "1px solid var(--hairline)",
            background: "var(--bg)",
          }}
        >
          {lanes.length > 1 && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 10.5,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "var(--text-tertiary)",
                  marginRight: 2,
                }}
              >
                Lanes
              </span>
              {lanes.map((lane) => {
                const allIn =
                  lane.therapyIds.length > 0 &&
                  lane.therapyIds.every((id) => selectedIds.includes(id));
                return (
                  <button
                    key={lane.key}
                    type="button"
                    className={`appt-cal-chip${allIn ? " is-active" : ""}`}
                    onClick={() => toggleLane(lane.therapyIds)}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        background: lane.colourHex,
                        flexShrink: 0,
                      }}
                    />
                    <span>{lane.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {therapies.map((t) => {
              const checked = selectedIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => toggleTherapy(t.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 9px",
                    borderRadius: "var(--radius)",
                    border: checked
                      ? `1px solid ${t.colourHex || "var(--accent)"}`
                      : "1px solid var(--hairline)",
                    background: checked
                      ? `color-mix(in srgb, ${t.colourHex || "var(--accent)"} 18%, var(--surface-2))`
                      : "transparent",
                    color: checked ? "var(--text-primary)" : "var(--text-secondary)",
                    fontSize: 12,
                    fontFamily: "inherit",
                    cursor: "pointer",
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 999,
                      background: t.colourHex,
                      flexShrink: 0,
                    }}
                  />
                  <span>{shortTherapyLabel(t.name)}</span>
                </button>
              );
            })}
          </div>

          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
            {selectedIds.length === 0
              ? "Select one or more treatments above, or leave empty to block the whole clinic."
              : "Only bookings for the selected treatments will be blocked; all other rooms stay open."}
          </div>
        </div>
      )}
    </div>
  );
}

export interface QuickBlockDraft {
  /** Existing block when editing; omit when creating a new block. */
  existing?: BlockOut;
  date: string;
  startTime: string;
  endTime: string;
  suggestedLane?: { label: string; therapyIds: number[] } | null;
}

function daysForBlock(b: BlockOut): number[] {
  if (b.daysOfWeek) {
    return b.daysOfWeek
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }
  if (b.dayOfWeek != null) return [b.dayOfWeek];
  return [];
}

export function QuickBlockDialog({
  open,
  onOpenChange,
  draft,
  therapies,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: QuickBlockDraft | null;
  therapies: Therapy[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();

  const existing = draft?.existing;
  const isEdit = Boolean(existing);

  const [type, setType] = useState<"one_off" | "recurring">("one_off");
  const [date, setDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showMultiDay, setShowMultiDay] = useState(false);
  const [days, setDays] = useState<number[]>([1]);
  const [startTime, setStartTime] = useState("13:00");
  const [endTime, setEndTime] = useState("14:00");
  const [reason, setReason] = useState("");
  const [therapyIds, setTherapyIds] = useState<number[]>([]);

  useEffect(() => {
    if (!open || !draft) return;
    if (draft.existing) {
      const b = draft.existing;
      const bType = b.type === "recurring" ? "recurring" : "one_off";
      setType(bType);
      setDate(b.date ?? draft.date);
      const hasRange = Boolean(b.endDate && b.date && b.endDate !== b.date);
      setEndDate(hasRange ? b.endDate ?? "" : "");
      setShowMultiDay(hasRange);
      const bDays = daysForBlock(b);
      setDays(bDays.length > 0 ? bDays : [new Date(`${draft.date}T12:00:00`).getDay()]);
      setStartTime(b.startTime);
      setEndTime(b.endTime);
      setReason(b.reason);
      setTherapyIds(parseBlockTherapyIds(b.therapyIds));
    } else {
      setType("one_off");
      setDate(draft.date);
      setEndDate("");
      setShowMultiDay(false);
      setDays([new Date(`${draft.date}T12:00:00`).getDay()]);
      setStartTime(draft.startTime);
      setEndTime(draft.endTime);
      setReason("");
      setTherapyIds([]);
    }
  }, [open, draft]);

  function toggleDay(d: number) {
    setDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b),
    );
  }

  function applyDuration(minutes: number) {
    const startMin = hmToMin(startTime);
    const nextEnd = Math.min(23 * 60 + 59, startMin + minutes);
    setEndTime(minToHm(nextEnd));
  }

  function applyFullDay() {
    setStartTime("00:00");
    setEndTime("23:59");
  }

  const valid =
    reason.trim().length > 0 &&
    startTime !== "" &&
    endTime !== "" &&
    startTime < endTime &&
    (type === "recurring"
      ? days.length > 0
      : date !== "" && (!showMultiDay || !endDate || endDate >= date));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!valid) return;
    const fd = new FormData();
    fd.set("type", type);
    fd.set("startTime", startTime);
    fd.set("endTime", endTime);
    fd.set("reason", reason.trim());
    if (type === "recurring") {
      for (const d of days) fd.append("daysOfWeek", String(d));
    } else {
      fd.set("date", date);
      fd.set("endDate", showMultiDay ? endDate : "");
    }
    for (const tid of therapyIds) fd.append("therapyIds", String(tid));

    startTransition(async () => {
      try {
        if (existing) {
          await updateBlockAction(existing.id, fd);
          toast.success("Block-out updated.");
        } else {
          await createBlockAction(fd);
          toast.success("Time blocked.");
        }
        onOpenChange(false);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save block-out.");
      }
    });
  }

  async function handleDelete() {
    if (!existing) return;
    const ok = await confirm({
      title: "Remove this block-out?",
      body: `Re-opens ${existing.startTime}–${existing.endTime} (${existing.reason}) for bookings.`,
      confirmLabel: "Remove block",
      destructive: true,
    });
    if (!ok) return;
    startTransition(async () => {
      try {
        await deleteBlockAction(existing.id);
        toast.success("Block-out removed.");
        onOpenChange(false);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not remove block-out.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={isEdit ? "Edit block-out" : "Block time"}
        description={
          isEdit
            ? "Adjust the time, reason, or scope — or remove it to re-open bookings."
            : "Blocked times refuse overlapping bookings and show shaded on the calendar."
        }
        width={520}
      >
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* One-off vs Recurring toggle */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div className="appt-cal-seg" role="group" aria-label="Block frequency">
              <button
                type="button"
                className={`appt-cal-segbtn${type === "one_off" ? " is-active" : ""}`}
                onClick={() => setType("one_off")}
              >
                One-off
              </button>
              <button
                type="button"
                className={`appt-cal-segbtn${type === "recurring" ? " is-active" : ""}`}
                onClick={() => setType("recurring")}
              >
                Recurring
              </button>
            </div>

            {type === "one_off" && (
              <button
                type="button"
                className="appt-cal-chip"
                onClick={() => {
                  setShowMultiDay((prev) => {
                    const next = !prev;
                    if (!next) setEndDate("");
                    return next;
                  });
                }}
              >
                {showMultiDay ? "Single day" : "Multi-day range"}
              </button>
            )}
          </div>

          {type === "one_off" ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: showMultiDay ? "1fr 1fr" : "1fr",
                gap: 12,
              }}
            >
              <div>
                <Label htmlFor="qb-date">{showMultiDay ? "Start date" : "Date"}</Label>
                <Input
                  id="qb-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>
              {showMultiDay && (
                <div>
                  <Label htmlFor="qb-end-date">End date</Label>
                  <Input
                    id="qb-end-date"
                    type="date"
                    value={endDate}
                    min={date}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              )}
            </div>
          ) : (
            <div>
              <Label>Days of week</Label>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(7, 1fr)",
                  gap: 6,
                  marginTop: 6,
                }}
              >
                {DAYS.map((d, i) => {
                  const active = days.includes(i);
                  return (
                    <button
                      type="button"
                      key={i}
                      aria-label={DAY_FULL[i]}
                      aria-pressed={active}
                      onClick={() => toggleDay(i)}
                      style={{
                        padding: "9px 0",
                        borderRadius: "var(--radius)",
                        border: active
                          ? "1px solid var(--accent)"
                          : "1px solid var(--hairline)",
                        background: active ? "var(--accent)" : "var(--bg)",
                        color: active ? "var(--accent-contrast, #fff)" : "var(--text-primary)",
                        fontSize: 12.5,
                        fontFamily: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Start / End times + quick duration pills */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <Label htmlFor="qb-start">Start time</Label>
                <Input
                  id="qb-start"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label htmlFor="qb-end">End time</Label>
                <Input
                  id="qb-end"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {DURATION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="appt-cal-chip"
                  onClick={() => applyDuration(p.minutes)}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                className={`appt-cal-chip${startTime === "00:00" && endTime === "23:59" ? " is-active" : ""}`}
                onClick={applyFullDay}
              >
                Full day
              </button>
            </div>
          </div>

          {/* Reason + presets */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div>
              <Label htmlFor="qb-reason">Reason</Label>
              <Input
                id="qb-reason"
                placeholder="e.g. Lunch, Equipment maintenance, Closed"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`appt-cal-chip${reason === preset ? " is-active" : ""}`}
                  onClick={() => setReason(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Scope: Whole clinic vs specific room/treatment */}
          <BlockScopePicker
            therapies={therapies}
            selectedIds={therapyIds}
            onChange={setTherapyIds}
            suggestedLane={draft?.suggestedLane}
          />

          {/* Footer actions */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 6,
              borderTop: "1px solid var(--hairline)",
            }}
          >
            {isEdit ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={handleDelete}
                style={{ color: "#dc2626" }}
              >
                <Trash2 size={14} />
                Remove
              </Button>
            ) : (
              <span />
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={pending || !valid}>
                {pending
                  ? isEdit
                    ? "Saving..."
                    : "Blocking..."
                  : isEdit
                    ? "Save changes"
                    : "Block time"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Header trigger button beside "Book appointment" on /appointments. */
export function QuickBlockHeaderButton({
  defaultDate,
  therapies,
}: {
  defaultDate: string;
  therapies: Therapy[];
}) {
  const [open, setOpen] = useState(false);
  const draft = useMemo<QuickBlockDraft>(
    () => ({ date: defaultDate, startTime: "13:00", endTime: "14:00" }),
    [defaultDate],
  );

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <Ban size={15} />
        Block time
      </Button>
      <QuickBlockDialog
        open={open}
        onOpenChange={setOpen}
        draft={draft}
        therapies={therapies}
      />
    </>
  );
}

"use client";

import { useMemo, useState, useTransition } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { Therapy } from "@/lib/db/schema";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Input, Label } from "@/components/ui/Input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { useVocab } from "@/components/providers/VocabProvider";
import { bulkUpdateTherapiesAction } from "@/app/settings/therapies/actions";
import {
  START_PRESETS,
  customStartError,
  firstStartOn,
  gapHint,
  lastStartLine,
  latestClosingDay,
  presetValues,
  startsPreview,
  typicalDay,
} from "@/lib/scheduling/bookingTimes";
import {
  QUICK_PICKS,
  checkBulkChanges,
  planBulkUpdate,
  quickPick,
  type BulkTherapyInput,
  type Noun,
  type PresetKey,
  type QuickPick,
} from "@/lib/therapies/bulk";
import type { BookingContext } from "./TherapyEditor";

/**
 * The treatments list's bulk tools: select all, the Select menu (quick
 * picks), "N selected" and Edit selected. The dialog changes only the fields
 * the operator picks; every field starts as Keep as is. The summary and the
 * Apply button come from lib/therapies/bulk, the same rules the server
 * action runs.
 */
export function TherapyBulkBar({
  items,
  selected,
  onSelect,
  booking,
}: {
  items: Therapy[];
  selected: Set<number>;
  onSelect: (ids: number[]) => void;
  booking: BookingContext;
}) {
  const [open, setOpen] = useState(false);
  const allTicked = items.length > 0 && items.every((t) => selected.has(t.id));
  const someTicked = selected.size > 0 && !allTicked;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", minHeight: 36 }}>
      <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={allTicked}
          ref={(el) => {
            if (el) el.indeterminate = someTicked;
          }}
          onChange={() => onSelect(allTicked ? [] : items.map((t) => t.id))}
          aria-label="Select all"
        />
        <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>Select all</span>
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            Select
            <ChevronDown size={14} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {QUICK_PICKS.map((p) => (
            <DropdownMenuItem key={p.key} onSelect={() => onSelect(quickPick(items, p.key as QuickPick))} style={{ color: "var(--text-primary)" }}>
              {p.label}
              {p.key !== "none" && <span style={{ marginLeft: "auto", color: "var(--text-tertiary)" }}>{quickPick(items, p.key).length}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {selected.size > 0 && (
        <>
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{selected.size} selected</span>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Pencil size={14} />
            Edit selected
          </Button>
        </>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <DialogContent title={`Edit ${selected.size} selected`} width={560}>
            <BulkForm
              rows={items.filter((t) => selected.has(t.id))}
              booking={booking}
              onDone={(changed, noun) => {
                setOpen(false);
                toast.success(changed === 0 ? "Nothing to change." : `Changed ${changed} ${changed === 1 ? noun.one : noun.many}.`);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

type StartMode = "keep" | PresetKey | "custom";
type GapMode = "keep" | "standard" | "set";
type PriceMode = "keep" | "set" | "increase" | "decrease";

const hintStyle: React.CSSProperties = { fontSize: 12, color: "var(--text-tertiary)", marginTop: 6 };
const errorStyle: React.CSSProperties = { ...hintStyle, color: "#dc2626" };
const selectStyle: React.CSSProperties = {
  width: "100%",
  height: 42,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 14,
  fontFamily: "inherit",
};

function BulkForm({
  rows,
  booking,
  onDone,
}: {
  rows: Therapy[];
  booking: BookingContext;
  onDone: (changed: number, noun: Noun) => void;
}) {
  const vocab = useVocab();
  const noun: Noun = { one: vocab.service.toLowerCase(), many: vocab.services.toLowerCase() };
  const [pending, start] = useTransition();

  const [startMode, setStartMode] = useState<StartMode>("keep");
  const [every, setEvery] = useState("");
  const [startingAt, setStartingAt] = useState("");
  const [gapMode, setGapMode] = useState<GapMode>("keep");
  const [gap, setGap] = useState("");
  const [staffing, setStaffing] = useState<"keep" | "whole" | "setup">("keep");
  const [priceMode, setPriceMode] = useState<PriceMode>("keep");
  const [amount, setAmount] = useState("");
  const [duration, setDuration] = useState("");
  const [active, setActive] = useState<"keep" | "on" | "off">("keep");

  const input: BulkTherapyInput = useMemo(() => {
    const out: BulkTherapyInput = {};
    if (startMode === "custom") out.start = { every, startingAt };
    else if (startMode !== "keep") out.start = { preset: startMode };
    if (gapMode === "standard") out.gap = "standard";
    else if (gapMode === "set") out.gap = gap;
    if (staffing !== "keep") out.staffing = staffing;
    if (priceMode !== "keep") out.price = { mode: priceMode, amount };
    if (duration.trim() !== "") out.durationMinutes = duration;
    if (active !== "keep") out.isActive = active === "on";
    return out;
  }, [startMode, every, startingAt, gapMode, gap, staffing, priceMode, amount, duration, active]);

  const checked = checkBulkChanges(input);
  const nothingPicked = Object.keys(input).length === 0;
  const plan = checked.ok ? planBulkUpdate(rows, checked.value, { businessGapMinutes: booking.businessGapMinutes, noun }) : null;
  const changed = plan?.ok ? plan.value.updates.length : 0;
  const problem = nothingPicked ? null : !checked.ok ? checked.error : plan && !plan.ok ? plan.error : null;

  // The booking-time lines, from the chosen values only.
  const interval = startMode === "custom" ? every : startMode !== "keep" ? presetValues(startMode)?.slotIntervalMinutes ?? "" : "";
  const offset = startMode === "custom" ? startingAt : startMode !== "keep" ? presetValues(startMode)?.slotOffsetMinutes ?? "" : "";
  const customError = startMode === "custom" ? customStartError(every, startingAt) : null;
  const chosenLength = Number(duration);
  const lengthSet = duration.trim() !== "" && Number.isInteger(chosenLength) && chosenLength > 0;
  const gapNumber = gapMode === "set" && gap.trim() !== "" && Number.isInteger(Number(gap)) && Number(gap) >= 0 ? Number(gap) : null;
  const gapMinutes = gapMode === "standard" ? booking.businessGapMinutes : gapNumber ?? booking.businessGapMinutes;
  const typical = typicalDay(booking.openingHours);
  const bookingTouched = startMode !== "keep" || gapMode !== "keep" || lengthSet;
  let lastLine: string | null = null;
  if (bookingTouched) {
    if (!lengthSet) lastLine = "Last start depends on each treatment's length.";
    else if (gapMode === "keep" || (gapMode === "set" && gapNumber == null)) lastLine = "Last start depends on each treatment's gap.";
    else if (startMode === "keep") lastLine = "Last start depends on each treatment's start times.";
    else if (customError == null) {
      lastLine = lastStartLine({ interval, offset, durationMinutes: chosenLength, gapMinutes, day: latestClosingDay(booking.openingHours) });
    }
  }

  function apply() {
    start(async () => {
      try {
        const res = await bulkUpdateTherapiesAction(rows.map((r) => r.id), input);
        if (!res.ok) toast.error(res.error);
        else onDone(res.changed, noun);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Save failed.");
      }
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      style={{ display: "flex", flexDirection: "column", gap: 14 }}
    >
      <div style={{ ...hintStyle, marginTop: -8 }}>Every field starts as Keep as is. Only the fields you change are saved.</div>
      <div>
        <Label htmlFor="bulkStart">Start times</Label>
        <select id="bulkStart" value={startMode} onChange={(e) => setStartMode(e.target.value as StartMode)} style={selectStyle}>
          <option value="keep">Keep as is</option>
          {START_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
        {startMode === "custom" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
            <div>
              <Label htmlFor="bulkEvery">Every (minutes)</Label>
              <Input id="bulkEvery" type="number" inputMode="numeric" placeholder="20" value={every} onChange={(e) => setEvery(e.target.value)} min={5} max={240} />
            </div>
            <div>
              <Label htmlFor="bulkStartingAt">Starting at (minutes past the hour)</Label>
              <Input id="bulkStartingAt" type="number" inputMode="numeric" placeholder="0" value={startingAt} onChange={(e) => setStartingAt(e.target.value)} min={0} />
            </div>
          </div>
        )}
        {startMode !== "keep" && (
          <div role={customError ? "alert" : undefined} style={customError ? errorStyle : hintStyle}>
            {customError ??
              startsPreview({ interval, offset, durationMinutes: lengthSet ? chosenLength : 0, gapMinutes, day: typical })}
          </div>
        )}
      </div>
      <div>
        <Label htmlFor="bulkGap">Gap after each session</Label>
        <select id="bulkGap" value={gapMode} onChange={(e) => setGapMode(e.target.value as GapMode)} style={selectStyle}>
          <option value="keep">Keep as is</option>
          <option value="standard">Standard ({booking.businessGapMinutes} minutes)</option>
          <option value="set">Set minutes</option>
        </select>
        {gapMode === "set" && (
          <div style={{ marginTop: 12 }}>
            <Label htmlFor="bulkGapMinutes" srOnly>Gap in minutes</Label>
            <Input id="bulkGapMinutes" type="number" inputMode="numeric" placeholder="Minutes" value={gap} onChange={(e) => setGap(e.target.value)} min={0} max={120} />
          </div>
        )}
        {gapMode !== "keep" && (gapMode === "standard" || gapNumber != null) && (
          <div style={hintStyle}>
            {gapHint({
              gap: gapMode === "standard" ? "" : gap,
              durationMinutes: lengthSet ? chosenLength : 0,
              businessGapMinutes: booking.businessGapMinutes,
              exampleStartMin: firstStartOn(interval, offset, typical),
            })}
          </div>
        )}
      </div>
      {lastLine && <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{lastLine}</div>}
      <div>
        <Label htmlFor="bulkStaffing">Who it needs</Label>
        <select
          id="bulkStaffing"
          value={staffing}
          onChange={(e) => setStaffing(e.target.value as "keep" | "whole" | "setup")}
          style={selectStyle}
        >
          <option value="keep">Keep as is</option>
          <option value="whole">Whole time: a therapist is with the client throughout</option>
          <option value="setup">Sets it up: one therapist can look after several</option>
        </select>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div>
          <Label htmlFor="bulkPrice">Price</Label>
          <select id="bulkPrice" value={priceMode} onChange={(e) => setPriceMode(e.target.value as PriceMode)} style={selectStyle}>
            <option value="keep">Keep as is</option>
            <option value="set">Set to EUR x</option>
            <option value="increase">Increase by EUR x</option>
            <option value="decrease">Decrease by EUR x</option>
          </select>
        </div>
        <div>
          <Label htmlFor="bulkAmount">Amount (EUR)</Label>
          <Input
            id="bulkAmount"
            type="number"
            step="0.01"
            min={0}
            placeholder={priceMode === "keep" ? "Keep as is" : "0"}
            value={amount}
            disabled={priceMode === "keep"}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div>
          <Label htmlFor="bulkDuration">Session length (minutes)</Label>
          <Input id="bulkDuration" type="number" inputMode="numeric" min={1} placeholder="Keep as is" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="bulkActive">Active</Label>
          <select id="bulkActive" value={active} onChange={(e) => setActive(e.target.value as "keep" | "on" | "off")} style={selectStyle}>
            <option value="keep">Keep as is</option>
            <option value="on">Active (available for booking)</option>
            <option value="off">Inactive</option>
          </select>
        </div>
      </div>

      <section
        aria-labelledby="bulk-summary-title"
        style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--hairline)", paddingTop: 14 }}
      >
        <div id="bulk-summary-title" style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
          Changes
        </div>
        {nothingPicked ? (
          <div style={hintStyle}>No changes picked yet.</div>
        ) : problem ? (
          <div role="alert" style={errorStyle}>
            {problem}
          </div>
        ) : (
          plan?.ok &&
          plan.value.lines.map((line) => (
            <div key={line} style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              {line}
            </div>
          ))
        )}
      </section>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" loading={pending} disabled={changed === 0 || problem != null}>
          {`Apply to ${changed} ${changed === 1 ? noun.one : noun.many}`}
        </Button>
      </div>
    </form>
  );
}

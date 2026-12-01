"use client";

import { useState, useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Therapy } from "@/lib/db/schema";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card } from "@/components/ui/Card";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { useVocab } from "@/components/providers/VocabProvider";
import {
  createTherapyAction,
  deleteTherapyAction,
  toggleTherapyAction,
  updateTherapyAction,
} from "@/app/settings/therapies/actions";
import { gapOf, parseSlotPattern } from "@/lib/scheduling/slotPattern";
import {
  START_OPTIONS,
  customStartError,
  firstStartOn,
  gapHint,
  lastStartLine,
  latestClosingDay,
  presetOf,
  presetValues,
  startsPreview,
  typicalDay,
  type DayHours,
  type StartPreset,
} from "@/lib/scheduling/bookingTimes";
import { SaveStatus } from "./SaveStatus";
import { TherapyBulkBar } from "./TherapyBulkEdit";
import { useAutosave } from "./useAutosave";

/** What the Booking times lines are worked out from: the business's opening hours and standard gap. */
export interface BookingContext {
  openingHours: DayHours[];
  businessGapMinutes: number;
}

export function TherapyList({ items, booking }: { items: Therapy[]; booking: BookingContext }) {
  // Ticked rows for Edit selected. A row that is gone (deleted) drops out.
  const [ticked, setTicked] = useState<Set<number>>(() => new Set());
  const selected = new Set(items.filter((t) => ticked.has(t.id)).map((t) => t.id));
  function toggle(id: number) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {items.length > 0 && (
        <TherapyBulkBar items={items} selected={selected} onSelect={(ids) => setTicked(new Set(ids))} booking={booking} />
      )}
      {items.map((t) => (
        <TherapyRow key={t.id} therapy={t} booking={booking} selected={selected.has(t.id)} onToggle={() => toggle(t.id)} />
      ))}
      <NewTherapyButton booking={booking} />
    </div>
  );
}

function TherapyRow({
  therapy,
  booking,
  selected,
  onToggle,
}: {
  therapy: Therapy;
  booking: BookingContext;
  selected: boolean;
  onToggle: () => void;
}) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const vocab = useVocab();
  return (
    <Card
      style={{
        display: "flex",
        alignItems: "center",
        gap: 18,
        padding: 18,
      }}
    >
      <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${therapy.name}`} />
      <span
        aria-hidden
        style={{
          width: 12,
          height: 12,
          borderRadius: "var(--radius)",
          background: therapy.colourHex,
          flexShrink: 0,
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span
            style={{
              color: "var(--text-primary)",
              fontWeight: 500,
              fontSize: 15,
            }}
          >
            {therapy.name}
          </span>
          {!therapy.isActive && <Badge tone="red">Inactive</Badge>}
        </div>
        <div
          style={{
            color: "var(--text-tertiary)",
            fontSize: 12,
            marginTop: 4,
          }}
        >
          {therapy.defaultDurationMinutes} min · €{therapy.defaultPriceEur}
          {therapy.description ? ` · ${therapy.description}` : ""}
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await toggleTherapyAction(therapy.id, !therapy.isActive);
            toast.success(therapy.isActive ? "Deactivated." : "Activated.");
          })
        }
      >
        {therapy.isActive ? "Deactivate" : "Activate"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm">
            <Pencil size={14} />
            Edit
          </Button>
        </DialogTrigger>
        <DialogContent title={`Edit ${therapy.name}`} width={520}>
          <TherapyForm
            therapy={therapy}
            booking={booking}
            onDone={() => {
              setOpen(false);
              toast.success(`${vocab.service} updated.`);
            }}
          />
        </DialogContent>
      </Dialog>
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={async () => {
          if (!(await confirm({ title: `Delete "${therapy.name}"?`, body: "This cannot be undone.", destructive: true }))) return;
          start(async () => {
            const res = await deleteTherapyAction(therapy.id);
            if (res.ok) toast.success(`${vocab.service} deleted.`);
            else toast.error(res.reason);
          });
        }}
        style={{ color: "#dc2626" }}
        aria-label={`Delete ${vocab.service.toLowerCase()}`}
      >
        <Trash2 size={14} />
      </Button>
    </Card>
  );
}

function NewTherapyButton({ booking }: { booking: BookingContext }) {
  const [open, setOpen] = useState(false);
  const vocab = useVocab();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" style={{ alignSelf: "flex-start" }}>
          <Plus size={15} />
          Add {vocab.service.toLowerCase()}
        </Button>
      </DialogTrigger>
      <DialogContent title={`New ${vocab.service.toLowerCase()}`} width={520}>
        <TherapyForm
          booking={booking}
          onDone={() => {
            setOpen(false);
            toast.success(`${vocab.service} added.`);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

interface TherapyValues {
  name: string;
  colourHex: string;
  defaultDurationMinutes: string;
  defaultPriceEur: string;
  description: string;
  isActive: boolean;
  staffing: "whole" | "setup";
  /** Booking pattern (lib/scheduling/slotPattern). Blank = not set. */
  slotIntervalMinutes: string;
  slotOffsetMinutes: string;
  bufferMinutes: string;
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Mirrors `readForm` in the server action — the shape it expects, exactly. */
function toFormData(v: TherapyValues): FormData {
  const fd = new FormData();
  fd.set("name", v.name);
  fd.set("colourHex", v.colourHex);
  fd.set("defaultDurationMinutes", v.defaultDurationMinutes);
  fd.set("defaultPriceEur", v.defaultPriceEur);
  fd.set("description", v.description);
  fd.set("staffing", v.staffing);
  fd.set("slotIntervalMinutes", v.slotIntervalMinutes);
  fd.set("slotOffsetMinutes", v.slotOffsetMinutes);
  fd.set("bufferMinutes", v.bufferMinutes);
  if (v.isActive) fd.set("isActive", "on");
  return fd;
}

/**
 * The action parses with zod and THROWS on anything malformed, so autosave is
 * held until every field would survive that parse. Otherwise a half-typed
 * colour would put a raw ZodError in the status line.
 */
function isSavable(v: TherapyValues): boolean {
  const duration = Number(v.defaultDurationMinutes);
  const price = Number(v.defaultPriceEur);
  return (
    v.name.trim() !== "" &&
    HEX_RE.test(v.colourHex.trim()) &&
    Number.isInteger(duration) &&
    duration > 0 &&
    Number.isFinite(price) &&
    price >= 0 &&
    patternError(v) == null
  );
}

/** The booking-pattern fields' problem, if any, in the words the form shows. */
function patternError(v: TherapyValues): string | null {
  const parsed = parseSlotPattern({ interval: v.slotIntervalMinutes, offset: v.slotOffsetMinutes, gap: v.bufferMinutes });
  return parsed.ok ? null : parsed.error;
}

/** The gap field's own problem, if any. */
function gapError(gap: string): string | null {
  const parsed = parseSlotPattern({ interval: "", offset: "", gap });
  return parsed.ok ? null : parsed.error;
}

/** The parsed gap, or null when blank or not yet valid. */
function ownGap(gap: string): number | null {
  const parsed = parseSlotPattern({ interval: "", offset: "", gap });
  return parsed.ok ? parsed.value.bufferMinutes : null;
}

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

function TherapyForm({
  therapy,
  booking,
  onDone,
}: {
  therapy?: Therapy;
  booking: BookingContext;
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const vocab = useVocab();
  const isEdit = Boolean(therapy);

  // The values as the dialog was opened — what "Undo changes" restores to.
  const [opened] = useState<TherapyValues>(() => ({
    name: therapy?.name ?? "",
    colourHex: therapy?.colourHex ?? "#58a6ff",
    defaultDurationMinutes: String(therapy?.defaultDurationMinutes ?? 60),
    defaultPriceEur: String(therapy?.defaultPriceEur ?? 0),
    description: therapy?.description ?? "",
    isActive: therapy?.isActive ?? true,
    staffing: therapy?.staffing ?? "whole",
    slotIntervalMinutes: therapy?.slotIntervalMinutes != null ? String(therapy.slotIntervalMinutes) : "",
    slotOffsetMinutes: therapy?.slotOffsetMinutes != null ? String(therapy.slotOffsetMinutes) : "",
    bufferMinutes: therapy?.bufferMinutes != null ? String(therapy.bufferMinutes) : "",
  }));
  const [v, setV] = useState<TherapyValues>(opened);
  // The Start times choice. Held apart from the values so picking Custom
  // stays on Custom while typed numbers happen to match a preset.
  const [mode, setMode] = useState<StartPreset>(() => presetOf(opened.slotIntervalMinutes, opened.slotOffsetMinutes));

  function set<K extends keyof TherapyValues>(key: K, value: TherapyValues[K]) {
    setV((prev) => ({ ...prev, [key]: value }));
  }

  // Editing an existing row autosaves. Creating one cannot — there is no row to
  // save into until it is added, and a half-typed name is not a therapy.
  const customError = mode === "custom" ? customStartError(v.slotIntervalMinutes, v.slotOffsetMinutes) : null;
  const savable = isSavable(v) && customError == null;

  const autosave = useAutosave({
    values: v,
    enabled: isEdit && savable,
    blockedReason: customError ?? patternError(v) ?? "Needs a name, a #rrggbb colour, a duration and a price",
    save: async (next) => {
      if (!therapy) return;
      await updateTherapyAction(therapy.id, toFormData(next));
    },
  });

  const changedSinceOpen = JSON.stringify(v) !== JSON.stringify(opened);

  function pickStart(next: StartPreset) {
    setMode(next);
    const values = presetValues(next);
    if (values) setV((prev) => ({ ...prev, ...values }));
  }

  // The Booking times lines, worked out live from this form's numbers.
  const duration = Number(v.defaultDurationMinutes);
  const gapProblem = gapError(v.bufferMinutes);
  const effectiveGap = gapOf({ bufferMinutes: ownGap(v.bufferMinutes) }, booking.businessGapMinutes);
  const typical = typicalDay(booking.openingHours);
  const preview = startsPreview({
    interval: v.slotIntervalMinutes,
    offset: v.slotOffsetMinutes,
    durationMinutes: duration,
    gapMinutes: effectiveGap,
    day: typical,
  });
  const gapLine = gapHint({
    gap: v.bufferMinutes,
    durationMinutes: duration,
    businessGapMinutes: booking.businessGapMinutes,
    exampleStartMin: firstStartOn(v.slotIntervalMinutes, v.slotOffsetMinutes, typical),
  });
  const lastLine =
    customError == null && gapProblem == null
      ? lastStartLine({
          interval: v.slotIntervalMinutes,
          offset: v.slotOffsetMinutes,
          durationMinutes: duration,
          gapMinutes: effectiveGap,
          day: latestClosingDay(booking.openingHours),
        })
      : null;

  function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    start(async () => {
      try {
        await createTherapyAction(toFormData(v));
        onDone();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Save failed.");
      }
    });
  }

  return (
    <form
      onSubmit={isEdit ? (e) => e.preventDefault() : create}
      style={{ display: "flex", flexDirection: "column", gap: 14 }}
    >
      <div>
        <Label htmlFor="name" srOnly>Name</Label>
        <Input
          id="name"
          placeholder="Name"
          value={v.name}
          onChange={(e) => set("name", e.target.value)}
          required
        />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: 12 }}>
        <div>
          <Label htmlFor="colourHex">Colour</Label>
          <Input
            id="colourHex"
            value={v.colourHex}
            onChange={(e) => set("colourHex", e.target.value)}
            placeholder="#58a6ff"
            required
          />
        </div>
        <div>
          <Label>&nbsp;</Label>
          <input
            type="color"
            aria-label="Pick colour"
            value={HEX_RE.test(v.colourHex) ? v.colourHex : "#58a6ff"}
            onChange={(e) => set("colourHex", e.target.value)}
            style={{
              width: "100%",
              height: 38,
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius)",
              background: "transparent",
              cursor: "pointer",
            }}
          />
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div>
          <Label htmlFor="defaultDurationMinutes">Session length (minutes)</Label>
          <Input
            id="defaultDurationMinutes"
            type="number"
            value={v.defaultDurationMinutes}
            onChange={(e) => set("defaultDurationMinutes", e.target.value)}
            min={1}
            required
          />
        </div>
        <div>
          <Label htmlFor="defaultPriceEur">Price (€)</Label>
          <Input
            id="defaultPriceEur"
            type="number"
            step="0.01"
            value={v.defaultPriceEur}
            onChange={(e) => set("defaultPriceEur", e.target.value)}
            min={0}
            required
          />
        </div>
      </div>
      <div style={{ ...hintStyle, marginTop: -6 }}>
        How long the treatment takes. Used on bookings, receipts and by Adonis.
      </div>
      <section
        aria-labelledby="booking-times-title"
        style={{ display: "flex", flexDirection: "column", gap: 14, borderTop: "1px solid var(--hairline)", paddingTop: 14 }}
      >
        <div>
          <div id="booking-times-title" style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
            Booking times
          </div>
          <div style={{ ...hintStyle, marginTop: 4 }}>When this treatment can start, and the gap before the next one.</div>
        </div>
        <div>
          <Label htmlFor="startPreset">Start times</Label>
          <select
            id="startPreset"
            value={mode}
            onChange={(e) => pickStart(e.target.value as StartPreset)}
            style={selectStyle}
          >
            {START_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          {mode === "custom" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
              <div>
                <Label htmlFor="slotIntervalMinutes">Every (minutes)</Label>
                <Input
                  id="slotIntervalMinutes"
                  type="number"
                  inputMode="numeric"
                  placeholder="20"
                  value={v.slotIntervalMinutes}
                  onChange={(e) => set("slotIntervalMinutes", e.target.value)}
                  min={5}
                  max={240}
                />
              </div>
              <div>
                <Label htmlFor="slotOffsetMinutes">Starting at (minutes past the hour)</Label>
                <Input
                  id="slotOffsetMinutes"
                  type="number"
                  inputMode="numeric"
                  placeholder="0"
                  value={v.slotOffsetMinutes}
                  onChange={(e) => set("slotOffsetMinutes", e.target.value)}
                  min={0}
                />
              </div>
            </div>
          )}
          <div role={customError ? "alert" : undefined} style={customError ? errorStyle : hintStyle}>
            {customError ?? preview}
          </div>
        </div>
        <div>
          <Label htmlFor="bufferMinutes">Gap after each session (minutes)</Label>
          <Input
            id="bufferMinutes"
            type="number"
            inputMode="numeric"
            placeholder={`Standard (${booking.businessGapMinutes})`}
            value={v.bufferMinutes}
            onChange={(e) => set("bufferMinutes", e.target.value)}
            min={0}
            max={120}
          />
          <div role={gapProblem ? "alert" : undefined} style={gapProblem ? errorStyle : hintStyle}>
            {gapProblem ?? gapLine}
          </div>
        </div>
        {lastLine && <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{lastLine}</div>}
      </section>
      <div>
        <Label htmlFor="staffing">Who it needs</Label>
        <select
          id="staffing"
          value={v.staffing}
          onChange={(e) => set("staffing", e.target.value === "setup" ? "setup" : "whole")}
          style={selectStyle}
        >
          <option value="whole">Whole time: a therapist is with the client throughout</option>
          <option value="setup">Sets it up: one therapist can look after several</option>
        </select>
      </div>
      <div>
        <Label htmlFor="description" srOnly>Description</Label>
        <Textarea
          id="description"
          rows={3}
          placeholder="Description"
          value={v.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="checkbox"
          checked={v.isActive}
          onChange={(e) => set("isActive", e.target.checked)}
        />
        <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
          Active (available for booking)
        </span>
      </label>

      {isEdit ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {/* Autosave means there is nothing to cancel — so the escape hatch is
              a real undo back to how the dialog opened, which then saves. */}
          <Button
            type="button"
            variant="ghost"
            disabled={!changedSinceOpen}
            onClick={() => {
              setV(opened);
              setMode(presetOf(opened.slotIntervalMinutes, opened.slotOffsetMinutes));
            }}
          >
            Undo changes
          </Button>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
            <SaveStatus autosave={autosave} sticky={false} />
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Done
              </Button>
            </DialogClose>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" disabled={pending || !savable}>
            {pending ? "Saving…" : `Add ${vocab.service.toLowerCase()}`}
          </Button>
        </div>
      )}
    </form>
  );
}

"use client";

import { useMemo, useState, useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { BlockOut, Therapy } from "@/lib/db/schema";
import { BlockScopePicker } from "@/components/appointments/QuickBlockDialog";
import { buildDayLanes } from "@/lib/scheduling/calendarLayout";
import {
  formatBlockScopeLabel,
  parseBlockTherapyIds,
} from "@/lib/scheduling/blockOutsModel";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card, CardLabel } from "@/components/ui/Card";
import { Input, Label } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import {
  createBlockAction,
  deleteBlockAction,
  updateBlockAction,
} from "@/app/settings/blocks/actions";
import { SaveStatus } from "./SaveStatus";
import { useAutosave } from "./useAutosave";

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

function formatDays(days: number[]): string {
  if (days.length === 0) return "—";
  if (days.length === 7) return "Every day";
  // Detect weekdays (Mon-Fri)
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.join(",") === "1,2,3,4,5") return "Weekdays";
  if (sorted.join(",") === "0,6") return "Weekends";
  return sorted.map((d) => DAYS[d]).join(", ");
}

export function BlockManager({
  items,
  therapies = [],
}: {
  items: BlockOut[];
  therapies?: Therapy[];
}) {
  const recurring = items.filter((b) => b.type === "recurring");
  const oneOff = items.filter((b) => b.type === "one_off");
  const therapyMap = useMemo(() => new Map(therapies.map((t) => [t.id, t])), [therapies]);
  const lanes = useMemo(() => buildDayLanes(therapies, new Set()), [therapies]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <Card>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 14,
          }}
        >
          <CardLabel style={{ marginBottom: 0 }}>Recurring</CardLabel>
          <NewBlockButton type="recurring" therapies={therapies} />
        </div>
        {recurring.length === 0 ? (
          <Empty type="recurring" />
        ) : (
          <BlockList items={recurring} therapies={therapies} therapyMap={therapyMap} lanes={lanes} />
        )}
      </Card>

      <Card>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 14,
          }}
        >
          <CardLabel style={{ marginBottom: 0 }}>One-off</CardLabel>
          <NewBlockButton type="one_off" therapies={therapies} />
        </div>
        {oneOff.length === 0 ? (
          <Empty type="one_off" />
        ) : (
          <BlockList items={oneOff} therapies={therapies} therapyMap={therapyMap} lanes={lanes} />
        )}
      </Card>
    </div>
  );
}

function Empty({ type }: { type: "recurring" | "one_off" }) {
  return (
    <div
      style={{
        padding: "32px 0",
        textAlign: "center",
        color: "var(--text-tertiary)",
        fontSize: 13,
      }}
    >
      {type === "recurring"
        ? "No recurring blocks. E.g. lunch every weekday 13:00–14:00."
        : "No one-off blocks. E.g. closed Dec 24–26."}
    </div>
  );
}

function BlockList({
  items,
  therapies,
  therapyMap,
  lanes,
}: {
  items: BlockOut[];
  therapies: Therapy[];
  therapyMap: Map<number, Therapy>;
  lanes: ReturnType<typeof buildDayLanes>;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {items.map((b) => (
        <BlockRow
          key={b.id}
          block={b}
          therapies={therapies}
          therapyMap={therapyMap}
          lanes={lanes}
        />
      ))}
    </div>
  );
}

function BlockRow({
  block,
  therapies,
  therapyMap,
  lanes,
}: {
  block: BlockOut;
  therapies: Therapy[];
  therapyMap: Map<number, Therapy>;
  lanes: ReturnType<typeof buildDayLanes>;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const days = daysForBlock(block);
  const scopedIds = parseBlockTherapyIds(block.therapyIds);
  const scopeLabel = formatBlockScopeLabel(scopedIds, therapyMap, lanes);

  return (
    <>
      <div
        onClick={() => setEditOpen(true)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "10px 14px",
          border: "1px solid var(--hairline)",
          borderRadius: "var(--radius)",
          cursor: "pointer",
          transition: "background 0.15s, border-color 0.15s",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = "var(--bg-hover, rgba(0,0,0,0.02))";
          e.currentTarget.style.borderColor = "var(--accent, #888)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.borderColor = "var(--hairline)";
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Badge>
              {block.type === "recurring"
                ? formatDays(days)
                : block.endDate && block.endDate !== block.date
                  ? `${block.date} → ${block.endDate}`
                  : block.date}
            </Badge>
            <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              {block.startTime}–{block.endTime}
            </span>
            {scopedIds.length > 0 && (
              <Badge tone="amber">{scopeLabel}</Badge>
            )}
          </div>
          <div
            style={{
              color: "var(--text-primary)",
              fontSize: 14,
              marginTop: 4,
            }}
          >
            {block.reason}
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Edit"
          onClick={(e) => {
            e.stopPropagation();
            setEditOpen(true);
          }}
          style={{ color: "var(--text-secondary)" }}
        >
          <Pencil size={14} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Delete"
          disabled={pending}
          onClick={async (e) => {
            e.stopPropagation();
            if (!(await confirm({ title: "Delete this block-out?", destructive: true }))) return;
            start(async () => {
              await deleteBlockAction(block.id);
              toast.success("Block removed.");
            });
          }}
          style={{ color: "#dc2626" }}
        >
          <Trash2 size={14} />
        </Button>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent
          title={
            block.type === "recurring"
              ? "Edit recurring block-out"
              : "Edit one-off block-out"
          }
          width={520}
        >
          <BlockForm
            type={block.type as "recurring" | "one_off"}
            initial={block}
            therapies={therapies}
            onDone={() => setEditOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewBlockButton({
  type,
  therapies,
}: {
  type: "recurring" | "one_off";
  therapies: Therapy[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus size={14} />
          {type === "recurring" ? "Add recurring" : "Add one-off"}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={type === "recurring" ? "Recurring block-out" : "One-off block-out"}
        width={520}
      >
        <BlockForm type={type} therapies={therapies} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function BlockForm({
  type,
  initial,
  therapies,
  onDone,
}: {
  type: "recurring" | "one_off";
  initial?: BlockOut;
  therapies: Therapy[];
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const isEdit = !!initial;
  const todayIso = new Date().toISOString().slice(0, 10);

  // Everything the dialog opened with — what "Undo changes" restores to.
  const [opened] = useState(() => ({
    days: initial ? daysForBlock(initial) : [1],
    date: initial?.date ?? todayIso,
    endDate: initial?.endDate && initial.endDate !== initial.date ? initial.endDate : "",
    startTime: initial?.startTime ?? "13:00",
    endTime: initial?.endTime ?? "14:00",
    reason: initial?.reason ?? "",
    therapyIds: initial ? parseBlockTherapyIds(initial.therapyIds) : [],
  }));
  const [selectedDays, setSelectedDays] = useState<number[]>(opened.days);
  const [date, setDate] = useState(opened.date);
  const [endDate, setEndDate] = useState(opened.endDate);
  const [startTime, setStartTime] = useState(opened.startTime);
  const [endTime, setEndTime] = useState(opened.endTime);
  const [reason, setReason] = useState(opened.reason);
  const [therapyIds, setTherapyIds] = useState<number[]>(opened.therapyIds);

  function toggleDay(d: number) {
    setSelectedDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b),
    );
  }

  const values = { days: selectedDays, date, endDate, startTime, endTime, reason, therapyIds };

  // A recurring block needs at least one day; a one-off needs a start date.
  // Both need a name and a time range that runs forwards.
  const savable =
    reason.trim() !== "" &&
    startTime !== "" &&
    endTime !== "" &&
    startTime < endTime &&
    (type === "recurring" ? selectedDays.length > 0 : date !== "");

  function toFormData(v: typeof values): FormData {
    const fd = new FormData();
    fd.set("type", type);
    fd.set("startTime", v.startTime);
    fd.set("endTime", v.endTime);
    fd.set("reason", v.reason);
    if (type === "recurring") {
      for (const d of v.days) fd.append("daysOfWeek", String(d));
    } else {
      fd.set("date", v.date);
      fd.set("endDate", v.endDate);
    }
    for (const tid of v.therapyIds) fd.append("therapyIds", String(tid));
    return fd;
  }

  const autosave = useAutosave({
    values,
    enabled: isEdit && savable,
    blockedReason:
      type === "recurring"
        ? "Needs a name, at least one day, and an end time after the start"
        : "Needs a name, a date, and an end time after the start",
    save: async (v) => {
      if (!initial) return;
      await updateBlockAction(initial.id, toFormData(v));
    },
  });

  const changedSinceOpen = JSON.stringify(values) !== JSON.stringify(opened);

  function undo() {
    setSelectedDays(opened.days);
    setDate(opened.date);
    setEndDate(opened.endDate);
    setStartTime(opened.startTime);
    setEndTime(opened.endTime);
    setReason(opened.reason);
    setTherapyIds(opened.therapyIds);
  }

  function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (type === "recurring" && selectedDays.length === 0) {
      toast.error("Pick at least one day.");
      return;
    }
    start(async () => {
      try {
        await createBlockAction(toFormData(values));
        toast.success("Block-out added.");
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
      {type === "recurring" ? (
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
              const active = selectedDays.includes(i);
              return (
                <button
                  type="button"
                  key={i}
                  aria-label={DAY_FULL[i]}
                  aria-pressed={active}
                  onClick={() => toggleDay(i)}
                  style={{
                    padding: "10px 0",
                    borderRadius: "var(--radius)",
                    border: active
                      ? "1px solid var(--accent, #58a6ff)"
                      : "1px solid var(--hairline)",
                    background: active ? "var(--accent, #58a6ff)" : "var(--bg)",
                    color: active ? "#fff" : "var(--text-primary)",
                    fontSize: 13,
                    fontFamily: "inherit",
                    cursor: "pointer",
                    transition: "background 0.15s, border-color 0.15s",
                  }}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <Label htmlFor="date">Start date</Label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="endDate">End date (optional)</Label>
            <Input
              id="endDate"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div>
          <Label htmlFor="startTime">Start time</Label>
          <Input
            id="startTime"
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="endTime">End time</Label>
          <Input
            id="endTime"
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            required
          />
        </div>
      </div>

      <div>
        <Label htmlFor="reason" srOnly>Name</Label>
        <Input
          id="reason"
          placeholder="Name"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
      </div>

      <BlockScopePicker
        therapies={therapies}
        selectedIds={therapyIds}
        onChange={setTherapyIds}
      />

      {isEdit ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Button type="button" variant="ghost" disabled={!changedSinceOpen} onClick={undo}>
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
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" disabled={pending || !savable}>
            {pending ? "Adding…" : "Add block-out"}
          </Button>
        </div>
      )}
    </form>
  );
}

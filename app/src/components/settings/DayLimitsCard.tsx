"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card, CardLabel } from "@/components/ui/Card";
import { Input, Label } from "@/components/ui/Input";
import { useVocab } from "@/components/providers/VocabProvider";
import { deleteDayLimitAction, saveDayLimitAction } from "@/app/settings/schedule/actions";
import { fullDate, weekdayShort } from "@/lib/booking/format";
import { WEEKDAY_PLURAL, limitSentence, type DayLimit } from "@/lib/scheduling/dayLimits";

const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Props {
  limits: DayLimit[];
  therapies: { id: number; name: string }[];
}

interface Draft {
  id: number | null;
  weekday: number | null;
  date: string | null;
  therapyIds: number[];
  max: string;
}

const hint: React.CSSProperties = { margin: "0 0 12px", fontSize: 12.5, lineHeight: 1.55, color: "var(--text-tertiary)" };
const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };

/**
 * Settings > Schedule: daily treatment limits (lib/scheduling/dayLimits).
 * Weekly limits per weekday, then limits on a date, which replace the weekly
 * limit they cover for that day. Each add or change saves with its own button.
 */
export function DayLimitsCard({ limits: initial, therapies }: Props) {
  const vocab = useVocab();
  const confirm = useConfirm();
  const [limits, setLimits] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const nameOf = new Map(therapies.map((t) => [t.id, t.name]));
  const names = (ids: number[]) => ids.map((id) => nameOf.get(id)).filter((n): n is string => Boolean(n));
  const dateLabel = (d: string | null) => (d ? `${weekdayShort(d)} ${fullDate(d)}` : "");
  const services = vocab.services.toLowerCase();

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await saveDayLimitAction({
        id: draft.id,
        weekday: draft.weekday,
        date: draft.date,
        therapyIds: draft.therapyIds,
        maxBookings: draft.max.trim() === "" ? NaN : Number(draft.max),
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const saved: DayLimit = { id: res.id, weekday: draft.weekday, date: draft.date, therapyIds: draft.therapyIds, maxBookings: Number(draft.max) };
      setLimits((prev) => (draft.id != null ? prev.map((l) => (l.id === draft.id ? saved : l)) : [...prev, saved]));
      setDraft(null);
      toast.success("Limit saved.");
    } catch {
      toast.error("Could not save the limit.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(l: DayLimit) {
    const ok = await confirm({
      title: "Remove this limit?",
      body: limitSentence(l, names(l.therapyIds), dateLabel(l.date)),
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await deleteDayLimitAction(l.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setLimits((prev) => prev.filter((x) => x.id !== l.id));
      if (draft?.id === l.id) setDraft(null);
      toast.success("Limit removed.");
    } catch {
      toast.error("Could not remove the limit.");
    } finally {
      setSaving(false);
    }
  }

  const edit = (l: DayLimit) => setDraft({ id: l.id, weekday: l.weekday, date: l.date, therapyIds: l.therapyIds, max: String(l.maxBookings) });

  function editor() {
    if (!draft) return null;
    const toggle = (id: number) =>
      setDraft((d) => (d ? { ...d, therapyIds: d.therapyIds.includes(id) ? d.therapyIds.filter((x) => x !== id) : [...d.therapyIds, id] } : d));
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "10px 0" }}>
        <div style={row}>
          <span style={{ fontSize: 13.5 }}>No more than</span>
          <Label htmlFor="day-limit-max" srOnly>
            Bookings
          </Label>
          <Input
            id="day-limit-max"
            type="number"
            min={0}
            value={draft.max}
            onChange={(e) => setDraft({ ...draft, max: e.target.value })}
            style={{ width: 90 }}
          />
          <span style={{ fontSize: 13.5 }}>
            bookings{draft.weekday != null ? ` on ${WEEKDAY_PLURAL[draft.weekday]}` : " on"}
          </span>
          {draft.weekday == null && (
            <>
              <Label htmlFor="day-limit-date" srOnly>
                Date
              </Label>
              <Input
                id="day-limit-date"
                type="date"
                value={draft.date ?? ""}
                onChange={(e) => setDraft({ ...draft, date: e.target.value || null })}
                style={{ width: 180 }}
              />
            </>
          )}
          <span style={{ fontSize: 13.5 }}>of:</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px" }} role="group" aria-label={vocab.services}>
          {therapies.map((t) => (
            <label key={t.id} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)" }}>
              <input type="checkbox" checked={draft.therapyIds.includes(t.id)} onChange={() => toggle(t.id)} />
              {t.name}
            </label>
          ))}
        </div>
        <div style={row}>
          <Button size="sm" onClick={save} loading={saving}>
            Save limit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  function limitRow(l: DayLimit) {
    if (draft?.id === l.id) return <div key={l.id}>{editor()}</div>;
    return (
      <div key={l.id} style={{ ...row, justifyContent: "space-between", padding: "4px 0" }}>
        <span style={{ fontSize: 13.5, color: "var(--text-primary)" }}>{limitSentence(l, names(l.therapyIds), dateLabel(l.date))}</span>
        <span style={row}>
          <Button size="sm" variant="ghost" onClick={() => edit(l)} disabled={saving}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => remove(l)} disabled={saving}>
            Remove
          </Button>
        </span>
      </div>
    );
  }

  const dated = limits.filter((l) => l.date != null).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const addingDate = draft != null && draft.id == null && draft.weekday == null;

  return (
    <>
      <Card>
        <CardLabel>Daily limits</CardLabel>
        <p style={hint}>
          Caps how many bookings of some {services} a day takes. Booking times stop being offered once the day is full.
          Staff can still book past a limit.
        </p>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {DAY_LABELS.map((label, dow) => {
            const mine = limits.filter((l) => l.date == null && l.weekday === dow);
            const adding = draft != null && draft.id == null && draft.weekday === dow;
            return (
              <div key={dow} style={{ padding: "10px 0", borderBottom: "1px solid var(--hairline)" }}>
                <div style={{ ...row, justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-primary)", fontSize: 14, fontWeight: 500 }}>{label}</span>
                  {!adding && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDraft({ id: null, weekday: dow, date: null, therapyIds: [], max: "" })}
                      disabled={saving}
                    >
                      Add limit
                    </Button>
                  )}
                </div>
                {mine.map(limitRow)}
                {adding && editor()}
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardLabel>Limits on a date</CardLabel>
        <p style={hint}>
          A limit on one date, such as 24 December. It replaces the weekly limit for the same {services} on that day.
        </p>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {dated.length === 0 && !addingDate && <p style={{ ...hint, margin: 0 }}>No date limits.</p>}
          {dated.map(limitRow)}
          {addingDate && editor()}
        </div>
        {!addingDate && (
          <div style={{ marginTop: 10 }}>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDraft({ id: null, weekday: null, date: null, therapyIds: [], max: "" })}
              disabled={saving}
            >
              Add date limit
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

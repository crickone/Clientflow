"use client";

import { useMemo, useState, useTransition } from "react";
import { ChevronDown, ChevronUp, Plus, Ruler, Scale, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { addBodyLogAction, deleteBodyLogAction } from "@/app/app/actions";
import { TrendChart } from "@/components/bodyscans/TrendChart";
import { PkCard, StatStrip } from "@/components/clientapp/programs/kit";
import {
  BODY_METRICS,
  formatBodyDelta,
  formatBodyValue,
  metricPoints,
  metricSummary,
  type BodyLogEntry,
  type BodyMetricKey,
} from "@/lib/bodyLogsModel";

function formatShortDay(isoDay: string): string {
  const d = new Date(`${isoDay}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });
}

const TAPE_METRICS = BODY_METRICS.filter((m) => m.key !== "weightKg");

export function BodyLogCard({
  initialLogs,
  today,
}: {
  initialLogs: BodyLogEntry[];
  today: string;
}) {
  const [logs, setLogs] = useState<BodyLogEntry[]>(initialLogs);
  const [formOpen, setFormOpen] = useState(false);
  const [tapeOpen, setTapeOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [pending, startTransition] = useTransition();

  const [day, setDay] = useState(today);
  const [values, setValues] = useState<Record<BodyMetricKey, string>>({
    weightKg: "",
    waistCm: "",
    hipsCm: "",
    chestCm: "",
    armCm: "",
    thighCm: "",
  });
  const [notes, setNotes] = useState("");

  const weightSummary = useMemo(() => metricSummary(logs, "weightKg"), [logs]);
  const waistSummary = useMemo(() => metricSummary(logs, "waistCm"), [logs]);
  const weightPoints = useMemo(() => metricPoints(logs, "weightKg"), [logs]);
  const waistPoints = useMemo(() => metricPoints(logs, "waistCm"), [logs]);

  const stripItems = useMemo(() => {
    const out: Array<{ label: string; value: string; sub?: string }> = [];
    if (weightSummary) {
      out.push({
        label: "Weight",
        value: formatBodyValue("weightKg", weightSummary.latest),
        sub: weightSummary.delta !== null ? `${formatBodyDelta("weightKg", weightSummary.delta)} overall` : undefined,
      });
    }
    if (waistSummary) {
      out.push({
        label: "Waist",
        value: formatBodyValue("waistCm", waistSummary.latest),
        sub: waistSummary.delta !== null ? `${formatBodyDelta("waistCm", waistSummary.delta)} overall` : undefined,
      });
    }
    return out;
  }, [weightSummary, waistSummary]);

  const resetForm = () => {
    setDay(today);
    setValues({ weightKg: "", waistCm: "", hipsCm: "", chestCm: "", armCm: "", thighCm: "" });
    setNotes("");
    setTapeOpen(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await addBodyLogAction({
        day,
        ...values,
        notes,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setLogs((prev) =>
        [res.entry, ...prev].sort((a, b) => b.loggedAt - a.loggedAt || b.id - a.id),
      );
      toast.success("Weigh-in saved.");
      resetForm();
      setFormOpen(false);
    });
  };

  const handleDelete = (id: number) => {
    startTransition(async () => {
      const res = await deleteBodyLogAction(id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setLogs((prev) => prev.filter((l) => l.id !== id));
      toast.success("Entry removed.");
    });
  };

  const visibleLogs = showAll ? logs : logs.slice(0, 5);

  return (
    <PkCard>
      <div className="pk-row" style={{ alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Scale size={16} style={{ color: "var(--text-secondary)" }} aria-hidden />
          <b style={{ fontSize: 15, color: "var(--text-primary)" }}>Weight & measurements</b>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((v) => !v)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "6px 11px",
            borderRadius: 999,
            fontSize: 12.5,
            fontWeight: 500,
            cursor: "pointer",
            border: formOpen ? "1px solid var(--hairline)" : "1px solid var(--text-primary)",
            background: formOpen ? "var(--surface-2)" : "var(--text-primary)",
            color: formOpen ? "var(--text-primary)" : "var(--surface-1)",
          }}
        >
          {formOpen ? "Close" : (
            <>
              <Plus size={13} aria-hidden />
              Log weigh-in
            </>
          )}
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            padding: 12,
            borderRadius: "var(--radius)",
            background: "var(--surface-2)",
            border: "1px solid var(--hairline)",
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <label style={fieldLabel}>
              <span>Weight (kg)</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min={20}
                max={350}
                placeholder="e.g. 78.4"
                value={values.weightKg}
                onChange={(e) => setValues((v) => ({ ...v, weightKg: e.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={fieldLabel}>
              <span>Date</span>
              <input
                type="date"
                value={day}
                max={today}
                onChange={(e) => setDay(e.target.value)}
                style={inputStyle}
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => setTapeOpen((v) => !v)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              alignSelf: "flex-start",
              background: "transparent",
              border: "none",
              padding: "2px 0",
              fontSize: 12.5,
              color: "var(--text-secondary)",
              cursor: "pointer",
            }}
          >
            <Ruler size={13} aria-hidden />
            Tape measurements (cm)
            {tapeOpen ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
          </button>

          {tapeOpen && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 10 }}>
              {TAPE_METRICS.map((m) => (
                <label key={m.key} style={fieldLabel}>
                  <span>
                    {m.label} ({m.unit})
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min={m.min}
                    max={m.max}
                    placeholder={m.placeholder}
                    value={values[m.key]}
                    onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value }))}
                    style={inputStyle}
                  />
                </label>
              ))}
            </div>
          )}

          <label style={fieldLabel}>
            <span>Notes (optional)</span>
            <input
              type="text"
              maxLength={300}
              placeholder="Morning fasted, post-training, etc."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              style={inputStyle}
            />
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setFormOpen(false);
              }}
              style={{
                padding: "7px 12px",
                borderRadius: "var(--radius)",
                border: "1px solid var(--hairline)",
                background: "transparent",
                color: "var(--text-secondary)",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending}
              style={{
                padding: "7px 14px",
                borderRadius: "var(--radius)",
                border: "none",
                background: "var(--text-primary)",
                color: "var(--surface-1)",
                fontSize: 13,
                fontWeight: 500,
                cursor: pending ? "wait" : "pointer",
                opacity: pending ? 0.6 : 1,
              }}
            >
              {pending ? "Saving…" : "Save entry"}
            </button>
          </div>
        </form>
      )}

      {logs.length === 0 ? (
        <span className="pk-small">
          Track your weigh-ins and tape measurements here to see your trend over time.
        </span>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {stripItems.length > 0 && <StatStrip items={stripItems} />}

          {weightPoints.length > 1 && (
            <div style={{ display: "grid", gap: 4 }}>
              <div className="pk-row">
                <span className="pk-muted">Weight trend</span>
                <b style={{ fontSize: 14, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
                  {formatBodyValue("weightKg", weightPoints[weightPoints.length - 1].value)}
                </b>
              </div>
              <TrendChart label="Weight" unit=" kg" points={weightPoints} height={105} />
            </div>
          )}

          {waistPoints.length > 1 && (
            <div style={{ display: "grid", gap: 4 }}>
              <div className="pk-row">
                <span className="pk-muted">Waist trend</span>
                <b style={{ fontSize: 14, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
                  {formatBodyValue("waistCm", waistPoints[waistPoints.length - 1].value)}
                </b>
              </div>
              <TrendChart label="Waist" unit=" cm" points={waistPoints} height={95} />
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {visibleLogs.map((entry) => {
              const pills = BODY_METRICS.filter((m) => entry[m.key] !== null).map(
                (m) => `${m.shortLabel} ${formatBodyValue(m.key, entry[m.key]!)}`,
              );
              return (
                <div
                  key={entry.id}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: "var(--radius)",
                    background: "var(--surface-2)",
                  }}
                >
                  <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
                      {formatShortDay(entry.day)}
                    </span>
                    <span style={{ fontSize: 12.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                      {pills.join(" · ")}
                    </span>
                    {entry.notes && (
                      <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>{entry.notes}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(entry.id)}
                    disabled={pending}
                    aria-label={`Delete entry from ${entry.day}`}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--text-tertiary)",
                      padding: 4,
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>

          {logs.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              style={{
                alignSelf: "flex-start",
                background: "transparent",
                border: "none",
                padding: 0,
                fontSize: 12.5,
                color: "var(--text-secondary)",
                cursor: "pointer",
                textDecoration: "underline",
              }}
            >
              {showAll ? "Show fewer" : `Show all ${logs.length} entries`}
            </button>
          )}
        </div>
      )}
    </PkCard>
  );
}

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 12,
  color: "var(--text-secondary)",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 14,
  boxSizing: "border-box",
};

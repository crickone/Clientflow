"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Loader2,
  MessageSquare,
  Phone,
  Receipt,
  Sparkles,
  Ticket,
  X,
} from "lucide-react";

import type { ClinicHomePayload } from "@/lib/clientapp/clinicHome";
import type {
  ClinicMassageBundleCard,
  ClinicTherapyOptionItem,
} from "@/lib/clientapp/clinicHomeModel";
import { dayLabel } from "@/components/clientapp/ui";

export interface ClinicQuickLink {
  key: string;
  href: string;
  label: string;
  count?: string;
  accent?: boolean;
  dot?: boolean;
  icon: "receipts" | "assistant" | "checkin" | "habits" | "scans";
}

interface BookingTarget {
  title: string;
  group: string;
  photoSrc: string | null;
  options: ClinicTherapyOptionItem[];
}

function StripIcon({ icon }: { icon: ClinicQuickLink["icon"] }) {
  const p = { size: 13.5, strokeWidth: 1.75 };
  switch (icon) {
    case "receipts":
      return <Receipt {...p} />;
    case "assistant":
      return <MessageSquare {...p} />;
    case "checkin":
      return <ClipboardCheck {...p} />;
    case "habits":
      return <CheckCircle2 {...p} />;
    case "scans":
      return <Activity {...p} />;
  }
}

function buildNextDays(count: number): Array<{ iso: string; dayShort: string; dayNum: string; isToday: boolean }> {
  const out: Array<{ iso: string; dayShort: string; dayNum: string; isToday: boolean }> = [];
  const base = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const iso = `${y}-${m}-${dd}`;
    const dayShort = i === 0 ? "Today" : d.toLocaleDateString("en-IE", { weekday: "short" });
    const dayNum = d.toLocaleDateString("en-IE", { day: "numeric", month: "short" });
    out.push({ iso, dayShort, dayNum, isToday: i === 0 });
  }
  return out;
}

/**
 * Native in-app 1:1 Clinic Self-Booking Slot Picker sheet.
 * Fetches live availability from `/api/app/appointments/free-slots` and books
 * directly via `POST /api/app/appointments` using matching credits or pay-at-clinic.
 */
function ClinicBookingSheet({
  target,
  onClose,
  onBooked,
}: {
  target: BookingTarget | null;
  onClose: () => void;
  onBooked: () => void;
}) {
  const days = useMemo(() => buildNextDays(14), []);
  const [selectedOptionId, setSelectedOptionId] = useState<number>(0);
  const [selectedDate, setSelectedDate] = useState<string>(() => days[0]?.iso ?? "");
  const [slots, setSlots] = useState<string[]>([]);
  const [closed, setClosed] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [useCredit, setUseCredit] = useState(true);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    date: string;
    startTime: string;
    endTime: string;
    therapyName: string;
    paidWithCredit: boolean;
  } | null>(null);

  useEffect(() => {
    if (!target) return;
    const first = target.options[0];
    setSelectedOptionId(first?.id ?? 0);
    setSelectedDate(days[0]?.iso ?? "");
    setSelectedTime(null);
    setUseCredit(Boolean(first && first.creditsLeft > 0));
    setNotes("");
    setSubmitError(null);
    setConfirmed(null);
  }, [target, days]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [target, onClose]);

  const activeOption = useMemo(() => {
    if (!target) return null;
    return target.options.find((o) => o.id === selectedOptionId) ?? target.options[0] ?? null;
  }, [target, selectedOptionId]);

  useEffect(() => {
    if (!target || !activeOption || !selectedDate || confirmed) return;
    let cancelled = false;
    setLoadingSlots(true);
    setSlotsError(null);
    setSelectedTime(null);

    fetch(
      `/api/app/appointments/free-slots?date=${encodeURIComponent(selectedDate)}&therapyId=${activeOption.id}`,
      { cache: "no-store" },
    )
      .then((res) => res.json())
      .then((json: { ok: boolean; slots?: string[]; closed?: boolean; error?: string }) => {
        if (cancelled) return;
        if (!json.ok) {
          setSlots([]);
          setClosed(false);
          setSlotsError(json.error || "Could not load available times.");
          return;
        }
        setSlots(json.slots ?? []);
        setClosed(Boolean(json.closed));
      })
      .catch(() => {
        if (!cancelled) {
          setSlots([]);
          setSlotsError("Connection interrupted. Please try again.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target, activeOption, selectedDate, confirmed]);

  if (!target || !activeOption) return null;

  async function handleConfirm() {
    if (!activeOption || !selectedTime || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/app/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          therapyId: activeOption.id,
          date: selectedDate,
          startTime: selectedTime,
          useCredit: activeOption.creditsLeft > 0 && useCredit,
          packageId: activeOption.creditsLeft > 0 && useCredit ? activeOption.matchingPackageId : null,
          notes: notes.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | {
            ok: true;
            date: string;
            startTime: string;
            endTime: string;
            therapyName: string;
            paidWithCredit: boolean;
          }
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !json || !json.ok) {
        setSubmitError(json && !json.ok && json.error ? json.error : "Could not complete that booking.");
        return;
      }
      setConfirmed({
        date: json.date,
        startTime: json.startTime,
        endTime: json.endTime,
        therapyName: json.therapyName,
        paidWithCredit: json.paidWithCredit,
      });
      onBooked();
    } catch {
      setSubmitError("Connection interrupted. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="la-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Book ${target.title}`}
      onClick={onClose}
    >
      <div className="la-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="la-sheet-head">
          <div style={{ minWidth: 0 }}>
            <div
              className="la-mono"
              style={{
                fontSize: 10.5,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--text-tertiary)",
              }}
            >
              {target.group} · {activeOption.durationLabel} · {activeOption.priceLabel}
            </div>
            <h2 className="la-display" style={{ margin: "2px 0 0", fontSize: 21, color: "var(--text-primary)" }}>
              {confirmed ? "Booking confirmed" : target.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="la-press"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
              color: "var(--text-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>

        <div className="la-sheet-body">
          {confirmed ? (
            <div style={{ display: "grid", gap: 14, padding: "8px 0" }}>
              <div
                style={{
                  padding: 16,
                  borderRadius: "var(--radius-lg)",
                  background: "var(--accent-soft)",
                  border: "1px solid var(--accent-ring)",
                  display: "grid",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-ink)", fontWeight: 700, fontSize: 14 }}>
                  <Check size={16} strokeWidth={2.5} />
                  <span>You are booked in</span>
                </div>
                <div className="la-display" style={{ fontSize: 19, color: "var(--text-primary)" }}>
                  {confirmed.therapyName}
                </div>
                <div className="la-mono" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  {dayLabel(confirmed.date, { weekday: "long", day: "numeric", month: "short" })} · {confirmed.startTime} to {confirmed.endTime}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {confirmed.paidWithCredit
                    ? "1 session credit reserved from your active pack."
                    : `Pay at clinic on arrival (${activeOption.priceLabel}).`}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="la-therapy-cta la-press"
                style={{ width: "100%", height: 44, fontSize: 13.5, border: "none", cursor: "pointer" }}
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Duration / variant pills when therapy family has multiple options */}
              {target.options.length > 1 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {target.options.map((opt) => {
                    const active = opt.id === activeOption.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSelectedOptionId(opt.id);
                          setUseCredit(opt.creditsLeft > 0);
                        }}
                        className="la-press"
                        style={{
                          padding: "7px 12px",
                          borderRadius: 8,
                          border: active ? "1px solid var(--accent)" : "1px solid var(--hairline-strong)",
                          background: active ? "var(--accent-soft)" : "var(--surface-1)",
                          color: active ? "var(--accent-ink)" : "var(--text-primary)",
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {opt.durationLabel} · {opt.priceLabel}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 14-day horizontal date selector */}
              <div style={{ display: "grid", gap: 6 }}>
                <div
                  className="la-mono"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.07em",
                    color: "var(--text-tertiary)",
                  }}
                >
                  Choose a day
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: 6,
                    overflowX: "auto",
                    paddingBottom: 4,
                    scrollbarWidth: "none",
                  }}
                >
                  {days.map((d) => {
                    const active = d.iso === selectedDate;
                    return (
                      <button
                        key={d.iso}
                        type="button"
                        onClick={() => setSelectedDate(d.iso)}
                        className="la-press"
                        style={{
                          flex: "0 0 auto",
                          minWidth: 66,
                          padding: "8px 10px",
                          borderRadius: 10,
                          border: active ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                          background: active ? "var(--accent)" : "var(--surface-1)",
                          color: active ? "var(--accent-contrast)" : "var(--text-primary)",
                          display: "grid",
                          gap: 2,
                          textAlign: "center",
                          cursor: "pointer",
                        }}
                      >
                        <span style={{ fontSize: 10.5, fontWeight: 700, opacity: active ? 0.92 : 0.65 }}>
                          {d.dayShort}
                        </span>
                        <span className="la-mono" style={{ fontSize: 12, fontWeight: 600 }}>
                          {d.dayNum}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live available times */}
              <div style={{ display: "grid", gap: 6 }}>
                <div
                  className="la-mono"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.07em",
                    color: "var(--text-tertiary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>Available times</span>
                  {!loadingSlots && slots.length > 0 && <span>{slots.length} open</span>}
                </div>

                {loadingSlots ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      padding: "22px 12px",
                      borderRadius: 10,
                      border: "1px solid var(--hairline)",
                      color: "var(--text-secondary)",
                      fontSize: 13,
                    }}
                  >
                    <Loader2 size={15} className="animate-spin" />
                    <span>Checking live room availability...</span>
                  </div>
                ) : slotsError ? (
                  <div
                    style={{
                      padding: "14px 12px",
                      borderRadius: 10,
                      border: "1px solid var(--hairline)",
                      color: "var(--text-secondary)",
                      fontSize: 13,
                    }}
                  >
                    {slotsError}
                  </div>
                ) : slots.length === 0 ? (
                  <div
                    style={{
                      padding: "18px 12px",
                      borderRadius: 10,
                      border: "1px solid var(--hairline)",
                      color: "var(--text-secondary)",
                      fontSize: 13,
                      textAlign: "center",
                    }}
                  >
                    {closed
                      ? "Closed on this day. Pick another date above."
                      : "No open times left on this day. Pick another date above."}
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                      gap: 7,
                      maxHeight: 184,
                      overflowY: "auto",
                      paddingRight: 2,
                    }}
                  >
                    {slots.map((time) => {
                      const active = selectedTime === time;
                      return (
                        <button
                          key={time}
                          type="button"
                          onClick={() => setSelectedTime(time)}
                          className="la-mono la-press"
                          style={{
                            height: 38,
                            borderRadius: 8,
                            border: active ? "1px solid var(--accent)" : "1px solid var(--hairline-strong)",
                            background: active ? "var(--accent)" : "var(--surface-1)",
                            color: active ? "var(--accent-contrast)" : "var(--text-primary)",
                            fontSize: 12.5,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          {time}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Payment option: matching credit vs pay at clinic */}
              {activeOption.creditsLeft > 0 ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setUseCredit(true)}
                    className="la-press"
                    style={{
                      padding: "10px 11px",
                      borderRadius: 10,
                      border: useCredit ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                      background: useCredit ? "var(--accent-soft)" : "var(--surface-1)",
                      color: useCredit ? "var(--accent-ink)" : "var(--text-secondary)",
                      fontSize: 12.5,
                      fontWeight: 600,
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div>Use 1 credit</div>
                    <div className="la-mono" style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>
                      {activeOption.creditsLeft} left
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseCredit(false)}
                    className="la-press"
                    style={{
                      padding: "10px 11px",
                      borderRadius: 10,
                      border: !useCredit ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                      background: !useCredit ? "var(--accent-soft)" : "var(--surface-1)",
                      color: !useCredit ? "var(--accent-ink)" : "var(--text-secondary)",
                      fontSize: 12.5,
                      fontWeight: 600,
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div>Pay at clinic</div>
                    <div className="la-mono" style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>
                      {activeOption.priceLabel}
                    </div>
                  </button>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "var(--surface-1)",
                    border: "1px solid var(--hairline)",
                    fontSize: 12.5,
                    color: "var(--text-secondary)",
                  }}
                >
                  <Clock size={14} strokeWidth={1.8} />
                  <span>Pay at clinic on arrival ({activeOption.priceLabel})</span>
                </div>
              )}

              {/* Optional short note */}
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note for your therapist..."
                maxLength={240}
                style={{
                  width: "100%",
                  height: 40,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  fontFamily: "inherit",
                }}
              />

              {submitError && (
                <div style={{ fontSize: 12.5, color: "#dc2626", fontWeight: 500 }} role="alert">
                  {submitError}
                </div>
              )}

              <button
                type="button"
                disabled={!selectedTime || submitting}
                onClick={handleConfirm}
                className="la-therapy-cta la-press"
                style={{
                  width: "100%",
                  height: 44,
                  fontSize: 13.5,
                  border: "none",
                  cursor: !selectedTime || submitting ? "not-allowed" : "pointer",
                  opacity: !selectedTime || submitting ? 0.55 : 1,
                }}
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Booking...</span>
                  </>
                ) : selectedTime ? (
                  <span>
                    Confirm {selectedTime} ·{" "}
                    {activeOption.creditsLeft > 0 && useCredit ? "Use 1 credit" : activeOption.priceLabel}
                  </span>
                ) : (
                  <span>Select a time to book</span>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function MassagePickerSheet({
  open,
  onClose,
  bundle,
  onSelectOnline,
}: {
  open: boolean;
  onClose: () => void;
  bundle: ClinicMassageBundleCard;
  onSelectOnline: (target: BookingTarget) => void;
}) {
  const [selectedId, setSelectedId] = useState<number>(() => bundle.options[0]?.id ?? 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || bundle.options.length === 0) return null;

  const selected = bundle.options.find((o) => o.id === selectedId) ?? bundle.options[0]!;

  function openOnlinePicker() {
    onClose();
    onSelectOnline({
      title: selected.baseName,
      group: selected.group,
      photoSrc: selected.photoSrc,
      options: [
        {
          id: selected.id,
          name: selected.name,
          durationMinutes: selected.durationMinutes,
          durationLabel: selected.durationLabel,
          priceEur: selected.priceEur,
          priceLabel: selected.priceLabel,
          creditsLeft: selected.creditsLeft,
          matchingPackageId: selected.matchingPackageId,
        },
      ],
    });
  }

  return (
    <div
      className="la-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Choose ${bundle.title.toLowerCase()}`}
      onClick={onClose}
    >
      <div className="la-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="la-sheet-head">
          <div style={{ minWidth: 0 }}>
            <div
              className="la-mono"
              style={{
                fontSize: 10.5,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--text-tertiary)",
              }}
            >
              {bundle.treatmentCount} treatments available
            </div>
            <h2 className="la-display" style={{ margin: "2px 0 0", fontSize: 21, color: "var(--text-primary)" }}>
              {bundle.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="la-press"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
              color: "var(--text-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>

        <div className="la-sheet-body">
          {/* Massage dropdown selector */}
          <div style={{ display: "grid", gap: 6 }}>
            <label
              htmlFor="clinic-massage-select"
              className="la-mono"
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                color: "var(--text-tertiary)",
              }}
            >
              Select treatment
            </label>
            <div style={{ position: "relative" }}>
              <select
                id="clinic-massage-select"
                value={selected.id}
                onChange={(e) => setSelectedId(Number(e.target.value))}
                style={{
                  width: "100%",
                  height: 44,
                  padding: "0 38px 0 13px",
                  borderRadius: "var(--radius-lg)",
                  border: "1px solid var(--hairline-strong)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 600,
                  appearance: "none",
                  WebkitAppearance: "none",
                  cursor: "pointer",
                }}
              >
                {bundle.options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name} · {opt.priceLabel}
                    {opt.creditsLeft > 0 ? ` (${opt.creditsLeft} left)` : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                strokeWidth={1.8}
                aria-hidden
                style={{
                  position: "absolute",
                  right: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-secondary)",
                  pointerEvents: "none",
                }}
              />
            </div>
          </div>

          {/* Selected massage visual preview card */}
          <div className="la-therapy-card" style={{ minHeight: 176 }}>
            {selected.photoSrc && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={selected.photoSrc} alt={selected.baseName} className="la-therapy-photo" />
            )}
            <div className="la-therapy-scrim" aria-hidden />
            <div className="la-therapy-top">
              <span className="la-hero-badge">
                {selected.group} · {selected.durationLabel}
              </span>
              {selected.creditsLeft > 0 ? (
                <span className="la-hero-badge la-hero-badge--accent">
                  <Sparkles size={11} strokeWidth={2} />
                  {selected.hasUnusedCreditPack
                    ? `Unused · ${selected.creditsLeft} left`
                    : `${selected.creditsLeft} ${selected.creditsLeft === 1 ? "credit" : "credits"} left`}
                </span>
              ) : (
                <span className="la-hero-badge">{selected.priceLabel}</span>
              )}
            </div>
            <div className="la-therapy-bottom" style={{ marginTop: 22 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="la-display la-therapy-title">{selected.baseName}</div>
                <p className="la-therapy-desc">
                  {selected.description ?? `${selected.durationLabel} · ${selected.priceLabel}`}
                </p>
              </div>
            </div>
          </div>

          {/* Primary booking action for the selected massage */}
          {selected.ctaKind === "call" ? (
            <div style={{ display: "grid", gap: 8 }}>
              <a
                href={selected.ctaHref}
                className="la-therapy-cta la-press"
                style={{ width: "100%", height: 44, fontSize: 13.5 }}
              >
                <Phone size={15} strokeWidth={2} />
                <span>
                  {selected.ctaLabel} · {selected.priceLabel}
                </span>
              </a>
              <button
                type="button"
                onClick={openOnlinePicker}
                className="la-press"
                style={{
                  width: "100%",
                  height: 40,
                  borderRadius: "var(--radius-lg)",
                  border: "1px solid var(--hairline-strong)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Or pick a live time online
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openOnlinePicker}
              className="la-therapy-cta la-press"
              style={{ width: "100%", height: 44, fontSize: 13.5, border: "none", cursor: "pointer" }}
            >
              <span>
                {selected.ctaLabel} · {selected.priceLabel}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Dedicated Health & Wellness Clinic Home screen:
 * 1. Smart Clinic Top Strip (Receipts, Ask, Check-in, Habits, Scans)
 * 2. Prominent Credits & Open/Unused Packages header card
 * 3. Next booked appointment banner (when scheduled)
 * 4. Individual Equipment Photo Cards (HBOT, Infrared, PEMF) opening native 1:1 slot booking
 *    + ONE unified Massage & Therapies card with dropdown selector
 */
export function ClinicHomeExperience({
  greetingText,
  dateLine,
  quickLinks,
  clinic,
}: {
  greetingText: string;
  dateLine: string;
  quickLinks: ClinicQuickLink[];
  clinic: ClinicHomePayload;
}) {
  const router = useRouter();
  const [massageOpen, setMassageOpen] = useState(false);
  const [bookingTarget, setBookingTarget] = useState<BookingTarget | null>(null);

  const { credits, nextAppointment, therapies, massageBundle } = clinic;
  const totalCardCount = therapies.length + (massageBundle ? 1 : 0);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* 1. Smart Clinic Functional Strip */}
      {quickLinks.length > 0 && (
        <div className="la-strip" role="toolbar" aria-label="Quick actions">
          {quickLinks.map((q) => (
            <Link
              key={q.key}
              href={q.href}
              className={`la-chip la-press ${q.accent ? "is-accent" : ""}`}
            >
              {q.dot && <span className="la-chip-dot" aria-hidden />}
              <StripIcon icon={q.icon} />
              <span>{q.label}</span>
              {q.count && <span className="la-chip-count">{q.count}</span>}
            </Link>
          ))}
        </div>
      )}

      {/* 2. Top Credits & Open / Unused Packages Card */}
      <section className="la-clinic-credits" aria-label="Your credits and packages">
        <div className="la-clinic-credits-top">
          <div style={{ minWidth: 0 }}>
            <div className="la-mono la-clinic-date">{dateLine}</div>
            <h1 className="la-display la-clinic-greet">{greetingText}</h1>
          </div>
          <Link href="/app/membership" className="la-clinic-manage la-press">
            <span>Credits</span>
            <ChevronRight size={14} strokeWidth={1.8} />
          </Link>
        </div>

        <div className="la-clinic-balance">
          <div className="la-clinic-balance-main">
            <span className="la-mono la-clinic-balance-num">
              {credits.hasUnlimited ? "∞" : credits.totalCreditsLeft}
            </span>
            <div style={{ display: "grid", gap: 1 }}>
              <span className="la-clinic-balance-lbl">
                {credits.hasUnlimited
                  ? "Unlimited sessions active"
                  : credits.totalCreditsLeft === 1
                    ? "Session credit available"
                    : "Session credits available"}
              </span>
              <span className="la-clinic-balance-sub">
                {credits.openCount === 0
                  ? "No open packages right now"
                  : credits.unusedCount > 0
                    ? `${credits.openCount} open ${credits.openCount === 1 ? "package" : "packages"} · ${credits.unusedCount} unused`
                    : `${credits.openCount} open ${credits.openCount === 1 ? "package" : "packages"} ready to book`}
              </span>
            </div>
          </div>
        </div>

        {credits.packages.length > 0 && (
          <div className="la-clinic-packs">
            {credits.packages.map((pkg) => {
              const pct =
                pkg.unlimited || pkg.total <= 0
                  ? 100
                  : Math.round((pkg.remaining / pkg.total) * 100);
              return (
                <Link key={pkg.id} href="/app/membership" className="la-clinic-pack la-press">
                  <div className="la-clinic-pack-head">
                    <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                      <Ticket size={14} strokeWidth={1.75} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
                      <span className="la-clinic-pack-name">{pkg.name}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      {pkg.isUnused && (
                        <span className="la-mono la-clinic-tag la-clinic-tag--unused">Unused</span>
                      )}
                      <span className="la-mono la-clinic-tag">
                        {pkg.unlimited ? "Unlimited" : `${pkg.remaining}/${pkg.total} left`}
                      </span>
                    </div>
                  </div>
                  {!pkg.unlimited && (
                    <div className="la-clinic-pack-bar" aria-hidden>
                      <span style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  )}
                  <div className="la-clinic-pack-meta">
                    <span>
                      {pkg.isUnused
                        ? "Not started yet"
                        : pkg.unlimited
                          ? "Active pass"
                          : `${pkg.used} of ${pkg.total} used`}
                    </span>
                    {pkg.expiryDate && (
                      <span>
                        Valid until {dayLabel(pkg.expiryDate, { day: "numeric", month: "short", year: "numeric" })}
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Next Booked Clinic Appointment */}
      {nextAppointment && (
        <Link href="/app/concierge" className="la-goal-strip la-press">
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid var(--accent-ring)",
              color: "var(--accent-ink)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Calendar size={16} strokeWidth={1.75} />
          </span>
          <div className="la-goal-copy">
            <div className="la-mono" style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--accent-ink)" }}>
              Next visit · {nextAppointment.status}
            </div>
            <div className="la-goal-title">
              {nextAppointment.therapyNames.length > 0 ? nextAppointment.therapyNames.join(" + ") : "Clinic appointment"}
            </div>
            <div className="la-goal-sub la-mono">
              {dayLabel(nextAppointment.date, { weekday: "short", day: "numeric", month: "short" })} · {nextAppointment.startTime}
              {clinic.upcomingCount > 1 ? ` · ${clinic.upcomingCount} upcoming` : ""}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {/* 4. Equipment Cards + Single Massage & Therapies Card */}
      {totalCardCount > 0 && (
        <section style={{ display: "grid", gap: 10 }} aria-label="Therapies and equipment">
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
            <h2 className="la-display" style={{ margin: 0, fontSize: 20, color: "var(--text-primary)" }}>
              Therapies
            </h2>
            <span className="la-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
              {totalCardCount} {totalCardCount === 1 ? "room" : "rooms & therapies"}
            </span>
          </div>

          <div className="la-clinic-cards">
            {therapies.map((t) => {
              const isSelfBook = t.ctaKind === "self_book" && t.options.length > 0;
              return (
                <article key={t.key} className="la-therapy-card">
                  {t.photoSrc && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={t.photoSrc} alt={t.name} className="la-therapy-photo" loading="lazy" />
                  )}
                  <div className="la-therapy-scrim" aria-hidden />

                  <div className="la-therapy-top">
                    <span className="la-hero-badge">
                      {t.group} · {t.durationLabel}
                    </span>
                    {t.creditsLeft > 0 ? (
                      <span className="la-hero-badge la-hero-badge--accent">
                        <Sparkles size={11} strokeWidth={2} />
                        {t.hasUnusedCreditPack
                          ? `Unused · ${t.creditsLeft} left`
                          : `${t.creditsLeft} ${t.creditsLeft === 1 ? "credit" : "credits"} left`}
                      </span>
                    ) : (
                      <span className="la-hero-badge">{t.priceLabel}</span>
                    )}
                  </div>

                  <div className="la-therapy-bottom">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <h3 className="la-display la-therapy-title">{t.name}</h3>
                      {t.description ? (
                        <p className="la-therapy-desc">{t.description}</p>
                      ) : (
                        <p className="la-therapy-desc">
                          {t.durationLabel} · {t.priceLabel}
                        </p>
                      )}
                    </div>

                    {isSelfBook ? (
                      <button
                        type="button"
                        onClick={() =>
                          setBookingTarget({
                            title: t.name,
                            group: t.group,
                            photoSrc: t.photoSrc,
                            options: t.options,
                          })
                        }
                        className="la-therapy-cta la-press"
                        style={{ border: "none", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        <span>{t.ctaLabel}</span>
                      </button>
                    ) : t.ctaKind === "call" || t.ctaKind === "book" ? (
                      <a
                        href={t.ctaHref}
                        target={t.ctaKind === "book" ? "_blank" : undefined}
                        rel={t.ctaKind === "book" ? "noopener noreferrer" : undefined}
                        className="la-therapy-cta la-press"
                      >
                        {t.ctaKind === "call" && <Phone size={13} strokeWidth={2} />}
                        <span>{t.ctaLabel}</span>
                      </a>
                    ) : (
                      <Link href={t.ctaHref} className="la-therapy-cta la-press">
                        <span>{t.ctaLabel}</span>
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}

            {massageBundle && (
              <button
                type="button"
                onClick={() => setMassageOpen(true)}
                className="la-therapy-card la-press"
                style={{ width: "100%", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
              >
                {massageBundle.photoSrc && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={massageBundle.photoSrc} alt={massageBundle.title} className="la-therapy-photo" loading="lazy" />
                )}
                <div className="la-therapy-scrim" aria-hidden />

                <div className="la-therapy-top">
                  <span className="la-hero-badge">
                    {massageBundle.treatmentCount} Treatments
                  </span>
                  {massageBundle.creditsLeft > 0 ? (
                    <span className="la-hero-badge la-hero-badge--accent">
                      <Sparkles size={11} strokeWidth={2} />
                      {massageBundle.hasUnusedCreditPack
                        ? `Unused · ${massageBundle.creditsLeft} left`
                        : `${massageBundle.creditsLeft} ${massageBundle.creditsLeft === 1 ? "credit" : "credits"} left`}
                    </span>
                  ) : (
                    <span className="la-hero-badge">{massageBundle.priceLabel}</span>
                  )}
                </div>

                <div className="la-therapy-bottom">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h3 className="la-display la-therapy-title">{massageBundle.title}</h3>
                    <p className="la-therapy-desc">{massageBundle.subtitle}</p>
                  </div>
                  <span className="la-therapy-cta">
                    <span>Choose</span>
                    <ChevronRight size={14} strokeWidth={2} />
                  </span>
                </div>
              </button>
            )}
          </div>
        </section>
      )}

      {massageBundle && (
        <MassagePickerSheet
          open={massageOpen}
          onClose={() => setMassageOpen(false)}
          bundle={massageBundle}
          onSelectOnline={(target) => setBookingTarget(target)}
        />
      )}

      <ClinicBookingSheet
        target={bookingTarget}
        onClose={() => setBookingTarget(null)}
        onBooked={() => router.refresh()}
      />
    </div>
  );
}

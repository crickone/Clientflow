"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  Check,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  formatShortDay,
  isValidHmTime,
  isValidIsoDate,
  pickNearestFreeSlots,
  type SmartActionKind,
  type SmartActionSuggestion,
  type SmartSlotCheck,
  type SmartTherapyOption,
  type SmartUpcomingAppointment,
} from "@/lib/chatActions/model";
import type { UsablePackageHint } from "@/lib/chatActions/extract";

type PaymentMode = "unpaid" | "package" | "cash" | "card" | "bank_transfer";

interface SuggestResponse {
  ok: true;
  enabled: boolean;
  actions: SmartActionSuggestion[];
  therapies: SmartTherapyOption[];
  upcoming: SmartUpcomingAppointment[];
  usablePackages: UsablePackageHint[];
  contactFirstName: string | null;
  todayIso: string;
}

interface FreeSlotsResponse {
  ok: boolean;
  closed?: boolean;
  slots?: Array<{ time: string; free: boolean; reason?: string; canOverride?: boolean }>;
}

const KIND_ICON: Record<SmartActionKind, typeof CalendarPlus> = {
  book: CalendarPlus,
  reschedule: CalendarClock,
  cancel: CalendarX2,
  confirm: CalendarCheck2,
};

const fieldInputStyle: React.CSSProperties = {
  borderRadius: 7,
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  padding: "5px 8px",
  fontSize: 12.5,
  width: "100%",
  minWidth: 0,
};

/**
 * Contextual Smart Actions strip shown right above the chat composer when AI
 * spots a booking, reschedule, cancellation, or confirmation request.
 */
export function SmartActionsBar({
  kind,
  contactId,
  messageSignal,
  onDraftReply,
  onActionDone,
}: {
  kind: "lead" | "client";
  contactId: number;
  /** Changes whenever new messages arrive or are sent (e.g. `messages.length`). */
  messageSignal: number;
  /** Drops a pre-written confirmation reply into the composer (never auto-sends). */
  onDraftReply?: (reply: string) => void;
  /** Optional hook after an action executes (e.g. refresh parent view). */
  onActionDone?: () => void;
}) {
  const router = useRouter();
  const [data, setData] = useState<SuggestResponse | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);

  // Editable draft state for the currently expanded confirm card
  const [therapyId, setTherapyId] = useState<number | "">("");
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [appointmentId, setAppointmentId] = useState<number | "">("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("unpaid");
  const [dropReply, setDropReply] = useState(true);
  const [slotCheck, setSlotCheck] = useState<SmartSlotCheck | null>(null);
  const [checkingSlot, setCheckingSlot] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [canOverride, setCanOverride] = useState(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  const fetchIdRef = useRef(0);

  useEffect(() => {
    setActiveId(null);
    setDismissedIds(new Set());
  }, [kind, contactId]);

  useEffect(() => {
    if (!contactId || messageSignal <= 0) {
      setData(null);
      return;
    }
    const reqId = ++fetchIdRef.current;
    const timer = setTimeout(() => {
      fetch("/api/chat-actions/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, contactId }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((res: SuggestResponse | null) => {
          if (reqId !== fetchIdRef.current || !res || !res.ok) return;
          setData(res);
        })
        .catch(() => {});
    }, 180);

    return () => clearTimeout(timer);
  }, [kind, contactId, messageSignal]);

  const visibleActions = useMemo(() => {
    if (!data?.enabled) return [];
    return data.actions.filter((a) => !dismissedIds.has(a.id));
  }, [data, dismissedIds]);

  const activeAction = useMemo(
    () => visibleActions.find((a) => a.id === activeId) ?? null,
    [visibleActions, activeId],
  );

  const matchingPackage = useMemo(() => {
    if (!data || !therapyId) return null;
    return data.usablePackages.find((p) => p.therapyId === Number(therapyId)) ?? null;
  }, [data, therapyId]);

  const openAction = (action: SmartActionSuggestion) => {
    if (activeId === action.id) {
      setActiveId(null);
      return;
    }
    setActiveId(action.id);
    const tid = action.therapyId ?? data?.therapies[0]?.id ?? "";
    setTherapyId(tid);
    setDate(action.date ?? data?.todayIso ?? "");
    const suggestedTime =
      action.startTime ??
      (action.slotCheck?.nearestFreeSlots?.[0] || "");
    setStartTime(suggestedTime);
    setAppointmentId(action.appointmentId ?? data?.upcoming[0]?.id ?? "");
    const pkg = tid ? data?.usablePackages.find((p) => p.therapyId === Number(tid)) : null;
    setPaymentMode(pkg ? "package" : "unpaid");
    setSlotCheck(action.slotCheck ?? null);
    setCanOverride(Boolean(action.slotCheck?.canOverride));
    setOverrideError(null);
    setDropReply(true);
  };

  // Live availability re-check whenever staff tweaks therapy / date / time inside the card
  useEffect(() => {
    if (!activeAction || (activeAction.kind !== "book" && activeAction.kind !== "reschedule")) return;
    if (!isValidIsoDate(date)) {
      setSlotCheck(null);
      return;
    }

    const therapy =
      activeAction.kind === "book"
        ? data?.therapies.find((t) => t.id === Number(therapyId)) ?? null
        : null;
    const appt =
      activeAction.kind === "reschedule"
        ? data?.upcoming.find((u) => u.id === Number(appointmentId)) ?? null
        : null;
    const duration = therapy?.durationMinutes ?? appt?.durationMinutes ?? activeAction.durationMinutes ?? 60;
    const tids =
      activeAction.kind === "book"
        ? therapy
          ? [therapy.id]
          : []
        : appt?.therapyIds ?? [];

    let cancelled = false;
    setCheckingSlot(true);
    setOverrideError(null);
    const params = new URLSearchParams({
      date,
      duration: String(duration),
      ...(tids.length ? { therapyIds: tids.join(",") } : {}),
    });
    fetch(`/api/appointments/free-slots?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res: FreeSlotsResponse | null) => {
        if (cancelled || !res || !res.ok) return;
        if (res.closed) {
          setSlotCheck({ available: false, closed: true, reason: "Closed on this day.", nearestFreeSlots: [] });
          setCanOverride(false);
          return;
        }
        const slots = res.slots ?? [];
        const nearest = pickNearestFreeSlots(slots, startTime, 4);
        if (!isValidHmTime(startTime)) {
          setSlotCheck({
            available: false,
            reason: nearest.length ? "Pick a free time below." : "No free slots on this day.",
            nearestFreeSlots: nearest,
          });
          setCanOverride(false);
          return;
        }
        const exact = slots.find((s) => s.time === startTime);
        if (exact) {
          setSlotCheck({
            available: exact.free,
            reason: exact.reason,
            canOverride: exact.canOverride,
            nearestFreeSlots: nearest,
          });
          setCanOverride(Boolean(exact.canOverride));
        } else {
          // Off-grid custom time typed by hand: allow submission, server check() validates
          setSlotCheck({
            available: true,
            nearestFreeSlots: nearest,
          });
          setCanOverride(false);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCheckingSlot(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeAction, therapyId, date, startTime, appointmentId, data]);

  const execute = async (override = false) => {
    if (!activeAction) return;
    setExecuting(true);
    setOverrideError(null);
    try {
      const res = await fetch("/api/chat-actions/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: activeAction.kind,
          contactKind: kind,
          contactId,
          therapyId: therapyId ? Number(therapyId) : null,
          date: date || null,
          startTime: startTime || null,
          appointmentId: appointmentId ? Number(appointmentId) : null,
          paymentMode,
          packageId: paymentMode === "package" && matchingPackage ? matchingPackage.id : null,
          override,
        }),
      });
      const json = (await res.json()) as
        | { ok: true; summary: string; replyDraft?: string }
        | { ok: false; error: string; canOverride?: boolean };

      if (!res.ok || !json.ok) {
        const err = !json.ok ? json.error : "Action failed.";
        if (!json.ok && json.canOverride) {
          setCanOverride(true);
          setOverrideError(err);
        } else {
          toast.error(err);
        }
        return;
      }

      toast.success(json.summary);
      if (dropReply && json.replyDraft && onDraftReply) {
        onDraftReply(json.replyDraft);
      }
      setDismissedIds((prev) => new Set([...prev, activeAction.id]));
      setActiveId(null);
      onActionDone?.();
      router.refresh();
    } catch {
      toast.error("Couldn't complete that action.");
    } finally {
      setExecuting(false);
    }
  };

  if (visibleActions.length === 0) return null;

  return (
    <div
      style={{
        borderTop: "1px solid var(--hairline)",
        background: "var(--surface-2)",
        padding: "8px 12px",
        display: "grid",
        gap: 8,
      }}
    >
      {/* Pills strip */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
            fontWeight: 600,
            color: "var(--text-tertiary)",
            marginRight: 2,
          }}
        >
          <Sparkles size={12} /> Smart actions
        </span>
        {visibleActions.map((a) => {
          const Icon = KIND_ICON[a.kind];
          const isOpen = activeId === a.id;
          const dotColor =
            a.slotCheck == null
              ? null
              : a.slotCheck.available
                ? "#22c55e"
                : "#f59e0b";
          return (
            <div
              key={a.id}
              style={{
                display: "inline-flex",
                alignItems: "center",
                borderRadius: 999,
                border: isOpen ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                background: isOpen ? "var(--surface-1)" : "var(--surface-3, var(--surface-1))",
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                onClick={() => openAction(a)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "4px 9px 4px 10px",
                  border: "none",
                  background: "transparent",
                  color: "var(--text-primary)",
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
                title={a.reason}
              >
                <Icon size={12.5} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span>{a.label}</span>
                {dotColor && (
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: dotColor,
                      flexShrink: 0,
                    }}
                    title={a.slotCheck?.available ? "Slot free" : a.slotCheck?.reason || "Pick a time"}
                  />
                )}
              </button>
              <button
                type="button"
                aria-label="Dismiss suggestion"
                onClick={() => {
                  setDismissedIds((prev) => new Set([...prev, a.id]));
                  if (activeId === a.id) setActiveId(null);
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "4px 7px 4px 2px",
                  border: "none",
                  background: "transparent",
                  color: "var(--text-tertiary)",
                  cursor: "pointer",
                }}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Inline confirm card */}
      {activeAction && data && (
        <div
          style={{
            borderRadius: 10,
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            padding: "10px 12px",
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
            <div style={{ display: "grid", gap: 2 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
                {activeAction.kind === "book"
                  ? "Quick-book appointment"
                  : activeAction.kind === "reschedule"
                    ? "Reschedule appointment"
                    : activeAction.kind === "cancel"
                      ? "Cancel appointment"
                      : "Confirm upcoming appointment"}
              </span>
              <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>{activeAction.reason}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveId(null)}
              aria-label="Close"
              style={{
                border: "none",
                background: "transparent",
                color: "var(--text-tertiary)",
                cursor: "pointer",
                padding: 2,
              }}
            >
              <X size={14} />
            </button>
          </div>

          {activeAction.kind === "book" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
              <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                Treatment
                <select
                  value={therapyId}
                  onChange={(e) => {
                    const nextId = e.target.value ? Number(e.target.value) : "";
                    setTherapyId(nextId);
                    const pkg = nextId ? data.usablePackages.find((p) => p.therapyId === Number(nextId)) : null;
                    setPaymentMode(pkg ? "package" : "unpaid");
                  }}
                  style={fieldInputStyle}
                >
                  <option value="">Choose treatment…</option>
                  {data.therapies.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.durationMinutes}m · €{t.priceEur})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                Date
                <input
                  type="date"
                  value={date}
                  min={data.todayIso}
                  onChange={(e) => setDate(e.target.value)}
                  style={fieldInputStyle}
                />
              </label>

              <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                Time
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  style={fieldInputStyle}
                />
              </label>

              <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                Payment
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                  style={fieldInputStyle}
                >
                  {matchingPackage && (
                    <option value="package">
                      Prepaid: {matchingPackage.packageName} ({matchingPackage.available} left)
                    </option>
                  )}
                  <option value="unpaid">Pay at clinic (unpaid)</option>
                  <option value="card">Paid now — Card</option>
                  <option value="cash">Paid now — Cash</option>
                  <option value="bank_transfer">Paid now — Transfer</option>
                </select>
              </label>
            </div>
          )}

          {activeAction.kind === "reschedule" && (
            <div style={{ display: "grid", gap: 8 }}>
              {data.upcoming.length > 1 && (
                <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                  Appointment to move
                  <select
                    value={appointmentId}
                    onChange={(e) => setAppointmentId(Number(e.target.value))}
                    style={fieldInputStyle}
                  >
                    {data.upcoming.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.therapyNames} — {formatShortDay(u.date)} at {u.startTime}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {data.upcoming.length === 1 && (
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  Moving <strong>{data.upcoming[0].therapyNames}</strong> from{" "}
                  {formatShortDay(data.upcoming[0].date)} at {data.upcoming[0].startTime}
                </div>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                  New date
                  <input
                    type="date"
                    value={date}
                    min={data.todayIso}
                    onChange={(e) => setDate(e.target.value)}
                    style={fieldInputStyle}
                  />
                </label>
                <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--text-tertiary)" }}>
                  New time
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    style={fieldInputStyle}
                  />
                </label>
              </div>
            </div>
          )}

          {(activeAction.kind === "cancel" || activeAction.kind === "confirm") && (
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              {activeAction.therapyName || "Appointment"} on{" "}
              <strong>{activeAction.currentDate ? formatShortDay(activeAction.currentDate) : ""}</strong> at{" "}
              <strong>{activeAction.currentStartTime}</strong>
            </div>
          )}

          {/* Live availability indicator + nearest free time chips */}
          {(activeAction.kind === "book" || activeAction.kind === "reschedule") && (
            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, flexWrap: "wrap" }}>
                {checkingSlot ? (
                  <span style={{ color: "var(--text-tertiary)" }}>Checking diary availability…</span>
                ) : slotCheck?.available ? (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#22c55e", fontWeight: 500 }}>
                    <Check size={13} /> Slot free
                  </span>
                ) : slotCheck ? (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#f59e0b", fontWeight: 500 }}>
                    <AlertCircle size={13} /> {overrideError || slotCheck.reason || "Slot unavailable"}
                  </span>
                ) : null}
              </div>

              {slotCheck && !slotCheck.available && slotCheck.nearestFreeSlots.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>Free times:</span>
                  {slotCheck.nearestFreeSlots.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setStartTime(t)}
                      style={{
                        borderRadius: 6,
                        border: "1px solid var(--hairline)",
                        background: startTime === t ? "var(--accent)" : "var(--surface-2)",
                        color: startTime === t ? "var(--accent-contrast)" : "var(--text-primary)",
                        padding: "2px 8px",
                        fontSize: 11.5,
                        fontWeight: 500,
                        cursor: "pointer",
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Footer: confirmation reply toggle + Execute button */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            {onDraftReply ? (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={dropReply}
                  onChange={(e) => setDropReply(e.target.checked)}
                />
                Drop confirmation reply in message box
              </label>
            ) : (
              <span />
            )}

            <div style={{ display: "flex", gap: 6 }}>
              {canOverride && !slotCheck?.available && (
                <Button size="sm" variant="outline" loading={executing} onClick={() => void execute(true)}>
                  Book anyway
                </Button>
              )}
              <Button
                size="sm"
                variant={activeAction.kind === "cancel" ? "destructive" : "primary"}
                loading={executing}
                disabled={
                  executing ||
                  ((activeAction.kind === "book" || activeAction.kind === "reschedule") &&
                    (!isValidIsoDate(date) || !isValidHmTime(startTime) || (activeAction.kind === "book" && !therapyId)))
                }
                onClick={() => void execute(false)}
              >
                {activeAction.kind === "book"
                  ? "Confirm booking"
                  : activeAction.kind === "reschedule"
                    ? "Move booking"
                    : activeAction.kind === "cancel"
                      ? "Cancel booking"
                      : "Mark confirmed"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

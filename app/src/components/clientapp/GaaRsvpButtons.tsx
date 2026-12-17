"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { setGaaEventRsvpAction } from "@/app/app/actions";
import { GAA_RSVP_LABEL, type GaaRsvpStatus } from "@/lib/gaa/model";

export function GaaRsvpButtons({
  eventId,
  initialStatus,
  initialReason = null,
  compact = false,
}: {
  eventId: number;
  initialStatus: GaaRsvpStatus | null;
  initialReason?: string | null;
  compact?: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<GaaRsvpStatus | null>(initialStatus);
  const [reason, setReason] = useState<string>(initialReason ?? "");
  const [showReason, setShowReason] = useState(
    initialStatus === "doubtful" || initialStatus === "out" || Boolean(initialReason),
  );
  const [pending, startTransition] = useTransition();

  function pick(next: GaaRsvpStatus) {
    setStatus(next);
    if (next === "doubtful" || next === "out") setShowReason(true);
    else setShowReason(false);

    startTransition(async () => {
      const res = await setGaaEventRsvpAction(eventId, next, next === "in" ? undefined : reason.trim() || undefined);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Availability set to ${GAA_RSVP_LABEL[next]}`);
      router.refresh();
    });
  }

  function saveReason(e: React.FormEvent) {
    e.preventDefault();
    if (!status) return;
    startTransition(async () => {
      const res = await setGaaEventRsvpAction(eventId, status, reason.trim() || undefined);
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Note saved for management");
        router.refresh();
      }
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
        {(["in", "doubtful", "out"] as GaaRsvpStatus[]).map((opt) => {
          const active = status === opt;
          const color = opt === "in" ? "#22c55e" : opt === "doubtful" ? "#f59e0b" : "#ef4444";
          return (
            <button
              key={opt}
              type="button"
              disabled={pending}
              onClick={() => pick(opt)}
              style={{
                padding: compact ? "7px 8px" : "9px 10px",
                borderRadius: 10,
                border: active ? `1.5px solid ${color}` : "1px solid var(--border)",
                background: active ? `color-mix(in srgb, ${color} 18%, var(--surface))` : "var(--surface-2, var(--bg))",
                color: active ? color : "var(--ink)",
                fontSize: 13,
                fontWeight: active ? 700 : 500,
                cursor: "pointer",
              }}
            >
              {GAA_RSVP_LABEL[opt]}
            </button>
          );
        })}
      </div>

      {!compact && showReason && (status === "doubtful" || status === "out") && (
        <form onSubmit={saveReason} style={{ display: "flex", gap: 6 }}>
          <input
            className="input"
            style={{ fontSize: 12.5, height: 34 }}
            placeholder="Optional note for coach (work, knock, exams)…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button type="submit" className="btn btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }} disabled={pending}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}

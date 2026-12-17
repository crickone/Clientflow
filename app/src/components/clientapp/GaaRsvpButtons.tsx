"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, HelpCircle, X } from "lucide-react";
import { toast } from "sonner";

import { setGaaEventRsvpAction } from "@/app/app/actions";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { GAA_RSVP_LABEL, type GaaRsvpStatus } from "@/lib/gaa/model";

const RSVP_STYLE: Record<
  GaaRsvpStatus,
  { fg: string; bg: string; ring: string; Icon: typeof Check }
> = {
  in: {
    fg: "var(--success)",
    bg: "var(--success-soft)",
    ring: "rgba(63, 185, 80, 0.42)",
    Icon: Check,
  },
  doubtful: {
    fg: "var(--warning)",
    bg: "var(--warning-soft)",
    ring: "rgba(229, 180, 73, 0.42)",
    Icon: HelpCircle,
  },
  out: {
    fg: "var(--danger)",
    bg: "var(--danger-soft)",
    ring: "rgba(248, 81, 73, 0.42)",
    Icon: X,
  },
};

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
      const res = await setGaaEventRsvpAction(
        eventId,
        next,
        next === "in" ? undefined : reason.trim() || undefined,
      );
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
          const tone = RSVP_STYLE[opt];
          const Icon = tone.Icon;
          return (
            <button
              key={opt}
              type="button"
              disabled={pending}
              onClick={() => pick(opt)}
              aria-pressed={active}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                padding: compact ? "8px 8px" : "9px 10px",
                borderRadius: "var(--radius)",
                border: active ? `1px solid ${tone.ring}` : "1px solid var(--hairline)",
                background: active ? tone.bg : "var(--surface-2)",
                color: active ? tone.fg : "var(--text-secondary)",
                fontSize: 13,
                fontWeight: active ? 600 : 500,
                fontFamily: "inherit",
                cursor: pending ? "wait" : "pointer",
                transition: "background 0.14s var(--ease), border-color 0.14s var(--ease), color 0.14s var(--ease)",
              }}
            >
              <Icon size={13} aria-hidden />
              {GAA_RSVP_LABEL[opt]}
            </button>
          );
        })}
      </div>

      {!compact && showReason && (status === "doubtful" || status === "out") && (
        <form onSubmit={saveReason} style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Input
            style={{ fontSize: 13, padding: "8px 12px" }}
            placeholder="Optional note for coach (work, knock, exams)…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button type="submit" variant="secondary" size="sm" loading={pending}>
            Save
          </Button>
        </form>
      )}
    </div>
  );
}

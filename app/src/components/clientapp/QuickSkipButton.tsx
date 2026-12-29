"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { SkipForward } from "lucide-react";
import { toast } from "sonner";

import { skipProgramSessionAction, undoSkipProgramSessionAction } from "@/app/app/programs/actions";
import { setCoachPlanDayAction, skipCoachPlanSessionAction } from "@/app/app/actions";

export type SkipTarget =
  | { kind: "program" }
  | { kind: "coach"; programId: number; dayPosition: number };

/**
 * 1-tap instant Skip Session button with an immediate 5.5-second Undo toast.
 * Works identically for both DIY/library programs and coach-assigned workout plans,
 * eliminating multi-screen hunting and confirmation modal friction.
 */
export function QuickSkipButton({
  target,
  variant = "hero",
  label = "Skip",
  onAfterSkip,
}: {
  target: SkipTarget;
  variant?: "hero" | "icon" | "compact";
  label?: string;
  onAfterSkip?: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function runSkip() {
    if (pending) return;
    start(async () => {
      if (target.kind === "program") {
        const res = await skipProgramSessionAction();
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        onAfterSkip?.();
        router.refresh();
        const eventId = res.undoEventId;
        toast(`Skipped ${res.skippedTitle}`, {
          description: res.nextTitle ? `Next up: ${res.nextTitle}` : "Block complete.",
          duration: 5500,
          action: {
            label: "Undo",
            onClick: () => {
              void undoSkipProgramSessionAction(eventId).then((u) => {
                if (u.ok) {
                  toast.success(`Restored ${u.restoredTitle}`);
                  router.refresh();
                } else {
                  toast.error(u.error);
                }
              });
            },
          },
        });
        return;
      }

      const res = await skipCoachPlanSessionAction(target.programId, target.dayPosition);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onAfterSkip?.();
      router.refresh();
      const prevPos = res.previousDayPosition;
      const progId = target.programId;
      toast(`Skipped ${res.skippedTitle}`, {
        description: `Next up: ${res.nextTitle}`,
        duration: 5500,
        action: {
          label: "Undo",
          onClick: () => {
            void setCoachPlanDayAction(progId, prevPos).then((u) => {
              if (u.ok) {
                toast.success(`Restored ${u.dayName}`);
                router.refresh();
              } else {
                toast.error(u.error);
              }
            });
          },
        },
      });
    });
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={runSkip}
        disabled={pending}
        className="la-icon-action la-press"
      >
        <SkipForward size={18} strokeWidth={1.6} />
        <span>{pending ? "Skipping..." : label}</span>
      </button>
    );
  }

  if (variant === "compact") {
    return (
      <button
        type="button"
        onClick={runSkip}
        disabled={pending}
        className="la-press"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          height: 32,
          padding: "0 11px",
          borderRadius: 8,
          border: "1px solid var(--hairline-strong)",
          background: "var(--surface-2)",
          color: "var(--text-primary)",
          fontFamily: "inherit",
          fontSize: 12,
          fontWeight: 600,
          cursor: pending ? "wait" : "pointer",
          flexShrink: 0,
        }}
      >
        <SkipForward size={13} strokeWidth={1.75} />
        <span>{pending ? "Skipping..." : label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={runSkip}
      disabled={pending}
      className="la-hero-skip-btn la-press"
      aria-label="Skip this session"
    >
      <SkipForward size={13} strokeWidth={1.8} />
      <span>{pending ? "Skipping..." : label}</span>
    </button>
  );
}

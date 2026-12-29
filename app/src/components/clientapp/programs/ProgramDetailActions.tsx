"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen, CalendarDays, History } from "lucide-react";

import { QuickSkipButton } from "@/components/clientapp/QuickSkipButton";
import { ThisWeekSheet, type ThisWeekScheduleProps } from "@/components/clientapp/ThisWeekSheet";

/**
 * Ladder-style 4-icon action bar rendered near the top of `/app/programs/mine`
 * so Skip, This Week, Full Plan, and History are all 1 tap away without scrolling.
 */
export function ProgramDetailActions({
  canSkip,
  programHref,
  schedule,
}: {
  canSkip: boolean;
  programHref: string | null;
  schedule: ThisWeekScheduleProps | null;
}) {
  const [weekOpen, setWeekOpen] = useState(false);

  return (
    <>
      <div className="la-icon-bar" role="toolbar" aria-label="Program actions">
        {canSkip ? (
          <QuickSkipButton target={{ kind: "program" }} variant="icon" label="Skip" />
        ) : (
          <button type="button" disabled className="la-icon-action">
            <CalendarDays size={18} strokeWidth={1.6} />
            <span>Skip</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => schedule && setWeekOpen(true)}
          disabled={!schedule}
          className="la-icon-action la-press"
        >
          <CalendarDays size={18} strokeWidth={1.6} />
          <span>This week</span>
        </button>

        <Link
          href={programHref ?? "/app/programs"}
          className="la-icon-action la-press"
        >
          <BookOpen size={18} strokeWidth={1.6} />
          <span>Full plan</span>
        </Link>

        <Link href="/app/workouts/history" className="la-icon-action la-press">
          <History size={18} strokeWidth={1.6} />
          <span>History</span>
        </Link>
      </div>

      {schedule && (
        <ThisWeekSheet open={weekOpen} onClose={() => setWeekOpen(false)} schedule={schedule} />
      )}
    </>
  );
}

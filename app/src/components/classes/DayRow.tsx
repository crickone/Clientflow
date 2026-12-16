import Link from "next/link";
import type { MouseEvent } from "react";

import type { ClassRowState } from "@/lib/classes/classRowState";
import { formatTime } from "@/lib/utils";

export interface DayRowProps {
  /** Start time, "HH:mm". */
  time: string;
  /** The line in bold: a class name, or a client's name. */
  title: string;
  /** The smaller line under it: the instructor, or the treatments. */
  sub: string;
  /** The right-aligned column: booked/capacity, or a status. */
  aside: string;
  /** Show the right-hand column in bold (a full class). */
  asideStrong?: boolean;
  /** past = finished (dimmed); next = the next to start (accent line + "Up next"); upcoming = plain. */
  state: ClassRowState;
  href: string;
  /** Read out by screen readers in place of the visible parts. */
  label: string;
  /** Leave out the inline "Up next" label when a heading above already says it. */
  hideNextLabel?: boolean;
  /** Optional amber partial-payment pill (e.g. "Deposit · €50 due"). */
  depositBadge?: string | null;
  /** Runs on click before the link is followed; call preventDefault() to stay put. */
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * One timed thing on one line: time, a title with a smaller line under it,
 * and a right-aligned column. Rows sit on hairline dividers, no box per row.
 * Styles: `.class-row` in globals.css. ClassRow (a class) and the Dashboard's
 * Appointments today (an appointment) both draw this, so they look the same.
 */
export function DayRow({ time, title, sub, aside, asideStrong = false, state, href, label, hideNextLabel = false, depositBadge, onClick }: DayRowProps) {
  return (
    <Link href={href} className={`class-row class-row--${state}`} aria-label={label} onClick={onClick}>
      <span className="class-row__time">{formatTime(time)}</span>
      <span className="class-row__main">
        <span className="class-row__name">
          {title}
          {state === "next" && !hideNextLabel && <span className="class-row__tag">Up next</span>}
          {depositBadge && <span className="appt-card-deposit" style={{ marginTop: 0, marginLeft: 8 }}>{depositBadge}</span>}
        </span>
        <span className="class-row__who">{sub}</span>
      </span>
      <span className={`class-row__count${asideStrong ? " class-row__count--full" : ""}`}>{aside}</span>
    </Link>
  );
}

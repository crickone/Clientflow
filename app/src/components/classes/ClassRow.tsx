import Link from "next/link";

import type { ClassRowState } from "@/lib/classes/classRowState";
import { formatTime } from "@/lib/utils";

export interface ClassRowProps {
  /** Start time, "HH:mm". */
  time: string;
  name: string;
  /** Null or empty shows "No instructor". */
  instructor: string | null;
  booked: number;
  capacity: number;
  /** past = finished (dimmed); next = the next to start (accent line + "Up next"); upcoming = plain. */
  state: ClassRowState;
  /** Where the row goes, usually the class's booking list in the timetable. */
  href: string;
  /** Leave out the inline "Up next" label when a heading above already says it. */
  hideNextLabel?: boolean;
}

/**
 * One class on one line: time, name with the instructor under it, and
 * booked/capacity in a right-aligned column. Rows sit on hairline dividers,
 * no box per row. A full class shows its count in bold. Styles: `.class-row`
 * in globals.css. Used by the Dashboard's Classes today and the Timetable's
 * phone day list.
 */
export function ClassRow({ time, name, instructor, booked, capacity, state, href, hideNextLabel = false }: ClassRowProps) {
  const full = capacity > 0 && booked >= capacity;
  const who = instructor?.trim() || "No instructor";
  return (
    <Link href={href} className={`class-row class-row--${state}`} aria-label={`${formatTime(time)} ${name}, ${who}, ${booked} of ${capacity} booked${full ? ", full" : ""}`}>
      <span className="class-row__time">{formatTime(time)}</span>
      <span className="class-row__main">
        <span className="class-row__name">
          {name}
          {state === "next" && !hideNextLabel && <span className="class-row__tag">Up next</span>}
        </span>
        <span className="class-row__who">{who}</span>
      </span>
      <span className={`class-row__count${full ? " class-row__count--full" : ""}`}>
        {booked} / {capacity}
      </span>
    </Link>
  );
}

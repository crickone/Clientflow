import type { MouseEvent } from "react";

import { DayRow } from "@/components/classes/DayRow";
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
  /** Runs on click before the link is followed (the Timetable opens the class in place). */
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * One class on one line: time, name with the instructor under it, and
 * booked/capacity in a right-aligned column. Rows sit on hairline dividers,
 * no box per row. A full class shows its count in bold. Drawn by DayRow
 * (styles: `.class-row` in globals.css). Used by the Dashboard's Classes
 * today and the Timetable's phone day list.
 */
export function ClassRow({ time, name, instructor, booked, capacity, state, href, hideNextLabel = false, onClick }: ClassRowProps) {
  const full = capacity > 0 && booked >= capacity;
  const who = instructor?.trim() || "No instructor";
  return (
    <DayRow
      time={time}
      title={name}
      sub={who}
      aside={`${booked} / ${capacity}`}
      asideStrong={full}
      state={state}
      href={href}
      label={`${formatTime(time)} ${name}, ${who}, ${booked} of ${capacity} booked${full ? ", full" : ""}`}
      hideNextLabel={hideNextLabel}
      onClick={onClick}
    />
  );
}

import { ClassRow } from "@/components/classes/ClassRow";
import { TodayList } from "@/components/dashboard/views/TodayList";
import type { TodayClass } from "@/lib/dashboard";
import { classRowStates, classSessionHref } from "@/lib/classes/classRowState";

/**
 * Classes today on the Dashboard: a heading with places booked, then one row
 * per class (components/classes/ClassRow), each opening its booking list. No
 * box around it. The phone layout (next class, then the rest of the day) is
 * TodayList's.
 */
export function TodaysClassesView({ classes, dateIso, nowHHMM }: { classes: TodayClass[]; dateIso: string; nowHHMM: string }) {
  const booked = classes.reduce((n, c) => n + c.booked, 0);
  const places = classes.reduce((n, c) => n + c.capacity, 0);
  return (
    <TodayList
      title="Classes today"
      aside={classes.length > 0 ? `${booked} of ${places} places booked` : null}
      items={classes}
      states={classRowStates(classes, nowHHMM)}
      row={(c, state, hideNextLabel) => (
        <ClassRow
          time={c.time}
          name={c.name}
          instructor={c.instructor}
          booked={c.booked}
          capacity={c.capacity}
          state={state}
          href={classSessionHref(dateIso, c.id)}
          hideNextLabel={hideNextLabel}
        />
      )}
      empty="No classes today."
      foot={{ href: `/timetable?view=day&day=${dateIso}`, label: "View timetable" }}
    />
  );
}

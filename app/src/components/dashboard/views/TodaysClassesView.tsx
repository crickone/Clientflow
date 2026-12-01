import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { ClassRow } from "@/components/classes/ClassRow";
import type { TodayClass } from "@/lib/dashboard";
import { classRowStates, classSessionHref } from "@/lib/classes/classRowState";

/**
 * Classes today on the Dashboard: a heading with places booked, then one row
 * per class (components/classes/ClassRow). No box around it.
 *
 * On a phone, when this block sits at the top of the tab beside Needs
 * attention (DashboardGrid's `dash-grid--split`), the CSS swaps the full list
 * for two parts, the next class and the rest of the day, so Needs attention
 * can sit between them. Both parts are rendered here; the CSS picks.
 */
export function TodaysClassesView({ classes, dateIso, nowHHMM }: { classes: TodayClass[]; dateIso: string; nowHHMM: string }) {
  const booked = classes.reduce((n, c) => n + c.booked, 0);
  const places = classes.reduce((n, c) => n + c.capacity, 0);
  const states = classRowStates(classes, nowHHMM);
  const next = classes.find((c) => states.get(c.id) === "next") ?? null;
  const rest = classes.filter((c) => c !== next);
  const row = (c: TodayClass, hideNextLabel = false) => (
    <ClassRow
      key={c.id}
      time={c.time}
      name={c.name}
      instructor={c.instructor}
      booked={c.booked}
      capacity={c.capacity}
      state={states.get(c.id) ?? "upcoming"}
      href={classSessionHref(dateIso, c.id)}
      hideNextLabel={hideNextLabel}
    />
  );
  const timetableLink = (
    <div className="bare-foot">
      <Link href={`/timetable?view=day&day=${dateIso}`} className="bare-link">
        View timetable <ArrowRight size={13} />
      </Link>
    </div>
  );

  return (
    <div className={`tc${next ? " tc--split" : ""}`}>
      <section className="tc-full" aria-label="Classes today">
        <div className="block-head">
          <h2 className="block-title">Classes today</h2>
          {classes.length > 0 && (
            <span className="block-aside">
              {booked} of {places} places booked
            </span>
          )}
        </div>
        {classes.length === 0 ? <p className="bare-quiet">No classes today.</p> : classes.map((c) => row(c))}
        {timetableLink}
      </section>
      {next && (
        <>
          <section className="tc-next" aria-label="Up next">
            <div className="bare-label">Up next</div>
            {row(next, true)}
            {rest.length === 0 && timetableLink}
          </section>
          {rest.length > 0 && (
            <section className="tc-rest" aria-label="Rest of today">
              <div className="bare-label">Rest of today</div>
              {rest.map((c) => row(c))}
              {timetableLink}
            </section>
          )}
        </>
      )}
    </div>
  );
}

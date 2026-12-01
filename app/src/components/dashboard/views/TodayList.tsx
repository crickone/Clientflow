import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import type { ClassRowState } from "@/lib/classes/classRowState";

/**
 * The day's list at the top of the Dashboard (Classes today on a gym,
 * Appointments today on a clinic): a heading with a count beside it, one row
 * per item and a link under it. No box around it.
 *
 * On a phone, when this block sits at the top of the tab beside Needs
 * attention (DashboardGrid's `dash-grid--split`), the CSS swaps the full list
 * for two parts, the next item and the rest of the day, so Needs attention
 * can sit between them. Both parts are rendered here; the CSS picks.
 * `restKeepsPast` false leaves finished items out of the phone's rest of the
 * day (the full list keeps them, dimmed).
 */
export function TodayList<T extends { id: number }>({
  title,
  aside,
  items,
  states,
  row,
  empty,
  foot,
  restKeepsPast = true,
}: {
  title: string;
  /** Beside the heading, e.g. "72 of 107 places booked"; null shows nothing. */
  aside: string | null;
  items: readonly T[];
  states: Map<number, ClassRowState>;
  row: (item: T, state: ClassRowState, hideNextLabel: boolean) => ReactNode;
  /** The line for an empty day. */
  empty: string;
  foot: { href: string; label: string };
  restKeepsPast?: boolean;
}) {
  const stateOf = (item: T): ClassRowState => states.get(item.id) ?? "upcoming";
  const next = items.find((i) => stateOf(i) === "next") ?? null;
  const rest = items.filter((i) => i !== next && (restKeepsPast || stateOf(i) !== "past"));
  const draw = (item: T, hideNextLabel = false) => <Fragment key={item.id}>{row(item, stateOf(item), hideNextLabel)}</Fragment>;
  const footLink = (
    <div className="bare-foot">
      <Link href={foot.href} className="bare-link">
        {foot.label} <ArrowRight size={13} />
      </Link>
    </div>
  );

  return (
    <div className={`tc${next ? " tc--split" : ""}`}>
      <section className="tc-full" aria-label={title}>
        <div className="block-head">
          <h2 className="block-title">{title}</h2>
          {aside && <span className="block-aside">{aside}</span>}
        </div>
        {items.length === 0 ? <p className="bare-quiet">{empty}</p> : items.map((i) => draw(i))}
        {footLink}
      </section>
      {next && (
        <>
          <section className="tc-next" aria-label="Up next">
            <div className="bare-label">Up next</div>
            {draw(next, true)}
            {rest.length === 0 && footLink}
          </section>
          {rest.length > 0 && (
            <section className="tc-rest" aria-label="Rest of today">
              <div className="bare-label">Rest of today</div>
              {rest.map((i) => draw(i))}
              {footLink}
            </section>
          )}
        </>
      )}
    </div>
  );
}

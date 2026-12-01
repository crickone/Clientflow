import Link from "next/link";

export interface MonthFigure {
  label: string;
  value: string;
  sub: string;
  href: string;
}

/**
 * A row of figures on the Dashboard, under a small label: This month on a
 * gym, Today (the money figures) on a clinic. Borderless, each a small
 * label, the figure and a sub-line. Each figure opens its page.
 */
export function MonthStrip({ figures, label = "This month" }: { figures: MonthFigure[]; label?: string }) {
  return (
    <section className="month" aria-label={label}>
      <div className="bare-label">{label}</div>
      <div className="month-row">
        {figures.map((f) => (
          <Link key={f.label} href={f.href} className="month-fig">
            <span className="month-label">{f.label}</span>
            <span className="month-value">{f.value}</span>
            <span className="month-sub">{f.sub}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

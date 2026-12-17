import type { ReactNode } from "react";

/**
 * The page header every console screen uses: clean sentence-case title,
 * optional concise subtitle, and page actions on the right.
 * `eyebrow` is accepted for backwards compatibility with existing callers
 * and intentionally not rendered to keep headings crisp and uncluttered.
 */
export function PageHeader({
  eyebrow: _eyebrow,
  title,
  sub,
  actions,
}: {
  eyebrow?: string;
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  void _eyebrow;
  return (
    <header className="page-head">
      <div className="page-head-text">
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

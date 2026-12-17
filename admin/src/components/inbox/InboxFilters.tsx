"use client";

import { useRouter, useSearchParams } from "next/navigation";

export function InboxFilters({
  mine,
  snoozed,
  level,
  counts,
}: {
  mine: boolean;
  snoozed: boolean;
  level: string;
  counts: { all: number; bad: number; warn: number };
}) {
  const router = useRouter();
  const params = useSearchParams();

  function update(patch: { mine?: boolean; snoozed?: boolean; level?: string }) {
    const next = new URLSearchParams(params.toString());
    if (patch.mine !== undefined) {
      if (patch.mine) next.set("mine", "1");
      else next.delete("mine");
    }
    if (patch.snoozed !== undefined) {
      if (patch.snoozed) next.set("snoozed", "1");
      else next.delete("snoozed");
    }
    if (patch.level !== undefined) {
      if (patch.level) next.set("level", patch.level);
      else next.delete("level");
    }
    const qs = next.toString();
    router.replace(qs ? `/inbox?${qs}` : "/inbox", { scroll: false });
  }

  return (
    <div className="toolbar" role="region" aria-label="Inbox filters">
      <div className="filter-pills" role="group" aria-label="Scope">
        <button
          type="button"
          className={!mine ? "filter-pill is-active" : "filter-pill"}
          onClick={() => update({ mine: false })}
        >
          Everyone
        </button>
        <button
          type="button"
          className={mine ? "filter-pill is-active" : "filter-pill"}
          onClick={() => update({ mine: true })}
        >
          Assigned to me
        </button>
      </div>

      <div className="filter-pills" role="group" aria-label="Severity">
        <button
          type="button"
          className={!level ? "filter-pill is-active" : "filter-pill"}
          onClick={() => update({ level: "" })}
        >
          All <span className="filter-pill-count">{counts.all}</span>
        </button>
        <button
          type="button"
          className={level === "bad" ? "filter-pill is-active" : "filter-pill"}
          onClick={() => update({ level: "bad" })}
        >
          Urgent <span className="filter-pill-count">{counts.bad}</span>
        </button>
        <button
          type="button"
          className={level === "warn" ? "filter-pill is-active" : "filter-pill"}
          onClick={() => update({ level: "warn" })}
        >
          Watch <span className="filter-pill-count">{counts.warn}</span>
        </button>
      </div>

      <label className="check" style={{ marginLeft: 4 }}>
        <input
          type="checkbox"
          checked={snoozed}
          onChange={(e) => update({ snoozed: e.target.checked })}
        />
        Show snoozed
      </label>
    </div>
  );
}

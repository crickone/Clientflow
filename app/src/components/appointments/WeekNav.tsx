"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, formatDate, startOfWeek } from "@/lib/utils";

interface Props {
  weekStart: Date;
  view: "day" | "week" | "list";
  dayIso: string;
}

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function WeekNav({ weekStart, view, dayIso }: Props) {
  const params = useSearchParams();

  if (view === "day") {
    const currentDay = new Date(`${dayIso}T12:00:00`);
    const previous = addDays(currentDay, -1);
    const next = addDays(currentDay, 1);

    const buildDayHref = (target?: Date) => {
      const u = new URLSearchParams(Array.from(params.entries()));
      u.set("view", "day");
      if (target) {
        u.set("day", isoOf(target));
        u.set("week", isoOf(startOfWeek(target)));
      } else {
        u.delete("day");
        u.delete("week");
      }
      return `/appointments?${u.toString()}`;
    };

    const label = currentDay.toLocaleDateString("en-IE", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    return (
      <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        <Link
          href={buildDayHref(previous)}
          aria-label="Previous day"
          style={{
            padding: 6,
            borderRadius: "var(--radius)",
            color: "var(--text-secondary)",
            display: "inline-flex",
          }}
        >
          <ChevronLeft size={16} />
        </Link>
        <div
          style={{
            fontSize: 13,
            color: "var(--text-secondary)",
            minWidth: 180,
            textAlign: "center",
            fontWeight: 500,
          }}
        >
          {label}
        </div>
        <Link
          href={buildDayHref(next)}
          aria-label="Next day"
          style={{
            padding: 6,
            borderRadius: "var(--radius)",
            color: "var(--text-secondary)",
            display: "inline-flex",
          }}
        >
          <ChevronRight size={16} />
        </Link>
        <Link
          href={buildDayHref()}
          style={{
            fontSize: 12,
            color: "var(--text-secondary)",
            marginLeft: 4,
            padding: "4px 10px",
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius)",
          }}
        >
          Today
        </Link>
      </div>
    );
  }

  const previous = addDays(weekStart, -7);
  const next = addDays(weekStart, 7);

  const buildHref = (iso?: string) => {
    const u = new URLSearchParams(Array.from(params.entries()));
    u.delete("day");
    if (iso) u.set("week", iso);
    else u.delete("week");
    return `/appointments${u.size ? "?" + u.toString() : ""}`;
  };

  const end = addDays(weekStart, 5);
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <Link
        href={buildHref(isoOf(previous))}
        aria-label="Previous week"
        style={{
          padding: 6,
          borderRadius: "var(--radius)",
          color: "var(--text-secondary)",
          display: "inline-flex",
        }}
      >
        <ChevronLeft size={16} />
      </Link>
      <div
        style={{
          fontSize: 13,
          color: "var(--text-secondary)",
          minWidth: 220,
          textAlign: "center",
          fontWeight: 500,
        }}
      >
        {formatDate(weekStart)} — {formatDate(end)}
      </div>
      <Link
        href={buildHref(isoOf(next))}
        aria-label="Next week"
        style={{
          padding: 6,
          borderRadius: "var(--radius)",
          color: "var(--text-secondary)",
          display: "inline-flex",
        }}
      >
        <ChevronRight size={16} />
      </Link>
      <Link
        href={buildHref()}
        style={{
          fontSize: 12,
          color: "var(--text-secondary)",
          marginLeft: 4,
          padding: "4px 10px",
          border: "1px solid var(--hairline)",
          borderRadius: "var(--radius)",
        }}
      >
        Today
      </Link>
    </div>
  );
}

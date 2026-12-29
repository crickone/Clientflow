"use client";

import { useState } from "react";
import { CalendarDays, CalendarRange, Layers } from "lucide-react";

import { updateSchedulingMode } from "@/app/settings/venue/actions";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import { SaveStatus } from "./SaveStatus";
import { useAutosave } from "./useAutosave";

const OPTIONS: { value: SchedulingMode; title: string; desc: string; icon: typeof CalendarDays }[] = [
  {
    value: "appointments",
    title: "Appointments",
    desc: "One-to-one bookings, rooms, and equipment concurrency (clinics, recovery suites, therapists).",
    icon: CalendarDays,
  },
  {
    value: "timetable",
    title: "Timetable",
    desc: "Recurring group classes, waitlists, and attendance (gyms and strength clubs).",
    icon: CalendarRange,
  },
  {
    value: "hybrid",
    title: "Hybrid (Classes + Recovery)",
    desc: "Run coached group classes AND 1:1 recovery rooms (sauna, plunge, HBOT, massage) in one workspace and one member app.",
    icon: Layers,
  },
];

export function SchedulingModeForm({ current }: { current: SchedulingMode }) {
  const [value, setValue] = useState<SchedulingMode>(current);

  const autosave = useAutosave({
    values: value,
    save: async (mode) => {
      const res = await updateSchedulingMode(mode);
      if (!res.ok) throw new Error("Couldn't save. Please try again.");
      // The action revalidates the root layout, which rebuilds the sidebar nav and /app shell.
    },
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
        {OPTIONS.map((o) => {
          const selected = value === o.value;
          const Icon = o.icon;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => setValue(o.value)}
              style={{
                textAlign: "left",
                padding: 16,
                borderRadius: "var(--radius)",
                border: `1px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
                background: selected ? "var(--surface-2)" : "transparent",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <Icon size={18} strokeWidth={1.75} style={{ color: selected ? "var(--accent)" : "var(--text-secondary)" }} />
              <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{o.title}</span>
              <span style={{ fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>{o.desc}</span>
            </button>
          );
        })}
      </div>
      <div style={{ color: "var(--text-tertiary)", fontSize: 12, lineHeight: 1.5 }}>
        Switching modes never deletes your data. Hybrid mode shows both Timetable and Appointments in the sidebar, plus a dedicated Recovery tab inside the member app.
      </div>
      <SaveStatus autosave={autosave} sticky={false} />
    </div>
  );
}

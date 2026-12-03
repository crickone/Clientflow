import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";
import type { SchedulingMode } from "@/lib/settings";

export function ScheduleTabs({
  mode,
  bookingsLabel,
}: {
  mode: SchedulingMode;
  bookingsLabel: string;
}) {
  const items: WorkspaceTabItem[] =
    mode === "appointments"
      ? [
          { href: "/appointments", label: bookingsLabel },
          { href: "/appointments/rota", label: "Shift rota" },
          { href: "/calendar", label: "Diary" },
        ]
      : [
          { href: "/timetable", label: "Timetable" },
          { href: "/attendance", label: "Attendance" },
          { href: "/calendar", label: "Diary" },
        ];
  return <WorkspaceTabs label="Schedule" items={items} />;
}

import type { ReactNode } from "react";
import { resolveCurrentTenant } from "@/lib/db/tenant";
import { getFeatureFlags } from "@/lib/settings";
import { pathAllowed } from "@/lib/features";
import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

export const dynamic = "force-dynamic";

export default function WorkoutLayout({ children }: { children: ReactNode }) {
  const hasTenant = Boolean(resolveCurrentTenant());
  const flags = hasTenant ? getFeatureFlags() : null;
  const showWorkouts = flags ? pathAllowed(flags, "/workout") : true;
  const showLibrary = flags ? pathAllowed(flags, "/workout/library") : false;

  const tabs: WorkspaceTabItem[] = [
    ...(showWorkouts
      ? [
          { href: "/workout", label: "Programs" },
          { href: "/workout/workouts", label: "Workouts" },
          { href: "/workout/exercises", label: "Exercise library" },
          { href: "/workout/circuits", label: "Circuits" },
        ]
      : []),
    ...(showLibrary ? [{ href: "/workout/library", label: "Program library" }] : []),
  ];

  return (
    <div className="workspace-tabs-wrap">
      <WorkspaceTabs label="Workout sections" items={tabs} />
      {children}
    </div>
  );
}

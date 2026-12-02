import type { ReactNode } from "react";
import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

const NUTRITION_TABS: WorkspaceTabItem[] = [
  { href: "/nutrition", label: "Plans", exact: true },
  { href: "/nutrition/meals", label: "Meals" },
  { href: "/nutrition/foods", label: "Foods" },
];

export default function NutritionLayout({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-tabs-wrap">
      <WorkspaceTabs label="Nutrition sections" items={NUTRITION_TABS} />
      {children}
    </div>
  );
}

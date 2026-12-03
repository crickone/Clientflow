import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

const PLAN_TABS: WorkspaceTabItem[] = [
  { href: "/marketing/calendar", label: "Seasonal calendar" },
  { href: "/marketing/schedule", label: "Publishing schedule" },
];

export function MarketingPlanTabs() {
  return <WorkspaceTabs label="Marketing calendar and schedule" items={PLAN_TABS} />;
}

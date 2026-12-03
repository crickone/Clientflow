import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

const PLAN_TABS: WorkspaceTabItem[] = [
  { href: "/marketing/campaigns", label: "Campaign kits" },
  { href: "/marketing/schedule", label: "Publishing schedule" },
  { href: "/marketing/calendar", label: "Seasonal calendar" },
  { href: "/marketing/research", label: "Competitors" },
];

export function MarketingPlanTabs() {
  return <WorkspaceTabs label="Marketing" items={PLAN_TABS} />;
}

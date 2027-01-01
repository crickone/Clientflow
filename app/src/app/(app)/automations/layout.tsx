import type { ReactNode } from "react";
import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

const AUTOMATIONS_TABS: WorkspaceTabItem[] = [
  { href: "/automations", label: "Triggers" },
  { href: "/automations/sent", label: "Sent messages" },
];

export default function AutomationsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-tabs-wrap">
      <WorkspaceTabs label="Automations sections" items={AUTOMATIONS_TABS} />
      {children}
    </div>
  );
}

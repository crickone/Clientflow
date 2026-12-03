import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

export function PeopleTabs({ membersLabel }: { membersLabel: string }) {
  const items: WorkspaceTabItem[] = [
    { href: "/clients", label: membersLabel },
    { href: "/contacts", label: "All contacts" },
  ];
  return <WorkspaceTabs label="People" items={items} />;
}

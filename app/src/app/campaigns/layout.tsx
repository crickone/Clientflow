import type { ReactNode } from "react";
import { getCurrentMembership } from "@/lib/auth";
import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

export const dynamic = "force-dynamic";

export default function CampaignsLayout({ children }: { children: ReactNode }) {
  const isAdmin = getCurrentMembership()?.role === "admin";
  const tabs: WorkspaceTabItem[] = [
    ...(isAdmin ? [{ href: "/campaigns", label: "Email blasts", exact: true }] : []),
    { href: "/campaigns/whatsapp", label: "WhatsApp broadcasts" },
    ...(isAdmin ? [{ href: "/campaigns/contacts", label: "Email audience" }] : []),
    ...(isAdmin ? [{ href: "/campaigns/domains", label: "Sending domains" }] : []),
  ];

  return (
    <div className="workspace-tabs-wrap">
      <WorkspaceTabs label="Broadcasts and email" items={tabs} />
      {children}
    </div>
  );
}

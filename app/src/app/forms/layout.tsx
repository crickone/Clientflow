import type { ReactNode } from "react";
import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

const FORM_TABS: WorkspaceTabItem[] = [
  { href: "/forms/contact", label: "Contact forms" },
  { href: "/forms/initial", label: "Initial questionnaire" },
  { href: "/forms/checkin", label: "Check-in form" },
  { href: "/forms/habits", label: "Daily habits" },
  { href: "/forms/terms", label: "Terms and conditions" },
];

export default function FormsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-tabs-wrap">
      <WorkspaceTabs label="Form types" items={FORM_TABS} />
      {children}
    </div>
  );
}

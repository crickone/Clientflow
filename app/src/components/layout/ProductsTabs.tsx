import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";
import type { SchedulingMode } from "@/lib/settings";

export function ProductsTabs({ mode }: { mode: SchedulingMode }) {
  const items: WorkspaceTabItem[] =
    mode === "hybrid"
      ? [
          { href: "/memberships", label: "Memberships" },
          { href: "/packages", label: "Session bundles" },
          { href: "/session-packages", label: "Package plans" },
          { href: "/vouchers", label: "Gift vouchers" },
        ]
      : mode === "appointments"
        ? [
            { href: "/packages", label: "Session bundles" },
            { href: "/vouchers", label: "Gift vouchers" },
            { href: "/memberships", label: "Memberships" },
          ]
        : [
            { href: "/memberships", label: "Memberships" },
            { href: "/session-packages", label: "Package plans" },
            { href: "/vouchers", label: "Gift vouchers" },
          ];
  return <WorkspaceTabs label="Products" items={items} />;
}

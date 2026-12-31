import Link from "next/link";
import { notFound } from "next/navigation";

import { getCurrentMembership, requireUser } from "@/lib/auth";
import { getTrigger } from "@/lib/automations";
import { getTriggerHistoryCounts } from "@/lib/automations/history";
import { getBusinessProfile } from "@/lib/businessProfile";
import { LEAD_SEQUENCE_KEYS } from "@/lib/automationModel";
import { PageHeader } from "@/components/layout/PageHeader";
import { TriggerHistoryButton } from "@/components/automations/AutomationHistorySheet";
import { TriggerEditor } from "@/components/automations/TriggerEditor";
import { FlowActivity } from "@/components/automations/FlowActivity";
import type { RunStatus } from "@/lib/leadFlows/activityModel";

export const dynamic = "force-dynamic";

const STATUSES = new Set(["active", "finished", "stopped"]);

export default async function TriggerDetailPage(props: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ tab?: string; status?: string }>;
}) {
  const params = await props.params;
  const sp = await props.searchParams;
  await requireUser();
  const isAdmin = getCurrentMembership()?.role === "admin";
  const trigger = getTrigger(params.key);
  if (!trigger) notFound();
  const historyCounts = trigger.status === "coming_soon" ? { total: 0, byMessage: {} } : getTriggerHistoryCounts(params.key);
  // Lead follow-ups keep a record of everyone who went through them.
  const hasPeople = (LEAD_SEQUENCE_KEYS as readonly string[]).includes(params.key);
  const tab = hasPeople && sp.tab === "people" ? "people" : "messages";
  const status = (sp.status && STATUSES.has(sp.status) ? sp.status : "all") as RunStatus | "all";
  const tabLink = (key: "messages" | "people", label: string) => (
    <Link
      href={`/automations/${params.key}${key === "people" ? "?tab=people" : ""}`}
      aria-current={tab === key ? "page" : undefined}
      style={{
        padding: "0 2px 10px",
        fontSize: 14,
        fontWeight: tab === key ? 600 : 500,
        color: tab === key ? "var(--text-primary)" : "var(--text-tertiary)",
        boxShadow: tab === key ? "inset 0 -2px 0 var(--text-primary)" : undefined,
        textDecoration: "none",
      }}
    >
      {label}
    </Link>
  );
  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/automations", label: "Automations" }}
        eyebrow="Automations"
        title={trigger.label}
        subtitle={trigger.description}
        actions={
          trigger.status !== "coming_soon" ? (
            <TriggerHistoryButton
              triggerKey={params.key}
              triggerLabel={trigger.label}
              totalCount={historyCounts.total}
            />
          ) : undefined
        }
      />
      {hasPeople && (
        <nav aria-label="Automation sections" style={{ display: "flex", gap: 22, borderBottom: "1px solid var(--hairline)", marginBottom: 20 }}>
          {tabLink("messages", "Messages")}
          {tabLink("people", "People")}
        </nav>
      )}
      {tab === "people" ? (
        <FlowActivity triggerKey={params.key} status={status} />
      ) : (
        <TriggerEditor
          initial={trigger}
          businessName={getBusinessProfile().businessName}
          isAdmin={isAdmin}
          historyCounts={historyCounts.byMessage}
        />
      )}
    </div>
  );
}

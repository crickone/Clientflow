import { notFound } from "next/navigation";

import { api, ApiError, soft } from "@/lib/api";
import { TimelineFeed, type TimelineEntry } from "@/components/business/TimelineFeed";
import { formatAuditDetail, formatEventDetail } from "@/components/business/formatters";
import type { AuditResponse, TenantDetail } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The Timeline tab: one merged chronological feed of console audit actions
 * (`platform_audit`) and billing engine history (`billing_events`).
 */
export default async function TenantTimelinePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();

  let data: TenantDetail;
  try {
    data = await api<TenantDetail>(`/tenants/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }

  const auditRes = await soft(
    api<AuditResponse>(`/audit?tenantId=${id}&limit=200`),
    { entries: [], total: 0, actions: [] },
    "timeline-audit",
  );

  const entries: TimelineEntry[] = [
    ...auditRes.entries.map((a) => ({
      key: `a-${a.id}`,
      at: a.createdAt,
      source: "console" as const,
      label: a.action,
      who: a.actorEmail || "Platform staff",
      detail: a.error ?? a.reason ?? formatAuditDetail(a.detail),
      ok: a.ok,
    })),
    ...data.events.map((e) => ({
      key: `e-${e.id}`,
      at: e.createdAt,
      source: "billing" as const,
      label: e.type,
      who: e.actor,
      detail: formatEventDetail(e.detail),
      ok: true,
    })),
  ].sort((a, b) => b.at - a.at);

  return <TimelineFeed entries={entries} />;
}

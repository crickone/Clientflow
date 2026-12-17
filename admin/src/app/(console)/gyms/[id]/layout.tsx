import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";

import { api, ApiError, soft } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import { StatusChip } from "@/components/StatusChip";
import { OpenBusinessButton } from "@/components/OpenBusinessButton";
import { TenantTabs } from "@/components/TenantTabs";
import { Properties } from "@/components/business/Properties";
import { venueLabel, venueMemberNoun } from "@/components/business/formatters";
import { stageLabel } from "@/lib/labels";
import type { StaffResponse, TenantDetail } from "@/lib/types";
import { openTenant } from "./actions";

/**
 * The tenant hub: one header and one set of tabs around every view of a
 * business. Tabs are real routes so each fetches only what it shows and links
 * directly to a tab work.
 */
export default async function TenantLayout(
  props: {
    children: ReactNode;
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const { children } = props;

  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();

  const me = await requireAdminSession();

  let data: TenantDetail;
  try {
    data = await api<TenantDetail>(`/tenants/${id}`, { revalidate: 15, tags: [`tenant-${id}`] });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const staff = await soft(
    api<StaffResponse>("/staff", { revalidate: 30, tags: ["fleet"] }),
    { staff: [] } as unknown as StaffResponse,
    "staff",
  );
  const { tenant, usage, meta, lifecycle } = data;
  const billing = tenant.billing;
  const effectiveStage = meta ? (meta.stage ?? meta.stageAuto) : null;
  const isArchived = Boolean(lifecycle?.archivedAt);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <Link href="/gyms" className="back-link" style={{ alignSelf: "flex-start" }}>
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
          All businesses
        </Link>

        <div className="biz-head">
          <div className="biz-mark" aria-hidden>
            {tenant.name.trim().charAt(0).toUpperCase() || "?"}
          </div>
          <div style={{ flex: "1 1 320px", minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h1 className="page-title">{tenant.name}</h1>
              <StatusChip status={billing?.status ?? null} exempt={billing?.billingExempt} stage={effectiveStage} />
              {effectiveStage && effectiveStage !== "internal" && (
                <span className="chip">{stageLabel(effectiveStage)}</span>
              )}
              {isArchived && <span className="chip past_due">Archived</span>}
              {!tenant.isActive && !isArchived && <span className="chip suspended">Inactive</span>}
            </div>
            <div className="biz-meta">
              <span className="mono">{tenant.slug}</span>
              <span className="sep" aria-hidden>·</span>
              <span>{venueLabel(tenant.venueType)}</span>
              <span className="sep" aria-hidden>·</span>
              <span>
                {usage.clients.toLocaleString("en-IE")} {venueMemberNoun(tenant.venueType, usage.clients)},{" "}
                {usage.staff.toLocaleString("en-IE")} staff
              </span>
              <span className="sep" aria-hidden>·</span>
              <span>Signed in as {me.role}</span>
            </div>
          </div>
          <OpenBusinessButton
            action={openTenant.bind(null, tenant.id)}
            label="Open business"
            className="btn btn--primary btn--md"
          />
        </div>
        {meta && <Properties tenantId={tenant.id} meta={meta} staff={staff.staff} />}
      </div>

      <TenantTabs tenantId={tenant.id} />

      {children}
    </div>
  );
}

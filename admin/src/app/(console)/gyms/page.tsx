import Link from "next/link";
import { Suspense } from "react";
import { Plus } from "lucide-react";

import { api } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import { BusinessesTable } from "@/components/BusinessesTable";
import { BusinessesToolbar } from "@/components/fleet/BusinessesToolbar";
import { Card } from "@/components/ui/Card";
import type { FleetResponse } from "@/lib/types";
import { openTenant } from "./[id]/actions";
import { PageHeader } from "@/components/ui/PageHeader";

export const dynamic = "force-dynamic";

/**
 * The console's front door: every business, filtered.
 *
 * Filters live in query parameters so a view worth looking at twice
 * ("everything past due", "every archived account") is a bookmarkable URL.
 */
export default async function GymsPage(
  props: {
    searchParams: Promise<{ q?: string; status?: string; venueType?: string }>;
  },
) {
  const searchParams = await props.searchParams;
  await requireAdminSession();
  const q = searchParams.q ?? "";
  const status = searchParams.status ?? "";
  const venueType = searchParams.venueType ?? "";

  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (status) qs.set("status", status);
  if (venueType) qs.set("venueType", venueType);

  const { tenants } = await api<FleetResponse>(`/fleet${qs.toString() ? `?${qs}` : ""}`, { revalidate: 30, tags: ["fleet"] });
  const filtered = Boolean(q || status || venueType);
  const paying = tenants.filter((t) => !t.billingExempt && t.billingStatus === "active").length;
  const exempt = tenants.filter((t) => t.billingExempt).length;
  const plural = tenants.length === 1 ? "business" : "businesses";
  const toolbarKey = JSON.stringify([q, status, venueType]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Businesses"
        sub={`${tenants.length} ${plural} · ${paying} paying · ${exempt} exempt${filtered ? " · filtered" : ""}`}
        actions={
          <Link href="/provision" className="btn btn--primary btn--md">
            <Plus size={15} strokeWidth={2} aria-hidden />
            Provision business
          </Link>
        }
      />

      <Suspense fallback={null}>
        <BusinessesToolbar key={toolbarKey} q={q} status={status} venueType={venueType} />
      </Suspense>

      <Card style={{ padding: "18px 24px 16px" }}>
        <BusinessesTable tenants={tenants} now={Date.now()} open={openTenant} />
      </Card>
    </div>
  );
}

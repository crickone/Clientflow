import { notFound } from "next/navigation";

import { api, ApiError } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import { DataPanel } from "@/components/data/DataPanel";
import type { TenantData } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The Data tab. The person search is a query parameter rather than client
 * state so a support conversation can link straight to a match and the search
 * survives a refresh after a deletion.
 */
export default async function TenantDataPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ q?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();

  const me = await requireAdminSession();
  const q = (searchParams.q ?? "").trim();
  let data: TenantData;
  try {
    data = await api<TenantData>(`/tenants/${id}/data${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  return <DataPanel tenantId={id} data={data} query={q} isOwner={me.role === "owner"} />;
}

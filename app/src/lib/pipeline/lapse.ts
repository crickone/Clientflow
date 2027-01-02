import "server-only";

import type { TenantDb } from "@/lib/db/tenant";
import { pipelineWith, recomputeLapsedAllTenants as runAllTenants, type PipelineDb } from "./index";

export function recomputeLapsed(
  conn: TenantDb,
  tenantId?: number,
): { lapsed: number; reactivated: number } {
  return pipelineWith({
    db: conn as unknown as PipelineDb,
    ...(tenantId !== undefined ? { tenantId } : {}),
  }).recomputeLapsed();
}

export function recomputeLapsedAllTenants(): {
  tenants: number;
  lapsed: number;
  reactivated: number;
} {
  return runAllTenants();
}

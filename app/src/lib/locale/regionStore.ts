import "server-only";

import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import { normalizeRegionConfig, type RegionConfig } from "./region";

const REGION_KEY = "tenant_region_config";

export function getTenantRegion(): RegionConfig {
  return normalizeRegionConfig(readKey<Partial<RegionConfig> | null>(REGION_KEY, null));
}

export function getTenantRegionFor(tenantId: number): RegionConfig {
  return normalizeRegionConfig(
    readKeyForTenant<Partial<RegionConfig> | null>(tenantId, REGION_KEY, null),
  );
}

export function saveTenantRegion(cfg: Partial<RegionConfig>): RegionConfig {
  const normalized = normalizeRegionConfig(cfg);
  setKey(REGION_KEY, normalized);
  return normalized;
}

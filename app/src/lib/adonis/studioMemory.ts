import "server-only";

import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import {
  normalizeStudioMemory,
  type StudioMemoryRecord,
} from "./studioMemoryModel";

const STUDIO_MEMORY_KEY = "adonis_studio_memory";

export function getStudioMemory(): StudioMemoryRecord {
  return normalizeStudioMemory(
    readKey<Partial<StudioMemoryRecord> | string | null>(STUDIO_MEMORY_KEY, null),
  );
}

export function getStudioMemoryForTenant(tenantId: number): StudioMemoryRecord {
  return normalizeStudioMemory(
    readKeyForTenant<Partial<StudioMemoryRecord> | string | null>(
      tenantId,
      STUDIO_MEMORY_KEY,
      null,
    ),
  );
}

export function saveStudioMemory(
  content: string,
  updatedBy: string | null,
  nowIso: string = new Date().toISOString(),
): StudioMemoryRecord {
  const normalized = normalizeStudioMemory({
    content,
    updatedAt: nowIso,
    updatedBy,
  });
  setKey(STUDIO_MEMORY_KEY, normalized);
  return normalized;
}

import { isAuthEnabled } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { resolveActiveProvider } from "@/lib/serp/registry";
import { getAllSettings, listBusinesses } from "@/lib/tracker/store";

export function getShellData() {
  const db = getDb();
  const settings = getAllSettings(db);
  const resolved = resolveActiveProvider(settings);
  const businesses = listBusinesses(db).map((b) => ({
    id: b.id,
    name: b.name,
    domain: b.domain,
  }));

  return {
    businesses,
    activeProvider: resolved.effectiveMode,
    providerLabel: resolved.provider.label,
    authEnabled: isAuthEnabled(),
    settings,
  };
}

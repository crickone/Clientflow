import { AppShell } from "@/components/AppShell";
import { SettingsClient } from "@/components/SettingsClient";
import { getDb } from "@/lib/db/client";
import { resolveActiveProvider } from "@/lib/serp/registry";
import { getMonthToDateSpendUsd } from "@/lib/tracker/store";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const db = getDb();
  const shell = getShellData();
  const resolved = resolveActiveProvider(shell.settings);

  return (
    <AppShell
      businesses={shell.businesses}
      activeProvider={shell.activeProvider}
      providerLabel={shell.providerLabel}
      authEnabled={shell.authEnabled}
    >
      <SettingsClient
        initialSettings={shell.settings}
        effectiveProvider={resolved.effectiveMode}
        configuredProviders={resolved.configuredProviders}
        mtdSpendUsd={getMonthToDateSpendUsd(db)}
        authEnabled={shell.authEnabled}
      />
    </AppShell>
  );
}

import { AppShell } from "@/components/AppShell";
import { LookupClient } from "@/components/LookupClient";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default function LookupPage() {
  const shell = getShellData();

  return (
    <AppShell
      businesses={shell.businesses}
      activeProvider={shell.activeProvider}
      providerLabel={shell.providerLabel}
      authEnabled={shell.authEnabled}
    >
      <LookupClient
        defaultLocation={shell.settings.default_location || "Dublin, Ireland"}
        defaultCountry={shell.settings.default_country_code || "IE"}
        activeProvider={shell.activeProvider}
        providerLabel={shell.providerLabel}
      />
    </AppShell>
  );
}

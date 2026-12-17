import { NotifyPrefsCard, SettingsCards } from "@/components/SettingsCards";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import type { PlatformSettings } from "@/lib/settingsCards";
import type { StaffResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [s, staff] = await Promise.all([
    api<PlatformSettings>("/settings"),
    api<StaffResponse>("/staff"),
  ]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Platform settings"
        sub="Platform prices, VAT, Stripe Connect fee, and monthly allowances. Changes apply fleet-wide; each card saves independently."
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))",
          gap: 20,
          alignItems: "stretch",
        }}
      >
        <SettingsCards settings={s} />

        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Payment gateway</h2>
            <span className="chip active">{s.provider}</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Active SaaS billing gateway configured via <code style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12 }}>PAYMENT_PROVIDER</code> in the main app environment.
          </p>
        </div>

        <NotifyPrefsCard initial={staff.you.notify} />
      </div>
    </div>
  );
}

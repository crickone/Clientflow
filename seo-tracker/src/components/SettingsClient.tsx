"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CheckCircle2,
  Loader2,
  PlugZap,
  Save,
  Shield,
  XCircle,
} from "lucide-react";
import type { ProviderId } from "@/lib/serp/types";

interface SettingsClientProps {
  initialSettings: Record<string, string>;
  effectiveProvider: ProviderId;
  configuredProviders: Record<ProviderId, boolean>;
  mtdSpendUsd: number;
  authEnabled: boolean;
}

export function SettingsClient({
  initialSettings,
  effectiveProvider,
  configuredProviders,
  mtdSpendUsd,
  authEnabled,
}: SettingsClientProps) {
  const router = useRouter();
  const [serpProvider, setSerpProvider] = useState(
    initialSettings.serp_provider || "auto",
  );
  const [spendCap, setSpendCap] = useState(
    initialSettings.monthly_spend_cap_usd || "25",
  );
  const [serperDepth, setSerperDepth] = useState(
    initialSettings.serper_organic_depth || "30",
  );
  const [serperUnitCost, setSerperUnitCost] = useState(
    initialSettings.serper_unit_cost_usd || "0.001",
  );
  const [defaultLocation, setDefaultLocation] = useState(
    initialSettings.default_location || "Dublin, Ireland",
  );
  const [defaultCountry, setDefaultCountry] = useState(
    initialSettings.default_country_code || "IE",
  );

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<ProviderId | null>(null);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serp_provider: serpProvider,
          monthly_spend_cap_usd: Number(spendCap),
          serper_organic_depth: Number(serperDepth),
          serper_unit_cost_usd: Number(serperUnitCost),
          default_location: defaultLocation,
          default_country_code: defaultCountry,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings.");
      setMessage({
        type: "ok",
        text: `Settings saved. Active SERP source: ${data.providerLabel}.`,
      });
      router.refresh();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save settings.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(provider: ProviderId) {
    setTesting(provider);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/test-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      setMessage({
        type: data.ok ? "ok" : "err",
        text: `${data.label}: ${data.message}`,
      });
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Connection test failed.",
      });
    } finally {
      setTesting(null);
    }
  }

  const providerCards: Array<{
    id: ProviderId;
    name: string;
    envHint: string;
    detail: string;
  }> = [
    {
      id: "dataforseo",
      name: "DataForSEO",
      envHint: "DATAFORSEO_LOGIN + DATAFORSEO_PASSWORD",
      detail:
        "Pay-as-you-go industry standard. Single call pulls Organic #1-#100 + Local 3-Pack plus dedicated Google Maps #1-#20.",
    },
    {
      id: "serper",
      name: "Serper.dev",
      envHint: "SERPER_API_KEY",
      detail:
        "Fast single-key API with free starter credits. Supports Organic + Local Pack and Google Maps with configurable organic depth.",
    },
    {
      id: "demo",
      name: "Demo Mode",
      envHint: "Built-in (no keys required)",
      detail:
        "Offline deterministic SERP generator ($0 cost) for local development, demos, and UI verification.",
    },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Configure your SERP provider, monthly spend cap, and default regional
          targeting.
        </p>
      </div>

      {message && (
        <div
          className={`px-4 py-3 rounded-xl text-sm border ${
            message.type === "ok"
              ? "bg-[var(--success-soft)] border-[rgba(63,185,80,0.3)] text-[var(--success)]"
              : "bg-[var(--danger-soft)] border-[rgba(248,81,73,0.3)] text-[var(--danger)]"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Provider credential status */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {providerCards.map((p) => {
          const ok = configuredProviders[p.id];
          const active = effectiveProvider === p.id;
          return (
            <div
              key={p.id}
              className={`panel p-4 flex flex-col justify-between gap-3 ${
                active ? "!border-[rgba(91,149,255,0.45)]" : ""
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{p.name}</span>
                  {ok ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--success)]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-tertiary)]">
                      <XCircle className="w-3.5 h-3.5" />
                      Not set
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-[var(--text-tertiary)] mt-1">
                  {p.envHint}
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-2 leading-relaxed">
                  {p.detail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTest(p.id)}
                disabled={testing === p.id}
                className="btn-secondary !py-1.5 !text-xs w-full"
              >
                {testing === p.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" />
                )}
                Test {p.name}
              </button>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleSave} className="panel p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Active SERP Provider
            </label>
            <select
              value={serpProvider}
              onChange={(e) => setSerpProvider(e.target.value)}
              className="input-field"
            >
              <option value="auto">
                Auto-detect (DataForSEO -&gt; Serper -&gt; Demo)
              </option>
              <option value="dataforseo">DataForSEO</option>
              <option value="serper">Serper.dev</option>
              <option value="demo">Demo Mode (offline)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Monthly Spend Cap (USD) — MTD: ${mtdSpendUsd.toFixed(4)}
            </label>
            <input
              type="number"
              min="1"
              step="1"
              value={spendCap}
              onChange={(e) => setSpendCap(e.target.value)}
              className="input-field tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Serper Organic Depth Cap
            </label>
            <select
              value={serperDepth}
              onChange={(e) => setSerperDepth(e.target.value)}
              className="input-field"
            >
              <option value="10">Top 10 (1 credit / keyword)</option>
              <option value="20">Top 20 (up to 2 credits / keyword)</option>
              <option value="30">Top 30 (up to 3 credits / keyword)</option>
              <option value="50">Top 50 (up to 5 credits / keyword)</option>
              <option value="100">Top 100 (up to 10 credits / keyword)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Serper Estimated Cost per Call (USD)
            </label>
            <input
              type="number"
              min="0.0001"
              step="0.0001"
              value={serperUnitCost}
              onChange={(e) => setSerperUnitCost(e.target.value)}
              className="input-field tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Default Location for New Businesses
            </label>
            <input
              value={defaultLocation}
              onChange={(e) => setDefaultLocation(e.target.value)}
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Default Country Code (ISO)
            </label>
            <input
              maxLength={2}
              value={defaultCountry}
              onChange={(e) => setDefaultCountry(e.target.value.toUpperCase())}
              className="input-field uppercase"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[var(--hairline)]">
          <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
            <Shield className="w-4 h-4" />
            {authEnabled
              ? "Agency password gate is active (ADMIN_PASSWORD is set)."
              : "Local dev mode — set ADMIN_PASSWORD in .env.local to require sign-in."}
          </div>

          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </form>
    </div>
  );
}

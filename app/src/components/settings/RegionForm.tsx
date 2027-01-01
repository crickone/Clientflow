"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Globe } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input, Label } from "@/components/ui/Input";
import { updateTenantRegion } from "@/app/settings/venue/actions";
import { REGION_PRESETS, type RegionConfig, type RegionPresetId } from "@/lib/locale/region";

const CHOICES: Array<{
  id: RegionPresetId;
  title: string;
  detail: string;
}> = [
  {
    id: "IE",
    title: "Ireland (EUR €)",
    detail: "Europe/Dublin · SEPA Core Direct Debit · 23% VAT default",
  },
  {
    id: "UK",
    title: "United Kingdom (GBP £)",
    detail: "Europe/London · Bacs Direct Debit · 20% VAT default",
  },
  {
    id: "EU",
    title: "Eurozone (EUR €)",
    detail: "Europe/Berlin · SEPA Core Direct Debit · 19% VAT default",
  },
  {
    id: "US_EAST",
    title: "United States East (USD $)",
    detail: "America/New_York · Stripe USD",
  },
  {
    id: "US_WEST",
    title: "United States West (USD $)",
    detail: "America/Los_Angeles · Stripe USD",
  },
  {
    id: "AU",
    title: "Australia (AUD $)",
    detail: "Australia/Sydney · 10% GST default",
  },
  {
    id: "AE",
    title: "UAE (AED)",
    detail: "Asia/Dubai · 5% VAT default",
  },
];

export function RegionForm({ current }: { current: RegionConfig }) {
  const router = useRouter();
  const [presetId, setPresetId] = useState<RegionPresetId>(current.presetId);
  const [vatPct, setVatPct] = useState<string>(String(current.defaultTaxRateBp / 100));
  const [pending, start] = useTransition();

  const selectedPreset = REGION_PRESETS[presetId];
  const parsedVatBp = Math.round(Math.max(0, Math.min(50, Number(vatPct) || 0)) * 100);
  const dirty = presetId !== current.presetId || parsedVatBp !== current.defaultTaxRateBp;

  function pickPreset(id: RegionPresetId) {
    setPresetId(id);
    setVatPct(String(REGION_PRESETS[id].defaultTaxRateBp / 100));
  }

  function save() {
    start(async () => {
      const res = await updateTenantRegion({ presetId, defaultTaxRateBp: parsedVatBp });
      toast.success(`Region updated to ${res.region.countryCode} (${res.region.currency}, ${res.region.timeZone})`);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        {CHOICES.map((c) => {
          const active = c.id === presetId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => pickPreset(c.id)}
              disabled={pending}
              style={{
                textAlign: "left",
                padding: "12px 14px",
                borderRadius: "var(--radius)",
                border: active ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                background: active ? "var(--surface-2)" : "var(--surface-1)",
                cursor: "pointer",
                display: "grid",
                gap: 4,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{c.title}</span>
                {active && <Check size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />}
              </div>
              <span style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.4 }}>{c.detail}</span>
            </button>
          );
        })}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
          paddingTop: 4,
        }}
      >
        <div style={{ maxWidth: 260 }}>
          <Label htmlFor="region-vat-pct">
            Default {selectedPreset.taxLabel} rate (%) for accounting exports
          </Label>
          <Input
            id="region-vat-pct"
            type="number"
            min={0}
            max={50}
            step={0.5}
            value={vatPct}
            onChange={(e) => setVatPct(e.target.value)}
            disabled={pending}
          />
          <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 4 }}>
            Use 0 for VAT-exempt clinical care, 20 for UK VAT, or 23 for Irish standard VAT.
          </div>
        </div>
        <Button onClick={save} disabled={!dirty || pending} loading={pending}>
          <Globe size={14} />
          Save region &amp; currency
        </Button>
      </div>
    </div>
  );
}

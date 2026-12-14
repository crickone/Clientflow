"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";

const PACKS = [
  { label: "+€25", cents: 2500 },
  { label: "+€50", cents: 5000 },
  { label: "+€100", cents: 10000 },
] as const;

export function CreditTopupButtons({
  product = "ai",
  returnPath = "/agents",
}: {
  product?: "ai" | "email" | "voice";
  returnPath?: string;
}) {
  const [loadingCents, setLoadingCents] = useState<number | null>(null);

  async function startTopup(cents: number) {
    setLoadingCents(cents);
    try {
      const res = await fetch("/api/billing/credits/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, amountCents: cents, returnPath }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; redirectUrl?: string; error?: string } | null;
      if (!res.ok || !json?.ok || !json.redirectUrl) {
        toast.error(json?.error ?? "Could not start credit top-up.");
        setLoadingCents(null);
        return;
      }
      window.location.href = json.redirectUrl;
    } catch {
      toast.error("Could not reach the billing server.");
      setLoadingCents(null);
    }
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      {PACKS.map((p) => (
        <Button
          key={p.cents}
          variant="outline"
          size="sm"
          disabled={loadingCents !== null}
          onClick={() => startTopup(p.cents)}
        >
          <Plus size={13} />
          {loadingCents === p.cents ? "Opening Stripe..." : p.label}
        </Button>
      ))}
    </div>
  );
}

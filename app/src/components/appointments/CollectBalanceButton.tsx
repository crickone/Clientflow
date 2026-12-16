"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { SecondaryMethod } from "@/lib/booking/summaryModel";

const METHODS: [SecondaryMethod, string][] = [
  ["card", "Card"],
  ["cash", "Cash"],
  ["bank_transfer", "Bank transfer"],
];

interface Props {
  appointmentId: number;
  balanceDueEur: number;
}

export function CollectBalanceButton({ appointmentId, balanceDueEur }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<SecondaryMethod>("card");
  const [amount, setAmount] = useState(balanceDueEur.toFixed(2));
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      toast.error("Enter a valid amount.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/appointments/${appointmentId}/collect-balance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountEur: val, paymentMethod: method }),
      });
      const data = (await res.json().catch(() => ({ ok: false }))) as {
        ok: boolean;
        fullyPaid?: boolean;
        error?: string;
      };
      if (!data.ok) {
        toast.error(data.error ?? "Could not record balance payment.");
        setSubmitting(false);
        return;
      }
      toast.success(data.fullyPaid ? "Balance paid in full." : "Payment recorded.");
      setOpen(false);
      setSubmitting(false);
      router.refresh();
    } catch {
      toast.error("Could not record balance payment.");
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)}>
        <CheckCircle2 size={14} aria-hidden />
        Collect €{balanceDueEur.toFixed(2)} balance
      </Button>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        marginTop: 10,
      }}
    >
      <div style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }} role="group" aria-label="Balance payment method">
        {METHODS.map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            onClick={() => setMethod(m)}
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12.5,
              fontWeight: 500,
              cursor: "pointer",
              border: method === m ? "1px solid var(--accent)" : "1px solid var(--hairline-strong)",
              background: method === m ? "var(--accent-soft)" : "var(--surface-2)",
              color: "var(--text-primary)",
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Input
        aria-label="Balance amount in euro"
        type="number"
        step="0.01"
        min="0.01"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        style={{ width: 96, height: 32, fontSize: 13 }}
      />
      <Button size="sm" disabled={submitting} onClick={submit}>
        {submitting ? "Saving…" : "Mark paid"}
      </Button>
      <Button size="sm" variant="ghost" disabled={submitting} onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}

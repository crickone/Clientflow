"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Input, Label } from "@/components/ui/Input";
import { assignMembershipAction } from "@/app/memberships/actions";

export interface AssignablePlanOption {
  id: number;
  name: string;
  priceCents: number;
  billingCount: number;
  billingInterval: string;
}

function formatPlanPrice(p: AssignablePlanOption): string {
  const eur = `€${(p.priceCents / 100).toLocaleString("en-IE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  const unit = p.billingCount === 1 ? p.billingInterval : `${p.billingCount} ${p.billingInterval}s`;
  return `${eur} / ${unit}`;
}

export function ClientAssignMembership({
  clientId,
  clientName,
  plans,
  today,
  variant = "outline",
}: {
  clientId: number;
  clientName: string;
  plans: AssignablePlanOption[];
  today: string;
  variant?: "primary" | "outline" | "secondary";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [planId, setPlanId] = useState<string>(plans[0] ? String(plans[0].id) : "");
  const [startDate, setStartDate] = useState(today);
  const [pending, start] = useTransition();

  if (plans.length === 0) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const mid = Number(planId);
    if (!mid) {
      toast.error("Choose a membership plan.");
      return;
    }
    start(async () => {
      const res = await assignMembershipAction(mid, clientId, startDate);
      if (res.ok) {
        toast.success("Membership assigned.");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={variant}
        onClick={() => {
          setPlanId(plans[0] ? String(plans[0].id) : "");
          setStartDate(today);
          setOpen(true);
        }}
      >
        <Plus size={14} />
        Assign membership
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Assign membership"
          description={`Add a recurring plan for ${clientName}.`}
        >
          <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <Label htmlFor="cam-plan">Membership plan</Label>
              <select
                id="cam-plan"
                className="field"
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                style={{
                  width: "100%",
                  background: "var(--field-bg)",
                  border: "1px solid var(--field-border)",
                  borderRadius: "var(--radius-field)",
                  padding: "12px 14px",
                  color: "var(--text-primary)",
                  fontSize: 14,
                  fontFamily: "inherit",
                }}
              >
                {plans.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} — {formatPlanPrice(p)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="cam-start">Start date</Label>
              <Input
                id="cam-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Assigning…" : "Assign membership"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

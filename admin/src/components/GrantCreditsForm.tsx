"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { fmtCents } from "@/lib/format";

function GrantSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button variant="primary" size="sm" type="submit" loading={pending}>
      Grant
    </Button>
  );
}

/**
 * Guarded numeric credit grant form wrapping a FormData server action.
 * Validates the euro amount and confirms with the operator before submitting.
 */
export function GrantCreditsForm({
  action,
  noun = "credits",
}: {
  /** `grantCreditsAction` bound to the tenant id (see ./actions.ts). */
  action: (formData: FormData) => void | Promise<void>;
  /** What's being granted, for the label + confirm copy — e.g. "AI credits". Defaults to "credits". */
  noun?: string;
}) {
  const [euros, setEuros] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ask = useConfirm();
  const confirmed = useRef(false);

  return (
    <form
      action={action}
      onSubmit={async (e) => {
        if (confirmed.current) {
          confirmed.current = false;
          return;
        }
        e.preventDefault();
        setError(null);
        const form = e.currentTarget;
        const amount = parseFloat(euros);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000) {
          setError("Enter an amount between €0.01 and €10,000.");
          return;
        }
        const label = fmtCents(Math.round(amount * 100));
        const r = await ask({
          title: `Grant ${label} in ${noun}`,
          body: "This cannot be undone from here.",
          confirmLabel: "Grant",
        });
        if (!r.ok) return;
        confirmed.current = true;
        form.requestSubmit();
      }}
      style={{ display: "flex", flexDirection: "column", gap: 6 }}
    >
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Grant {noun} (EUR)</span>
          <input
            className="input"
            type="number"
            step="0.01"
            min="0.01"
            max="10000"
            name="euros"
            placeholder="50.00"
            required
            value={euros}
            onChange={(e) => {
              setEuros(e.target.value);
              if (error) setError(null);
            }}
            style={{ width: 140 }}
          />
        </label>
        <GrantSubmitButton />
      </div>
      {error && (
        <span role="alert" style={{ color: "var(--red)", fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </form>
  );
}

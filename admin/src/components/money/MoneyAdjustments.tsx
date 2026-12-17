"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { moneyAction, type MoneyActionResult, type MoneyOp } from "@/app/(console)/gyms/[id]/money/adjustments-actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { fmtCents } from "@/lib/format";
import { notify } from "@/lib/toast";
import type { CreditRow, TenantMoney } from "@/lib/types";

/**
 * A negotiated price and the credits owed to a business.
 *
 * Every control here is owner-only in the API. A manager sees the same
 * figures without them, because knowing what a client pays is part of
 * answering their questions.
 */
export function MoneyAdjustments({
  tenantId,
  data,
  isOwner,
}: {
  tenantId: number;
  data: TenantMoney;
  isOwner: boolean;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<MoneyActionResult | null>(null);
  const [price, setPrice] = useState(
    data.priceOverrideCents != null ? (data.priceOverrideCents / 100).toFixed(2) : "",
  );
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");

  // Keep the price input in sync when another control (e.g. plan preset) updates the override.
  useEffect(() => {
    setPrice(data.priceOverrideCents != null ? (data.priceOverrideCents / 100).toFixed(2) : "");
  }, [data.priceOverrideCents]);

  function run(body: MoneyOp, onOk?: () => void) {
    setResult(null);
    start(async () => {
      const r = await moneyAction(tenantId, body);
      if (r.ok) {
        notify.ok(r.note || "Saved");
        onOk?.();
        router.refresh();
      } else {
        setResult(r);
        notify.fail(r.error);
      }
    });
  }

  function savePrice(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = price.trim();
    if (!trimmed) {
      run({ op: "set-price", cents: null });
      return;
    }
    const euros = Number(trimmed);
    if (!Number.isFinite(euros) || euros < 0 || euros > 10_000) {
      setResult({ ok: false, error: "Enter a monthly price between €0 and €10,000 (e.g. 99 or 149.50)." });
      return;
    }
    run({ op: "set-price", cents: Math.round(euros * 100) });
  }

  async function addCredit(e: React.FormEvent) {
    e.preventDefault();
    const euros = Number(amount.trim());
    if (!Number.isFinite(euros) || euros <= 0 || euros > 10_000) {
      setResult({ ok: false, error: "Enter a credit amount between €0.01 and €10,000." });
      return;
    }
    if (!description.trim()) {
      setResult({ ok: false, error: "Describe what the credit is for — it appears on their next invoice." });
      return;
    }
    const cents = Math.round(euros * 100);
    const r = await ask({
      title: `Add a credit of ${fmtCents(cents)}?`,
      body: description.trim(),
      confirmLabel: "Add credit",
      prompt: {
        label: "Why is this credit being given? (kept on the audit trail)",
        placeholder: "e.g. March outage goodwill",
        minLength: 3,
      },
    });
    if (!r.ok) return;
    run({ op: "add-credit", cents, description: description.trim(), reason: r.value }, () => {
      setAmount("");
      setDescription("");
    });
  }

  async function withdrawCredit(credit: CreditRow) {
    const r = await ask({
      title: `Withdraw ${fmtCents(credit.netCents)} credit?`,
      body: `"${credit.description}" will no longer be deducted from their next invoice.`,
      confirmLabel: "Withdraw credit",
      danger: true,
    });
    if (!r.ok) return;
    run({ op: "cancel-credit", creditId: credit.id });
  }

  const onPlatformPrice = data.priceOverrideCents == null;

  return (
    <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 className="card-title" style={{ margin: "0 0 4px" }}>
            Price override &amp; invoice credits
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            {onPlatformPrice
              ? `Using the platform base price of ${fmtCents(data.platformPriceCents)}/mo.`
              : `Custom monthly rate of ${fmtCents(data.priceOverrideCents!)}/mo (platform default is ${fmtCents(data.platformPriceCents)}/mo).`}
            {data.outstandingCreditCents > 0 &&
              ` ${fmtCents(data.outstandingCreditCents)} in credits will come off the next invoice.`}
          </p>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span className={`chip ${onPlatformPrice ? "" : "pending_payment"}`}>
            {onPlatformPrice ? "Platform rate" : "Custom rate"}
          </span>
          {data.outstandingCreditCents > 0 && (
            <span className="chip active">{fmtCents(data.outstandingCreditCents)} owed</span>
          )}
        </div>
      </div>

      {result && !result.ok && (
        <div
          role="alert"
          style={{
            padding: "10px 14px",
            borderRadius: "var(--radius)",
            fontSize: 13,
            color: "var(--red)",
            background: "var(--danger-soft)",
            border: "1px solid color-mix(in srgb, var(--danger) 35%, transparent)",
          }}
        >
          {result.error}
        </div>
      )}

      {isOwner && (
        <>
          <form onSubmit={savePrice} style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Monthly price override (€ ex-VAT)</span>
              <input
                id="price-override"
                className="input"
                type="text"
                inputMode="decimal"
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  if (result) setResult(null);
                }}
                placeholder={(data.platformPriceCents / 100).toFixed(2)}
                disabled={pending}
                style={{ width: 150 }}
              />
            </label>
            <Button type="submit" variant="primary" size="md" loading={pending}>
              Save price
            </Button>
            {!onPlatformPrice && (
              <Button
                type="button"
                variant="ghost"
                size="md"
                disabled={pending}
                onClick={() => run({ op: "set-price", cents: null })}
              >
                Use platform price
              </Button>
            )}
            <span style={{ fontSize: 12, color: "var(--text-tertiary)", flexBasis: "100%" }}>
              Leave blank to fall back to the platform default. Applies to future invoices only.
            </span>
          </form>

          <form
            onSubmit={addCredit}
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-end",
              flexWrap: "wrap",
              paddingTop: 18,
              borderTop: "1px solid var(--grid)",
            }}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Invoice credit (€)</span>
              <input
                id="credit-amount"
                className="input"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (result) setResult(null);
                }}
                placeholder="25.00"
                disabled={pending}
                style={{ width: 115 }}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 220px" }}>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Line item description (shown on invoice)</span>
              <input
                id="credit-desc"
                className="input"
                type="text"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (result) setResult(null);
                }}
                placeholder="Goodwill — March outage"
                disabled={pending}
                style={{ width: "100%" }}
              />
            </label>
            <Button type="submit" variant="secondary" size="md" loading={pending}>
              Add credit
            </Button>
          </form>
        </>
      )}

      {data.credits.length > 0 && (
        <div className="tbl-scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>Credit</th>
                <th>Amount</th>
                <th>State</th>
                <th style={{ width: 1 }} />
              </tr>
            </thead>
            <tbody>
              {data.credits.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div style={{ color: "var(--text-primary)" }}>{c.description}</div>
                    {c.reason && <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>{c.reason}</div>}
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{fmtCents(c.netCents)}</td>
                  <td>
                    {c.appliedAt ? (
                      <span className="chip" style={{ backgroundColor: "var(--surface-2)", color: "var(--muted)" }}>
                        Applied to #{c.appliedInvoiceId}
                      </span>
                    ) : (
                      <span className="chip active">Owed</span>
                    )}
                  </td>
                  <td>
                    {isOwner && !c.appliedAt && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => withdrawCredit(c)}
                      >
                        Withdraw
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!isOwner && (
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)" }}>
          Changing a business&rsquo;s price or issuing invoice credits requires owner access.
        </p>
      )}
    </Card>
  );
}

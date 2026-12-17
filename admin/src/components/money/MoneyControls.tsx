"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { tenantAction, type TenantActionName } from "@/app/(console)/gyms/[id]/actions";
import { moneyAction } from "@/app/(console)/gyms/[id]/money/adjustments-actions";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { fmtCents } from "@/lib/format";
import { PLAN_OPTIONS, type PlanOption } from "@/lib/plans";
import { notify } from "@/lib/toast";

/**
 * Action button for tenant endpoints listed in `REASON_REQUIRED_ACTIONS`
 * (suspend, comp, waive, offboard, purge-now). Always prompts for a short
 * audit reason (and optional slug confirmation) before invoking the action.
 */
export function ReasonActionButton({
  tenantId,
  action,
  body,
  label,
  confirmTitle,
  confirmBody,
  confirmLabel,
  promptLabel = "Reason (recorded in audit log)",
  promptPlaceholder = "Short reason…",
  slug,
  danger,
  variant,
  done,
  redirectTo,
  undo,
}: {
  tenantId: number;
  action: TenantActionName;
  body?: Record<string, unknown>;
  label: string;
  confirmTitle?: string;
  confirmBody: string;
  confirmLabel?: string;
  promptLabel?: string;
  promptPlaceholder?: string;
  slug?: string;
  danger?: boolean;
  variant?: "primary" | "secondary" | "destructive" | "ghost" | "outline";
  done?: string;
  redirectTo?: string;
  undo?: { label: string; action: TenantActionName; body?: Record<string, unknown> };
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const ask = useConfirm();

  async function onClick() {
    setError(null);
    const r = await ask({
      title: confirmTitle ?? label,
      body: confirmBody,
      confirmLabel: confirmLabel ?? label,
      danger,
      typeToConfirm: slug,
      prompt: { label: promptLabel, placeholder: promptPlaceholder, minLength: 3 },
    });
    if (!r.ok) return;

    start(async () => {
      const res = await tenantAction(tenantId, action, { ...(body ?? {}), reason: r.value });
      if (!res.ok) {
        const msg = res.error ?? "Action failed";
        setError(msg);
        notify.fail(msg);
        return;
      }
      const message = done ?? `${label}: done`;
      if (undo) {
        notify.undo(message, {
          label: undo.label,
          onUndo: () => {
            start(async () => {
              const u = await tenantAction(tenantId, undo.action, undo.body ?? {});
              if (!u.ok) notify.fail(u.error ?? "Could not undo that");
              else notify.ok(`${undo.label}: done`);
              router.refresh();
            });
          },
        });
      } else {
        notify.ok(message);
      }
      if (redirectTo) router.push(redirectTo);
      else router.refresh();
    });
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <Button
        type="button"
        size="sm"
        variant={variant ?? (danger ? "destructive" : "secondary")}
        loading={pending}
        onClick={onClick}
      >
        {label}
      </Button>
      {error && (
        <span role="alert" style={{ color: "var(--red)", fontSize: 11.5, maxWidth: 240 }}>
          {error}
        </span>
      )}
    </span>
  );
}

/** Owner-only refund trigger for paid invoices via POST /tenants/:id/money. */
export function RefundInvoiceButton({
  tenantId,
  invoiceId,
  grossCents,
  periodLabel,
}: {
  tenantId: number;
  invoiceId: number;
  grossCents: number;
  periodLabel: string;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const ask = useConfirm();

  async function onClick() {
    const r = await ask({
      title: `Refund ${fmtCents(grossCents)}?`,
      body: `Marks invoice #${invoiceId} (${periodLabel}) as refunded.`,
      confirmLabel: "Refund invoice",
      danger: true,
      prompt: {
        label: "Reason for refund (recorded in audit log)",
        placeholder: "e.g. Duplicate charge or goodwill refund",
        minLength: 3,
      },
    });
    if (!r.ok) return;

    start(async () => {
      const res = await moneyAction(tenantId, { op: "refund", invoiceId, reason: r.value });
      if (!res.ok) {
        notify.fail(res.error);
        return;
      }
      notify.ok(res.note || "Invoice refunded");
      router.refresh();
    });
  }

  return (
    <Button type="button" size="sm" variant="destructive" loading={pending} onClick={onClick}>
      Refund
    </Button>
  );
}

const VENUE_OPTIONS = [
  { value: "gym" as const, label: "Gym" },
  { value: "clinic" as const, label: "Clinic" },
  { value: "gaa_club" as const, label: "GAA Club" },
];

export function VenueTypeSwitch({
  tenantId,
  current,
}: {
  tenantId: number;
  current: string | null;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const ask = useConfirm();

  async function pick(value: "gym" | "clinic" | "gaa_club", label: string) {
    if (pending || current === value) return;
    const r = await ask({
      title: `Switch venue type to ${label}?`,
      body: `Updates this business's app vocabulary, default modules, and scheduling mode for a ${label}.`,
      confirmLabel: `Switch to ${label}`,
    });
    if (!r.ok) return;

    start(async () => {
      const res = await tenantAction(tenantId, "venue-type", { venueType: value });
      if (!res.ok) {
        notify.fail(res.error ?? "Could not update venue type");
        return;
      }
      notify.ok(`Venue type set to ${label}`);
      router.refresh();
    });
  }

  return (
    <div className="seg" role="group" aria-label="Venue type">
      {VENUE_OPTIONS.map((opt) => {
        const active = current === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            className={active ? "on" : undefined}
            aria-pressed={active}
            disabled={pending || active}
            onClick={() => pick(opt.value, opt.label)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function PlanPresetGrid({
  tenantId,
  venueType,
  currentPriceCents,
  currentAiCents,
}: {
  tenantId: number;
  venueType: string | null;
  currentPriceCents: number | null;
  currentAiCents: number;
}) {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const ask = useConfirm();

  async function applyPreset(plan: PlanOption) {
    if (pendingKey) return;
    const r = await ask({
      title: `Apply ${plan.name}?`,
      body: `Sets monthly subscription to €${plan.monthlyEur}/mo ex-VAT, monthly free AI allowance to €${plan.aiCreditsEur}/mo, and applies the ${plan.name} module switches.`,
      confirmLabel: `Apply ${plan.name.replace(/^Adonis /, "")}`,
    });
    if (!r.ok) return;

    setPendingKey(plan.key);
    start(async () => {
      const res = await tenantAction(tenantId, "apply-plan", { planKey: plan.key });
      setPendingKey(null);
      if (!res.ok) {
        notify.fail(res.error ?? "Could not apply plan preset");
        return;
      }
      notify.ok(`${plan.name} applied`, `€${plan.monthlyEur}/mo ex-VAT · €${plan.aiCreditsEur}/mo AI credits`);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 10 }}>
      {PLAN_OPTIONS.map((p) => {
        const isCurrent =
          currentPriceCents === p.monthlyEur * 100 && currentAiCents === p.aiCreditsEur * 100;
        const isRecommended =
          venueType === "gaa_club"
            ? p.key === "gaa_club"
            : venueType === "gym" || venueType === "clinic"
              ? p.key === "growth"
              : false;
        const isApplying = pendingKey === p.key;

        return (
          <button
            key={p.key}
            type="button"
            disabled={pendingKey !== null}
            onClick={() => applyPreset(p)}
            style={{
              textAlign: "left",
              padding: "12px 14px",
              borderRadius: "var(--radius)",
              border: isCurrent
                ? "1.5px solid var(--accent)"
                : "1px solid var(--hairline)",
              background: isCurrent
                ? "color-mix(in srgb, var(--accent) 10%, var(--surface-2))"
                : "var(--surface-2)",
              cursor: pendingKey ? "wait" : "pointer",
              opacity: pendingKey && !isApplying ? 0.6 : 1,
              display: "flex",
              flexDirection: "column",
              gap: 4,
              transition: "border-color 0.15s var(--ease), background 0.15s var(--ease)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                {isApplying ? "Applying…" : p.name}
              </span>
              {isCurrent ? (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    padding: "1px 7px",
                    borderRadius: 999,
                    background: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                  }}
                >
                  Active rate
                </span>
              ) : isRecommended ? (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    padding: "1px 7px",
                    borderRadius: 999,
                    background: "var(--surface-3)",
                    color: "var(--text-secondary)",
                  }}
                >
                  Recommended
                </span>
              ) : null}
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
              €{p.monthlyEur}/mo{" "}
              <span style={{ fontWeight: 400, fontSize: 11.5, color: "var(--text-tertiary)" }}>ex-VAT</span>
            </div>
            <div style={{ fontSize: 12, color: "var(--green)", fontWeight: 500 }}>
              €{p.aiCreditsEur}/mo AI credits
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.4, marginTop: 2 }}>
              {p.tagline}
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** Inline credit-grant form that calls `tenantAction` directly with toast + refresh. */
export function CreditGrantControl({
  tenantId,
  actionName,
  noun,
}: {
  tenantId: number;
  actionName: "grant-credits" | "grant-ai-credits" | "grant-voice-credits";
  noun: string;
}) {
  const [euros, setEuros] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const ask = useConfirm();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const amount = parseFloat(euros.trim());
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000) {
      setError("Enter an amount between €0.01 and €10,000.");
      return;
    }
    const cents = Math.round(amount * 100);
    const r = await ask({
      title: `Grant ${fmtCents(cents)} in ${noun}?`,
      body: "Credits are added to the prepaid balance immediately and cannot be undone from here.",
      confirmLabel: "Grant credits",
    });
    if (!r.ok) return;

    start(async () => {
      const res = await tenantAction(tenantId, actionName, { cents });
      if (!res.ok) {
        const msg = res.error ?? `Failed to grant ${noun}.`;
        setError(msg);
        notify.fail(msg);
        return;
      }
      setEuros("");
      notify.ok(`Granted ${fmtCents(cents)} in ${noun}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Grant {noun} (EUR)</span>
          <input
            className="input"
            type="number"
            step="0.01"
            min="0.01"
            max="10000"
            placeholder="50.00"
            value={euros}
            onChange={(e) => {
              setEuros(e.target.value);
              if (error) setError(null);
            }}
            disabled={pending}
            style={{ width: 140 }}
          />
        </label>
        <Button type="submit" size="sm" variant="primary" loading={pending}>
          Grant
        </Button>
      </div>
      {error && (
        <span role="alert" style={{ color: "var(--red)", fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </form>
  );
}

/** Inline cap / allowance setter for AI allowance, Voice cap, and Email monthly included sends. */
export function CapSettingControl({
  tenantId,
  actionName,
  label,
  buttonLabel,
  currentValue,
  min,
  max,
  unit,
  allowReset,
}: {
  tenantId: number;
  actionName: "ai-cap" | "voice-cap" | "email-included";
  label: string;
  buttonLabel: string;
  /** In EUR for ai-cap / voice-cap, or integer sends for email-included. */
  currentValue: number;
  min: number;
  max: number;
  unit: "eur" | "int";
  allowReset?: boolean;
}) {
  const [val, setVal] = useState(String(currentValue));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  useEffect(() => {
    setVal(String(currentValue));
  }, [currentValue]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const num = Number(val.trim());
    if (!Number.isFinite(num) || num < min || num > max || (unit === "int" && !Number.isInteger(num))) {
      setError(
        unit === "int"
          ? `Enter a whole number between ${min.toLocaleString("en-IE")} and ${max.toLocaleString("en-IE")}.`
          : `Enter an amount between €${min} and €${max}.`,
      );
      return;
    }

    start(async () => {
      const body =
        actionName === "email-included"
          ? { includedSends: num }
          : { capCents: Math.round(num * 100) };
      const res = await tenantAction(tenantId, actionName, body);
      if (!res.ok) {
        const msg = res.error ?? "Failed to save.";
        setError(msg);
        notify.fail(msg);
        return;
      }
      notify.ok(`${label} updated`);
      router.refresh();
    });
  }

  function onReset() {
    setError(null);
    start(async () => {
      const res = await tenantAction(tenantId, "email-included", { includedSends: null });
      if (!res.ok) {
        const msg = res.error ?? "Failed to reset allowance.";
        setError(msg);
        notify.fail(msg);
        return;
      }
      notify.ok("Reset to platform email allowance");
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{label}</span>
          <input
            className="input"
            type="number"
            step="1"
            min={min}
            max={max}
            value={val}
            onChange={(e) => {
              setVal(e.target.value);
              if (error) setError(null);
            }}
            disabled={pending}
            style={{ width: 140 }}
          />
        </label>
        <Button type="submit" size="sm" variant="secondary" loading={pending}>
          {buttonLabel}
        </Button>
        {allowReset && (
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onReset}>
            Use platform default
          </Button>
        )}
      </div>
      {error && (
        <span role="alert" style={{ color: "var(--red)", fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </form>
  );
}

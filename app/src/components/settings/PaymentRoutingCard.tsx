"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Check, CreditCard, Landmark } from "lucide-react";
import { toast } from "sonner";

import { setRecurringBillingRailAction } from "@/app/settings/connections/actions";
import type { RecurringBillingRail } from "@/lib/memberships/billingModel";
import type { TenantBillingRailState } from "@/lib/memberships/billingRail";

export function PaymentRoutingCard({ state }: { state: TenantBillingRailState }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (!state.stripeConnected && !state.gocardlessConnected) {
    return null;
  }

  const choose = (next: RecurringBillingRail) => {
    if (next === state.activeRail) return;
    start(async () => {
      const res = await setRecurringBillingRailAction(next);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        next === "gocardless"
          ? "Recurring memberships now use GoCardless Direct Debit."
          : "Recurring memberships now use Stripe card billing.",
      );
      router.refresh();
    });
  };

  return (
    <section
      className="ui-card"
      style={{ padding: "22px 24px", display: "flex", flexDirection: "column", gap: 18 }}
    >
      <div>
        <div
          style={{
            fontSize: 11,
            fontFamily: "var(--font-mono), monospace",
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            color: "var(--text-tertiary)",
          }}
        >
          Payment routing
        </div>
        <h2 style={{ margin: "4px 0 4px", fontSize: 17, fontWeight: 600, color: "var(--text-primary)" }}>
          Choose how your clients pay
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          Recurring memberships run on one billing rail at a time so members can never be double-billed. Stripe handles instant card and Apple Pay checkouts for campaign offers and gift vouchers whenever connected.
        </p>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 14,
        }}
      >
        {/* Recurring memberships rail */}
        <div
          style={{
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius)",
            padding: 16,
            background: "var(--surface-2)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
              Recurring memberships
            </span>
            <span
              style={{
                fontSize: 11,
                fontFamily: "var(--font-mono), monospace",
                color: "var(--text-tertiary)",
                textTransform: "uppercase",
              }}
            >
              1 rail active
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <RailOption
              selected={state.activeRail === "gocardless"}
              enabled={state.gocardlessConnected}
              disabled={pending || !state.gocardlessConnected}
              liveCount={state.liveCountByRail.gocardless}
              icon={<Landmark size={15} />}
              title="GoCardless Direct Debit"
              subtitle="SEPA (EUR) and Bacs (GBP) bank mandates with zero card-expiry churn."
              recommended={state.canChooseRail}
              onClick={() => choose("gocardless")}
            />
            <RailOption
              selected={state.activeRail === "stripe"}
              enabled={state.stripeConnected}
              disabled={pending || !state.stripeConnected}
              liveCount={state.liveCountByRail.stripe}
              icon={<CreditCard size={15} />}
              title="Stripe Card"
              subtitle="Recurring card billing on your connected Stripe account."
              onClick={() => choose("stripe")}
            />
          </div>

          {state.switchBlockedReason && (
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                padding: "9px 11px",
                borderRadius: "var(--radius)",
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(245, 158, 11, 0.3)",
                fontSize: 12,
                color: "var(--text-secondary)",
                lineHeight: 1.45,
              }}
            >
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 2, color: "#d97706" }} />
              <span>{state.switchBlockedReason}</span>
            </div>
          )}
        </div>

        {/* One-off online payments */}
        <div
          style={{
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius)",
            padding: 16,
            background: "var(--surface-2)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
              One-off online checkouts
            </span>
            <span
              style={{
                fontSize: 11,
                fontFamily: "var(--font-mono), monospace",
                color: state.stripeConnected ? "#16a34a" : "var(--text-tertiary)",
                textTransform: "uppercase",
              }}
            >
              {state.stripeConnected ? "Active" : "Not connected"}
            </span>
          </div>

          <div
            style={{
              border: `1px solid ${state.stripeConnected ? "var(--accent)" : "var(--hairline)"}`,
              borderRadius: "var(--radius)",
              padding: "12px 14px",
              background: "var(--surface)",
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
            }}
          >
            <CreditCard size={16} style={{ marginTop: 2, color: "var(--text-secondary)", flexShrink: 0 }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                Stripe (Cards, Apple Pay, Google Pay)
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                {state.stripeConnected
                  ? "Powers instant checkouts for campaign offers and online gift vouchers."
                  : "Connect Stripe to take instant card and Apple Pay payments for campaign offers and gift vouchers alongside GoCardless Direct Debit."}
              </div>
              {!state.stripeConnected && (
                <Link
                  href="/settings/integrations/stripe"
                  style={{ fontSize: 12, fontWeight: 600, color: "var(--accent-ink)", marginTop: 4, textDecoration: "none" }}
                >
                  Connect Stripe &rarr;
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function RailOption({
  selected,
  enabled,
  disabled,
  liveCount,
  icon,
  title,
  subtitle,
  recommended = false,
  onClick,
}: {
  selected: boolean;
  enabled: boolean;
  disabled: boolean;
  liveCount: number;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  recommended?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        width: "100%",
        textAlign: "left",
        padding: "11px 13px",
        borderRadius: "var(--radius)",
        border: `1.5px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
        background: selected ? "var(--accent-soft)" : "var(--surface)",
        opacity: enabled ? 1 : 0.55,
        cursor: disabled ? "default" : "pointer",
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        fontFamily: "inherit",
      }}
    >
      <span
        style={{
          width: 18,
          height: 18,
          borderRadius: "50%",
          border: `1.5px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
          background: selected ? "var(--accent)" : "transparent",
          color: "var(--accent-contrast)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          marginTop: 1,
        }}
      >
        {selected ? <Check size={11} strokeWidth={3} /> : null}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span style={{ color: "var(--text-secondary)", display: "inline-flex" }}>{icon}</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{title}</span>
          {recommended && (
            <span
              style={{
                fontSize: 10,
                fontFamily: "var(--font-mono), monospace",
                textTransform: "uppercase",
                padding: "1px 6px",
                borderRadius: 999,
                background: "var(--surface-2)",
                color: "var(--text-secondary)",
                border: "1px solid var(--hairline)",
              }}
            >
              Recommended
            </span>
          )}
          {!enabled && (
            <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>Not connected</span>
          )}
          {liveCount > 0 && (
            <span style={{ fontSize: 11, color: "var(--text-tertiary)", marginLeft: "auto" }}>
              {liveCount} live
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 3, lineHeight: 1.4 }}>
          {subtitle}
        </div>
      </div>
    </button>
  );
}

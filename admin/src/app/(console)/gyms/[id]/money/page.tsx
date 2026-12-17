import { notFound } from "next/navigation";

import { ConfirmButton } from "@/components/ConfirmButton";
import { MoneyAdjustments } from "@/components/money/MoneyAdjustments";
import {
  CapSettingControl,
  CreditGrantControl,
  PlanPresetGrid,
  ReasonActionButton,
  RefundInvoiceButton,
  VenueTypeSwitch,
} from "@/components/money/MoneyControls";
import { StatusChip } from "@/components/StatusChip";
import { Card } from "@/components/ui/Card";
import { api, ApiError, soft } from "@/lib/api";
import { fmtCents, fmtDate, fmtDay } from "@/lib/format";
import { requireAdminSession } from "@/lib/session";
import type { InvoiceRow, TenantDetail, TenantMoney } from "@/lib/types";
import { tenantAction } from "../actions";

const INVOICE_CHIP: Record<InvoiceRow["status"], { bg: string; fg: string }> = {
  paid: { bg: "var(--success-soft)", fg: "var(--green)" },
  pending: { bg: "var(--accent-soft)", fg: "var(--accent-ink)" },
  failed: { bg: "var(--danger-soft)", fg: "var(--red)" },
  waived: { bg: "var(--surface-2)", fg: "var(--text-secondary)" },
  refunded: { bg: "var(--warning-soft)", fg: "var(--amber)" },
};

function InvoiceChip({ status }: { status: InvoiceRow["status"] }) {
  const c = INVOICE_CHIP[status];
  return (
    <span className="chip" style={{ backgroundColor: c.bg, color: c.fg }}>
      {status}
    </span>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "danger" | "muted";
}) {
  return (
    <div style={{ minWidth: 120 }}>
      <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 4 }}>{label}</div>
      <div
        style={{
          fontSize: 14,
          fontWeight: 500,
          fontVariantNumeric: "tabular-nums",
          color: tone === "danger" ? "var(--red)" : tone === "muted" ? "var(--text-secondary)" : "var(--text-primary)",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function UsageBar({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return (
    <div className="bar" aria-label={`${pct}% used`}>
      <i
        style={{
          width: `${pct}%`,
          background: pct >= 95 ? "var(--red)" : pct >= 75 ? "var(--amber)" : "var(--accent)",
        }}
      />
    </div>
  );
}

export default async function GymMoneyPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    error?: string;
    granted?: string;
    aiError?: string;
    aiGranted?: string;
    aiSaved?: string;
    voiceError?: string;
    voiceGranted?: string;
    voiceSaved?: string;
  }>;
}) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const id = Number(params.id);

  let data: TenantDetail;
  try {
    data = await api<TenantDetail>(`/tenants/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }

  const [me, money] = await Promise.all([
    requireAdminSession(),
    soft<TenantMoney | null>(api<TenantMoney>(`/tenants/${id}/money`), null, "tenant money"),
  ]);

  const { tenant, invoices } = data;
  const isOwner = me.role === "owner";
  const archivedAt = data.lifecycle?.archivedAt ?? null;
  const daysLeft = data.lifecycle?.daysLeft ?? null;
  const voiceAddon = data.addons.find((a) => a.key === "voice");
  const billing = tenant.billing;
  const status = billing?.status ?? null;
  const hasOutstanding = invoices.some((i) => i.status === "pending" || i.status === "failed");
  const effectiveMonthlyCents = money ? (money.priceOverrideCents ?? money.platformPriceCents) : null;

  return (
    <div className="money">
      <div className="money-col">
        {/* Subscription & billing status */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>Subscription &amp; billing</h2>
            {billing ? (
              <StatusChip status={billing.status} exempt={billing.billingExempt} />
            ) : (
              <span className="chip">No billing</span>
            )}
          </div>

          <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
            <Metric
              label="Monthly rate (ex-VAT)"
              value={
                billing?.billingExempt
                  ? "Exempt (€0)"
                  : effectiveMonthlyCents != null
                    ? `${fmtCents(effectiveMonthlyCents)}/mo`
                    : "—"
              }
            />
            <Metric
              label="Card on file"
              value={billing?.cardLast4 ? `•••• ${billing.cardLast4}` : "No card"}
              tone={billing?.cardLast4 ? undefined : "muted"}
            />
            <Metric
              label="Next renewal"
              value={fmtDay(billing?.nextRenewalAt ?? null)}
            />
          </div>

          {billing === null ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13 }}>
              No billing record is configured for this business yet.
            </p>
          ) : billing.billingExempt ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 14, borderTop: "1px solid var(--grid)" }}>
              <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13 }}>
                Billing exempt — usable immediately and never invoiced until exemption is removed.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <ConfirmButton
                  label="Remove exemption"
                  confirm="Remove billing exemption for this business? It moves to Awaiting payment and re-enters the payment gate."
                  action={tenantAction.bind(null, tenant.id, "unexempt", {})}
                  done="Billing exemption removed"
                />
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 14, borderTop: "1px solid var(--grid)" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
                {hasOutstanding && (
                  <ConfirmButton
                    label="Charge now"
                    className="btn btn--primary btn--sm"
                    confirm="Attempt to charge the card on file for the outstanding invoice now?"
                    action={tenantAction.bind(null, tenant.id, "charge-now", {})}
                    done="Charge succeeded"
                  />
                )}
                {status === "suspended" ? (
                  <ConfirmButton
                    label="Reactivate"
                    className="btn btn--primary btn--sm"
                    confirm="Reactivate this business? Members and staff regain access immediately."
                    action={tenantAction.bind(null, tenant.id, "reactivate", {})}
                    done="Business reactivated"
                  />
                ) : status !== "cancelled" ? (
                  <ReasonActionButton
                    tenantId={tenant.id}
                    action="suspend"
                    label="Suspend"
                    danger
                    confirmTitle={`Suspend ${tenant.name}?`}
                    confirmBody="Members and staff lose access until the business is reactivated."
                    promptPlaceholder="e.g. Overdue balance or abuse report"
                    done="Business suspended"
                    undo={{ label: "Reactivate", action: "reactivate" }}
                  />
                ) : null}
                {isOwner && billing.nextRenewalAt && (
                  <ReasonActionButton
                    tenantId={tenant.id}
                    action="comp"
                    body={{ months: 1 }}
                    label="Comp 1 month"
                    confirmTitle="Comp 1 month?"
                    confirmBody="Pushes the next renewal date forward by one month with no charge."
                    promptPlaceholder="e.g. Onboarding delay goodwill"
                    done="Comped 1 month"
                  />
                )}
                <ConfirmButton
                  label="Mark exempt"
                  confirm="Mark this business billing-exempt? It stays usable and is never billed until exemption is removed."
                  action={tenantAction.bind(null, tenant.id, "exempt", {})}
                  done="Marked billing-exempt"
                />
              </div>
              {!isOwner && (
                <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
                  Comping months requires owner access.
                </p>
              )}
            </div>
          )}
        </Card>

        {/* Venue type */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>Venue type</h2>
            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              {tenant.venueType === "gaa_club"
                ? "GAA Club"
                : tenant.venueType === "gym"
                  ? "Gym"
                  : tenant.venueType === "clinic"
                    ? "Clinic"
                    : "Not set"}
            </span>
          </div>
          <div>
            <VenueTypeSwitch tenantId={tenant.id} current={tenant.venueType} />
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
            Sets this business&apos;s vocabulary, default modules, and scheduling mode (Members &amp; Classes, Clients &amp; Appointments, or Players, Squads &amp; Fixtures).
          </p>
        </Card>

        {/* Quick-apply plan preset */}
        {isOwner && (
          <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <h2 className="card-title" style={{ margin: "0 0 4px" }}>Plan presets</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                Sets monthly subscription price (ex-VAT), monthly free AI credit allowance, and module switches in one step.
              </p>
            </div>
            <PlanPresetGrid
              tenantId={tenant.id}
              venueType={tenant.venueType}
              currentPriceCents={money?.priceOverrideCents ?? null}
              currentAiCents={data.ai.freeTrancheCents}
            />
          </Card>
        )}

        {money && <MoneyAdjustments tenantId={id} data={money} isOwner={isOwner} />}
      </div>

      <div className="money-col">
        {/* Email marketing */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>Email marketing</h2>
            <span className={`chip ${data.marketingSuspended ? "suspended" : "active"}`}>
              {data.marketingSuspended ? "Suspended" : "Active"}
            </span>
          </div>

          <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
            <Metric
              label="Included this month"
              value={`${data.email.sentThisMonth.toLocaleString("en-IE")} / ${data.email.includedPerMonth.toLocaleString("en-IE")}`}
            />
            <Metric label="Credit balance" value={fmtCents(data.emailBalanceCents)} />
            <Metric
              label="Auto top-up"
              value={
                data.autoTopup.enabled
                  ? `${fmtCents(data.autoTopup.amountCents)} below ${fmtCents(data.autoTopup.thresholdCents)}`
                  : "Off"
              }
              tone={data.autoTopup.enabled ? undefined : "muted"}
            />
          </div>

          <UsageBar used={data.email.sentThisMonth} total={data.email.includedPerMonth} />

          <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
            <CreditGrantControl tenantId={tenant.id} actionName="grant-credits" noun="email credits" />
            <CapSettingControl
              tenantId={tenant.id}
              actionName="email-included"
              label="Monthly included sends"
              buttonLabel="Set allowance"
              currentValue={data.email.includedPerMonth}
              min={0}
              max={1_000_000}
              unit="int"
              allowReset
            />
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
            {data.marketingSuspended ? (
              <ConfirmButton
                label="Resume marketing"
                confirm="Resume email marketing for this business? Campaigns can be sent again."
                action={tenantAction.bind(null, tenant.id, "resume-marketing", {})}
                done="Email marketing resumed"
              />
            ) : (
              <ConfirmButton
                label="Suspend marketing"
                danger
                confirm="Suspend email marketing for this business? No campaigns can be sent until resumed."
                action={tenantAction.bind(null, tenant.id, "suspend-marketing", {})}
                done="Email marketing suspended"
                undo={{ label: "Resume marketing", action: tenantAction.bind(null, tenant.id, "resume-marketing", {}) }}
              />
            )}
          </div>

          {searchParams.error && (
            <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
              {searchParams.error}
            </p>
          )}
        </Card>

        {/* AI credits */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>AI credits</h2>
            <span className={`chip ${data.ai.suspended ? "suspended" : "active"}`}>
              {data.ai.suspended ? "Suspended" : "Active"}
            </span>
          </div>

          <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
            <Metric
              label="Free allowance (this month)"
              value={`${fmtCents(Math.round(data.ai.monthlyUsedCents))} / ${fmtCents(data.ai.freeTrancheCents)}`}
            />
            <Metric
              label="Prepaid balance"
              value={fmtCents(data.ai.balanceCents)}
              tone={data.ai.balanceCents < 0 ? "danger" : undefined}
            />
            <Metric
              label="Auto top-up"
              value={
                data.ai.autoTopup.enabled
                  ? `${fmtCents(data.ai.autoTopup.amountCents)} below ${fmtCents(data.ai.autoTopup.thresholdCents)}`
                  : "Off"
              }
              tone={data.ai.autoTopup.enabled ? undefined : "muted"}
            />
          </div>

          <UsageBar used={Math.round(data.ai.monthlyUsedCents)} total={data.ai.freeTrancheCents} />

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
            The monthly free allowance is absorbed by the platform; usage beyond it draws down prepaid credits (raw model cost + margin).
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
            <CreditGrantControl tenantId={tenant.id} actionName="grant-ai-credits" noun="AI credits" />
            <CapSettingControl
              tenantId={tenant.id}
              actionName="ai-cap"
              label="Monthly free allowance (EUR)"
              buttonLabel="Set allowance"
              currentValue={Math.round(data.ai.freeTrancheCents / 100)}
              min={1}
              max={1000}
              unit="eur"
            />
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
            {data.ai.suspended ? (
              <ConfirmButton
                label="Resume AI"
                confirm="Resume AI for this business? Its agents and content tools can run again."
                action={tenantAction.bind(null, tenant.id, "resume-ai", {})}
                done="AI resumed"
              />
            ) : (
              <ConfirmButton
                label="Suspend AI"
                danger
                confirm="Suspend AI for this business? No agent or Content Studio calls run until resumed."
                action={tenantAction.bind(null, tenant.id, "suspend-ai", {})}
                done="AI suspended"
                undo={{ label: "Resume AI", action: tenantAction.bind(null, tenant.id, "resume-ai", {}) }}
              />
            )}
          </div>

          {searchParams.aiError && (
            <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
              {searchParams.aiError}
            </p>
          )}

          {data.ai.ledger.length > 0 && (
            <div className="tbl-scroll" style={{ paddingTop: 8, borderTop: "1px solid var(--grid)" }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Movement</th>
                    <th>Amount</th>
                    <th>Balance</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ai.ledger.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.reason}
                        {r.note ? <span style={{ color: "var(--muted-2)" }}> · {r.note}</span> : null}
                      </td>
                      <td style={{ color: r.deltaCents >= 0 ? "var(--green)" : "var(--red)", whiteSpace: "nowrap" }}>
                        {r.deltaCents >= 0 ? "+" : "−"}
                        {fmtCents(Math.abs(r.deltaCents))}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{fmtCents(r.balanceAfterCents)}</td>
                      <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDate(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Voice Agent add-on */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="card-title" style={{ margin: 0 }}>Voice Agent</h2>
              {voiceAddon?.status === "active" && (
                <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  {fmtCents(voiceAddon.priceCents)}/mo
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span
                className={`chip ${
                  voiceAddon?.status === "active"
                    ? "active"
                    : voiceAddon?.status === "trial"
                      ? "past_due"
                      : "exempt"
                }`}
              >
                {voiceAddon?.status ?? "Not enabled"}
              </span>
              {data.voice.suspended && <span className="chip suspended">Calling suspended</span>}
            </div>
          </div>

          <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
            <Metric
              label="This month"
              value={`${data.voice.month.billedMinutes} min · ${data.voice.month.calls} call${data.voice.month.calls === 1 ? "" : "s"} · ${fmtCents(data.voice.month.costCents)}`}
            />
            <Metric
              label={voiceAddon?.status === "trial" ? "Trial minutes left" : "Included minutes left"}
              value={`${voiceAddon?.status === "trial" ? data.voice.trialMinutesRemaining : data.voice.includedMinutesRemaining} min`}
            />
            <Metric
              label="Prepaid balance"
              value={fmtCents(data.voice.balanceCents)}
              tone={data.voice.balanceCents < 0 ? "danger" : undefined}
            />
            <Metric label="Monthly cap" value={fmtCents(data.voice.capCents)} />
          </div>

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
            Trial minutes are free and never reset. On the paid add-on, monthly included minutes come first, then prepaid
            credits at {fmtCents(data.voice.pricePerMinuteCents)}/min. Calls under 20 seconds are not billed.
          </p>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {voiceAddon?.status !== "trial" && (
              <ConfirmButton
                label="Start trial"
                confirm="Give this business the free voice trial? They can place calls until the trial minutes run out, and nothing is invoiced."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "trial" })}
                done="Voice trial started"
              />
            )}
            {voiceAddon?.status !== "active" && (
              <ConfirmButton
                label="Activate add-on"
                className="btn btn--primary btn--sm"
                confirm="Activate the Voice Agent add-on? It will be included on every invoice from the next renewal."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "active" })}
                done="Voice Agent add-on activated"
              />
            )}
            {voiceAddon && voiceAddon.status !== "cancelled" && (
              <ConfirmButton
                label="Cancel add-on"
                danger
                confirm="Cancel the Voice Agent add-on? Calling stops immediately and it drops off the next invoice."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "cancelled" })}
                done="Voice Agent add-on cancelled"
              />
            )}
            {data.voice.suspended ? (
              <ConfirmButton
                label="Resume voice"
                confirm="Resume voice for this business? Its agent can place calls again."
                action={tenantAction.bind(null, tenant.id, "resume-voice", {})}
                done="Voice resumed"
              />
            ) : (
              <ConfirmButton
                label="Suspend voice"
                danger
                confirm="Suspend voice for this business? No calls are placed until resumed."
                action={tenantAction.bind(null, tenant.id, "suspend-voice", {})}
                done="Voice suspended"
                undo={{ label: "Resume voice", action: tenantAction.bind(null, tenant.id, "resume-voice", {}) }}
              />
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
            <CreditGrantControl tenantId={tenant.id} actionName="grant-voice-credits" noun="voice credits" />
            <CapSettingControl
              tenantId={tenant.id}
              actionName="voice-cap"
              label="Monthly spend cap (EUR)"
              buttonLabel="Set cap"
              currentValue={Math.round(data.voice.capCents / 100)}
              min={0}
              max={5000}
              unit="eur"
            />
          </div>

          {searchParams.voiceError && (
            <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
              {searchParams.voiceError}
            </p>
          )}

          {data.voice.ledger.length > 0 && (
            <div className="tbl-scroll" style={{ paddingTop: 8, borderTop: "1px solid var(--grid)" }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Movement</th>
                    <th>Amount</th>
                    <th>Balance</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {data.voice.ledger.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.reason}
                        {r.note ? <span style={{ color: "var(--muted-2)" }}> · {r.note}</span> : null}
                      </td>
                      <td style={{ color: r.deltaCents >= 0 ? "var(--green)" : "var(--red)", whiteSpace: "nowrap" }}>
                        {r.deltaCents >= 0 ? "+" : "−"}
                        {fmtCents(Math.abs(r.deltaCents))}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{fmtCents(r.balanceAfterCents)}</td>
                      <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDate(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Invoices */}
      <div className="money-wide">
        <Card style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Invoices</h2>
            <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
              {invoices.length} {invoices.length === 1 ? "invoice" : "invoices"}
            </span>
          </div>

          {invoices.length === 0 ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No invoices have been issued yet.</p>
          ) : (
            <div className="tbl-scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th style={{ width: 1 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const actionable = inv.status === "pending" || inv.status === "failed";
                    const refundable = isOwner && inv.status === "paid";
                    const periodLabel = `${inv.periodStart} → ${inv.periodEnd}`;
                    return (
                      <tr key={inv.id}>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <div>{periodLabel}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                            Invoice #{inv.id}
                            {inv.paidAt ? ` · paid ${fmtDate(inv.paidAt)}` : ""}
                          </div>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <div style={{ fontWeight: 500 }}>{fmtCents(inv.grossCents)}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                            {fmtCents(inv.netCents)} net + {fmtCents(inv.vatCents)} VAT
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <InvoiceChip status={inv.status} />
                            {inv.attemptCount > 0 && (
                              <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                                {inv.attemptCount} {inv.attemptCount === 1 ? "attempt" : "attempts"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          {actionable ? (
                            <span style={{ display: "inline-flex", gap: 8, flexWrap: "nowrap" }}>
                              <ConfirmButton
                                label="Mark paid"
                                confirm={`Mark invoice #${inv.id} (${fmtCents(inv.grossCents)}) as paid?`}
                                action={tenantAction.bind(null, tenant.id, "mark-paid", { invoiceId: inv.id })}
                                done="Invoice marked paid"
                              />
                              {isOwner && (
                                <ReasonActionButton
                                  tenantId={tenant.id}
                                  action="waive"
                                  body={{ invoiceId: inv.id }}
                                  label="Waive"
                                  danger
                                  confirmTitle={`Waive invoice #${inv.id}?`}
                                  confirmBody={`Forgive ${fmtCents(inv.grossCents)} for ${periodLabel} and move billing forward?`}
                                  promptPlaceholder="e.g. Goodwill waiver"
                                  done="Invoice waived"
                                />
                              )}
                            </span>
                          ) : refundable ? (
                            <RefundInvoiceButton
                              tenantId={tenant.id}
                              invoiceId={inv.id}
                              grossCents={inv.grossCents}
                              periodLabel={periodLabel}
                            />
                          ) : (
                            <span style={{ color: "var(--text-tertiary)" }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Danger zone */}
      <div className="money-wide">
        <Card
          style={{
            padding: 24,
            borderColor: "color-mix(in srgb, var(--danger) 45%, transparent)",
            background: "linear-gradient(180deg, rgba(248, 81, 73, 0.06), rgba(248, 81, 73, 0) 140px), var(--surface-1)",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0, color: "var(--red)" }}>Danger zone</h2>
            {archivedAt && (
              <span className="chip past_due">
                {daysLeft === 0
                  ? "Purge due on next daily run"
                  : `Archived · ${daysLeft} day${daysLeft === 1 ? "" : "s"} until purge`}
              </span>
            )}
          </div>

          {archivedAt ? (
            <>
              <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5, lineHeight: 1.55 }}>
                This business is <strong style={{ color: "var(--amber)" }}>archived</strong>. All logins are closed and
                nothing is billed, while its database stays intact for recovery. Restoring re-enables access immediately;
                purging writes a final backup and permanently deletes the business and database.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <ConfirmButton
                  label="Restore business"
                  className="btn btn--primary btn--sm"
                  confirm={`Restore ${tenant.name}? Their team will be able to sign in again immediately.`}
                  action={tenantAction.bind(null, tenant.id, "restore", {})}
                  done="Business restored"
                />
                {isOwner && (
                  <ReasonActionButton
                    tenantId={tenant.id}
                    action="purge-now"
                    label="Purge now (permanent)"
                    danger
                    slug={tenant.slug}
                    redirectTo="/gyms"
                    confirmTitle={`Permanently purge ${tenant.name}?`}
                    confirmBody="Writes a final backup and permanently deletes the business record and database. This cannot be undone."
                    promptPlaceholder="e.g. Confirmed closure request from owner"
                    done="Business permanently purged"
                  />
                )}
              </div>
            </>
          ) : (
            <>
              <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5, lineHeight: 1.55 }}>
                Offboarding <strong style={{ color: "var(--text-primary)" }}>archives</strong> the business: logins close,
                public pages stop serving, and billing stops, while all data stays recoverable for 30 days. After 30 days
                a backup is written and the account and database are permanently deleted.
              </p>
              {isOwner ? (
                <div>
                  <ReasonActionButton
                    tenantId={tenant.id}
                    action="offboard"
                    label="Offboard business"
                    danger
                    slug={tenant.slug}
                    confirmTitle={`Offboard ${tenant.name}?`}
                    confirmBody="Archives the business immediately. All logins close and billing stops; data stays restorable for 30 days."
                    promptPlaceholder="e.g. Business requested cancellation"
                    done="Business archived"
                  />
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  Offboarding or purging a business requires owner access.
                </p>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

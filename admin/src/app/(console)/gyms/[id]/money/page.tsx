import { notFound } from "next/navigation";

import { api, ApiError } from "@/lib/api";
import { fmtCents, fmtDate, fmtDay } from "@/lib/format";
import { ConfirmButton } from "@/components/ConfirmButton";
import { PLAN_OPTIONS } from "@/lib/plans";
import { GrantCreditsForm } from "@/components/GrantCreditsForm";
import { Card } from "@/components/ui/Card";
import { MoneyAdjustments } from "@/components/money/MoneyAdjustments";
import { requireAdminSession } from "@/lib/session";
import type { InvoiceRow, TenantDetail, TenantMoney } from "@/lib/types";
import {
  tenantAction,
  grantCreditsAction,
  grantAiCreditsAction,
  setAiCapAction,
  grantVoiceCreditsAction,
  setVoiceCapAction,
} from "../actions";

/** Invoice statuses are a different vocabulary from billing statuses, so they
 *  don't reuse the `.chip.<status>` CSS — colour them inline instead. */
const INVOICE_CHIP: Record<InvoiceRow["status"], { bg: string; fg: string }> = {
  paid: { bg: "rgba(63,185,80,.15)", fg: "var(--green)" },
  pending: { bg: "rgba(47,107,255,.15)", fg: "#9cc4ff" },
  failed: { bg: "rgba(240,128,154,.15)", fg: "var(--red)" },
  waived: { bg: "var(--surface-2)", fg: "var(--muted)" },
  refunded: { bg: "rgba(242,193,78,.15)", fg: "var(--amber)" },
};

function InvoiceChip({ status }: { status: InvoiceRow["status"] }) {
  const c = INVOICE_CHIP[status];
  return (
    <span className="chip" style={{ backgroundColor: c.bg, color: c.fg }}>
      {status}
    </span>
  );
}

export default async function GymMoneyPage(
  props: {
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
  }
) {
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

  const { tenant, invoices } = data;
  const me = await requireAdminSession();
  // Price override + credits live on their own endpoint (slice 7); a
  // failure there must not take the whole billing page down.
  let money: TenantMoney | null = null;
  try {
    money = await api<TenantMoney>(`/tenants/${id}/money`);
  } catch {
    money = null;
  }
  // The archive window drives the whole danger zone below.
  const archivedAt = data.lifecycle?.archivedAt ?? null;
  const daysLeft = data.lifecycle?.daysLeft ?? null;
  // `undefined` = never enabled; a 'cancelled' row is a different thing (it
  // was on once, and its negotiated price is still frozen on the row).
  const voiceAddon = data.addons.find((a) => a.key === "voice");
  const billing = tenant.billing;
  const status = billing?.status ?? null;
  const canAct = billing !== null && !billing.billingExempt;
  const hasOutstanding = invoices.some((i) => i.status === "pending" || i.status === "failed");

  return (
    <div className="money">
      <div className="money-col">
        {/* Billing panel */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Billing</h2>
          <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Card on file
              </div>
              <div style={{ fontSize: 14 }}>
                {billing?.cardLast4 ? `•••• ${billing.cardLast4}` : "No card"}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Next renewal
              </div>
              <div style={{ fontSize: 14 }}>{fmtDay(billing?.nextRenewalAt ?? null)}</div>
            </div>
          </div>

          {billing === null ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13 }}>No billing configured for this business.</p>
          ) : billing.billingExempt ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span className="chip exempt">Exempt</span>
                <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                  Billing exempt (agency) — usable, never billed.
                </span>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <ConfirmButton
                  label="Remove exemption"
                  confirm="Remove billing exemption for this business? It moves to Awaiting payment and re-enters the payment gate."
                  action={tenantAction.bind(null, tenant.id, "unexempt", {})}
                />
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
                {hasOutstanding && (
                  <ConfirmButton
                    label="Charge now"
                    className="btn btn--primary btn--sm"
                    confirm="Attempt to charge the card on file for the outstanding invoice now?"
                    action={tenantAction.bind(null, tenant.id, "charge-now", {})}
                  />
                )}
                {status === "suspended" ? (
                  <ConfirmButton
                    label="Reactivate"
                    confirm="Reactivate this business?"
                    action={tenantAction.bind(null, tenant.id, "reactivate", {})}
                  />
                ) : status !== "cancelled" ? (
                  <ConfirmButton
                    label="Suspend"
                    danger
                    confirm="Suspend this business? Members lose access until it is reactivated."
                    action={tenantAction.bind(null, tenant.id, "suspend", {})}
                    done="Business suspended"
                    undo={{ label: "Reactivate", action: tenantAction.bind(null, tenant.id, "reactivate", {}) }}
                  />
                ) : null}
                {billing.nextRenewalAt && (
                  <ConfirmButton
                    label="Comp 1 month"
                    confirm="Comp one month? This pushes the next renewal date out by a month."
                    action={tenantAction.bind(null, tenant.id, "comp", { months: 1 })}
                  />
                )}
                <ConfirmButton
                  label="Exempt (comp)"
                  confirm="Mark this business billing-exempt? It becomes usable and is never billed until exemption is removed."
                  action={tenantAction.bind(null, tenant.id, "exempt", {})}
                />
              </div>
              <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
                Marks this business comp — usable, never billed.
              </p>
            </div>
          )}
        </Card>

        {/* Venue type */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Venue type</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Current
              </div>
              <div style={{ fontSize: 14, textTransform: "capitalize" }}>
                {tenant.venueType === "gaa_club" ? "GAA Club" : tenant.venueType ?? <span style={{ color: "var(--text-tertiary)", textTransform: "none" }}>Not set</span>}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <ConfirmButton
                label="Gym"
                className={tenant.venueType === "gym" ? "btn btn--primary btn--sm" : "btn btn--secondary btn--sm"}
                action={tenantAction.bind(null, tenant.id, "venue-type", { venueType: "gym" })}
              />
              <ConfirmButton
                label="Clinic"
                className={tenant.venueType === "clinic" ? "btn btn--primary btn--sm" : "btn btn--secondary btn--sm"}
                action={tenantAction.bind(null, tenant.id, "venue-type", { venueType: "clinic" })}
              />
              <ConfirmButton
                label="GAA Club"
                className={tenant.venueType === "gaa_club" ? "btn btn--primary btn--sm" : "btn btn--secondary btn--sm"}
                action={tenantAction.bind(null, tenant.id, "venue-type", { venueType: "gaa_club" })}
              />
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
            Drives this business&apos;s own app vocabulary, default modules, and scheduling mode (Clients/Appointments, Members/Classes, or Players/Squads/Fixtures).
          </p>
        </Card>

        {/* Quick-apply plan preset (sets monthly price, included monthly AI credits & module preset) */}
        {me.role === "owner" && (
          <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Apply plan preset</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {PLAN_OPTIONS.map((p) => (
                <ConfirmButton
                  key={p.key}
                  label={`${p.name.replace(/^Adonis /, "")} · €${p.monthlyEur}/mo (€${p.aiCreditsEur} AI)`}
                  className="btn btn--secondary btn--sm"
                  action={tenantAction.bind(null, tenant.id, "apply-plan", { planKey: p.key })}
                />
              ))}
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
              Applies the plan&apos;s monthly subscription price (ex-VAT), monthly included AI credit allowance, and module switches in one click.
            </p>
          </Card>
        )}
        {money && <MoneyAdjustments tenantId={id} data={money} isOwner={me.role === "owner"} />}
      </div>
      <div className="money-col">
        {/* Email marketing */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Email marketing</h2>
          <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Included this month
              </div>
              <div style={{ fontSize: 14 }}>
                {data.email.sentThisMonth.toLocaleString("en-IE")} / {data.email.includedPerMonth.toLocaleString("en-IE")} used
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Credit balance
              </div>
              <div style={{ fontSize: 14 }}>{fmtCents(data.emailBalanceCents)}</div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Auto top-up
              </div>
              <div style={{ fontSize: 14 }}>
                {data.autoTopup.enabled
                  ? `On — tops up ${fmtCents(data.autoTopup.amountCents)} below ${fmtCents(data.autoTopup.thresholdCents)}`
                  : "Off"}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Status
              </div>
              <span className={`chip ${data.marketingSuspended ? "suspended" : "active"}`}>
                {data.marketingSuspended ? "suspended" : "active"}
              </span>
            </div>
          </div>

          <GrantCreditsForm action={grantCreditsAction.bind(null, tenant.id)} />

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {data.marketingSuspended ? (
              <ConfirmButton
                label="Resume marketing"
                confirm="Resume email marketing for this business? Campaigns can be sent again."
                action={tenantAction.bind(null, tenant.id, "resume-marketing", {})}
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
          {searchParams.granted && !searchParams.error && (
            <p style={{ margin: 0, color: "var(--green)", fontSize: 13 }}>Credits granted.</p>
          )}
        </Card>

        {/* AI credits */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>AI credits</h2>
          <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Free allowance (this month)
              </div>
              <div style={{ fontSize: 14 }}>
                {fmtCents(Math.round(data.ai.monthlyUsedCents))} / {fmtCents(data.ai.freeTrancheCents)} used
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Credit balance
              </div>
              <div style={{ fontSize: 14, color: data.ai.balanceCents < 0 ? "var(--red)" : undefined }}>
                {fmtCents(data.ai.balanceCents)}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Auto top-up
              </div>
              <div style={{ fontSize: 14 }}>
                {data.ai.autoTopup.enabled
                  ? `On — tops up ${fmtCents(data.ai.autoTopup.amountCents)} below ${fmtCents(data.ai.autoTopup.thresholdCents)}`
                  : "Off"}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Status
              </div>
              <span className={`chip ${data.ai.suspended ? "suspended" : "active"}`}>
                {data.ai.suspended ? "suspended" : "active"}
              </span>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
            The free allowance is absorbed by the platform; usage beyond it draws down prepaid credits (raw model cost + margin).
          </p>

          <GrantCreditsForm action={grantAiCreditsAction.bind(null, tenant.id)} noun="AI credits" />

          <form
            action={setAiCapAction.bind(null, tenant.id)}
            style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Monthly free allowance (EUR)</span>
              <input
                className="input"
                type="number"
                step="1"
                min="1"
                max="1000"
                name="euros"
                defaultValue={(data.ai.freeTrancheCents / 100).toFixed(0)}
                required
                style={{ width: 140 }}
              />
            </label>
            <button className="btn btn--sm" type="submit">
              Set allowance
            </button>
          </form>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {data.ai.suspended ? (
              <ConfirmButton
                label="Resume AI"
                confirm="Resume AI for this business? Its agents and content tools can run again."
                action={tenantAction.bind(null, tenant.id, "resume-ai", {})}
              />
            ) : (
              <ConfirmButton
                label="Suspend AI"
                danger
                confirm="Suspend AI for this business? No agent or content-studio calls run until resumed."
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
          {searchParams.aiGranted && !searchParams.aiError && (
            <p style={{ margin: 0, color: "var(--green)", fontSize: 13 }}>AI credits granted.</p>
          )}
          {searchParams.aiSaved && !searchParams.aiError && (
            <p style={{ margin: 0, color: "var(--green)", fontSize: 13 }}>AI allowance saved.</p>
          )}

          {data.ai.ledger.length > 0 && (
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
                    <td style={{ color: r.deltaCents >= 0 ? "var(--green)" : "var(--red)" }}>
                      {r.deltaCents >= 0 ? "+" : "−"}
                      {fmtCents(Math.abs(r.deltaCents))}
                    </td>
                    <td>{fmtCents(r.balanceAfterCents)}</td>
                    <td>{fmtDate(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        {/* Voice Agent add-on */}
        <Card style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>
              Voice Agent
            </h2>
            <span className={`chip ${voiceAddon?.status === "active" ? "active" : voiceAddon?.status === "trial" ? "past_due" : "suspended"}`}>
              {voiceAddon?.status ?? "not enabled"}
            </span>
            {voiceAddon?.status === "active" && (
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                {fmtCents(voiceAddon.priceCents)}/mo on the invoice
              </span>
            )}
          </div>

          <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                This month
              </div>
              <div style={{ fontSize: 14 }}>
                {data.voice.month.billedMinutes} min billed · {data.voice.month.calls} call
                {data.voice.month.calls === 1 ? "" : "s"} · {fmtCents(data.voice.month.costCents)}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                {voiceAddon?.status === "trial" ? "Trial minutes left" : "Included minutes left"}
              </div>
              <div style={{ fontSize: 14 }}>
                {voiceAddon?.status === "trial"
                  ? data.voice.trialMinutesRemaining
                  : data.voice.includedMinutesRemaining}{" "}
                min
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Credit balance
              </div>
              <div style={{ fontSize: 14, color: data.voice.balanceCents < 0 ? "var(--red)" : undefined }}>
                {fmtCents(data.voice.balanceCents)}
              </div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Monthly cap
              </div>
              <div style={{ fontSize: 14 }}>{fmtCents(data.voice.capCents)}</div>
            </div>
            <div>
              <div className="mono-label" style={{ marginBottom: 6 }}>
                Status
              </div>
              <span className={`chip ${data.voice.suspended ? "suspended" : "active"}`}>
                {data.voice.suspended ? "suspended" : "active"}
              </span>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
            Trial minutes are free and never reset. On the paid add-on, the monthly included minutes come first, then prepaid
            credits at {fmtCents(data.voice.pricePerMinuteCents)}/minute. Calls under 20 seconds are never billed, and the cap
            stops calling for the rest of the month.
          </p>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {voiceAddon?.status !== "trial" && (
              <ConfirmButton
                label="Start trial"
                confirm="Give this business the free voice trial? They can call until the trial minutes run out, and nothing is invoiced."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "trial" })}
              />
            )}
            {voiceAddon?.status !== "active" && (
              <ConfirmButton
                label="Activate add-on"
                confirm="Activate the Voice Agent add-on? It is added to every invoice from the next renewal."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "active" })}
              />
            )}
            {voiceAddon && voiceAddon.status !== "cancelled" && (
              <ConfirmButton
                label="Cancel add-on"
                danger
                confirm="Cancel the Voice Agent add-on? Calling stops immediately and it drops off the next invoice."
                action={tenantAction.bind(null, tenant.id, "addon", { key: "voice", status: "cancelled" })}
              />
            )}
            {data.voice.suspended ? (
              <ConfirmButton
                label="Resume voice"
                confirm="Resume voice for this business? Its agent can place calls again."
                action={tenantAction.bind(null, tenant.id, "resume-voice", {})}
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

          <GrantCreditsForm action={grantVoiceCreditsAction.bind(null, tenant.id)} noun="voice credits" />

          <form
            action={setVoiceCapAction.bind(null, tenant.id)}
            style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Monthly voice cap (EUR)</span>
              <input
                className="input"
                type="number"
                step="1"
                min="0"
                max="5000"
                name="euros"
                defaultValue={(data.voice.capCents / 100).toFixed(0)}
                required
                style={{ width: 140 }}
              />
            </label>
            <button className="btn btn--sm" type="submit">
              Set cap
            </button>
          </form>

          {searchParams.voiceError && (
            <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
              {searchParams.voiceError}
            </p>
          )}
          {searchParams.voiceGranted && !searchParams.voiceError && (
            <p style={{ margin: 0, color: "var(--green)", fontSize: 13 }}>Voice credits granted.</p>
          )}
          {searchParams.voiceSaved && !searchParams.voiceError && (
            <p style={{ margin: 0, color: "var(--green)", fontSize: 13 }}>Voice cap saved.</p>
          )}

          {data.voice.ledger.length > 0 && (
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
                    <td style={{ color: r.deltaCents >= 0 ? "var(--green)" : "var(--red)" }}>
                      {r.deltaCents >= 0 ? "+" : "−"}
                      {fmtCents(Math.abs(r.deltaCents))}
                    </td>
                    <td>{fmtCents(r.balanceAfterCents)}</td>
                    <td>{fmtDate(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <div className="money-wide">
        {/* Invoices */}
        <Card style={{ padding: 24 }}>
          <h2 className="card-title" style={{ margin: "0 0 16px" }}>Invoices</h2>
          {invoices.length === 0 ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No invoices yet.</p>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const actionable = inv.status === "pending" || inv.status === "failed";
                  return (
                    <tr key={inv.id}>
                      <td>
                        {inv.periodStart} → {inv.periodEnd}
                      </td>
                      <td>
                        <div>{fmtCents(inv.grossCents)}</div>
                        <div style={{ fontSize: 11, color: "var(--muted-2)" }}>
                          incl. {fmtCents(inv.vatCents)} VAT
                        </div>
                      </td>
                      <td>
                        <InvoiceChip status={inv.status} />
                        {inv.attemptCount > 0 && (
                          <span style={{ fontSize: 11, color: "var(--muted-2)", marginLeft: 6 }}>
                            attempt {inv.attemptCount}
                          </span>
                        )}
                      </td>
                      <td>
                        {actionable ? (
                          <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
                            <ConfirmButton
                              label="Mark paid"
                              confirm="Mark this invoice as paid?"
                              action={tenantAction.bind(null, tenant.id, "mark-paid", { invoiceId: inv.id })}
                            />
                            <ConfirmButton
                              label="Waive"
                              danger
                              confirm="Waive this invoice? The period is forgiven and billing moves forward."
                              action={tenantAction.bind(null, tenant.id, "waive", { invoiceId: inv.id })}
                            />
                          </span>
                        ) : (
                          <span style={{ color: "var(--muted-2)" }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <div className="money-wide">
        {/* Danger zone. Archiving is reversible for 30 days; purging is not. */}
        <Card style={{ padding: 24, borderColor: "var(--red)" }}>
          <h2 className="card-title" style={{ margin: "0 0 6px", color: "var(--red)" }}>Danger zone</h2>
          {archivedAt ? (
            <>
              <p style={{ margin: "0 0 14px", color: "var(--text-secondary)", fontSize: 13 }}>
                This business is <strong style={{ color: "var(--amber)" }}>archived</strong>. Their logins are closed and
                nothing is charged, but all their data is still here.{" "}
                {daysLeft === 0
                  ? "The automatic purge is due on the next daily run."
                  : `It is permanently deleted in ${daysLeft} day${daysLeft === 1 ? "" : "s"}.`}{" "}
                Restoring puts everything back as it was.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <ConfirmButton
                  label="Restore business"
                  confirm={`Restore ${tenant.name}? Their people will be able to sign in again.`}
                  action={tenantAction.bind(null, tenant.id, "restore", {})}
                />
                <ConfirmButton
                  label="Purge now (permanent)"
                  danger
                  slug={tenant.slug}
                  redirectTo="/gyms"
                  action={tenantAction.bind(null, tenant.id, "purge-now", {})}
                />
              </div>
            </>
          ) : (
            <p style={{ margin: "0 0 14px", color: "var(--text-secondary)", fontSize: 13 }}>
              Offboarding <strong>archives</strong> the business: logins close, the site stops serving and nothing is
              charged, but every byte stays for 30 days and can be restored with one click. After 30 days a backup is
              written and the account and its database are permanently deleted.
            </p>
          )}
          {!archivedAt && (
            <ConfirmButton
              label="Offboard business"
              danger
              slug={tenant.slug}
              action={tenantAction.bind(null, tenant.id, "offboard", { reason: "offboarded from the console" })}
            />
          )}
        </Card>
      </div>
    </div>
  );
}

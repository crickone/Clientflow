import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { getCurrentMembership } from "@/lib/auth";
import { CATALOG_BY_KEY } from "@/lib/dashboard/catalog";
import {
  NO_RANGE_VIEWS,
  VIEW_WIDGET,
  filterActivePackages,
  isPackageStalled,
  isPackageUnused,
  isPackageUsed,
  packageUsedPct,
  packageValueLeft,
  parseMoneyView,
  parsePackageUseFilter,
  revenueLines,
  spendByClient,
  sumAmounts,
  type MoneyView,
  type PackageUseFilter,
  type PaymentLine,
} from "@/lib/dashboard/metrics/breakdown";
import {
  activePackages,
  methodLabel,
  openVouchers,
  packagesWithCredit,
  paymentLines,
  serviceLines,
  serviceTotals,
} from "@/lib/dashboard/metrics/breakdownQueries";
import { isMoneyReceived, revenueMethodTotals } from "@/lib/dashboard/metrics/finance";
import { RANGE_LABELS, STORED_RANGE_KEYS, parseRangeKey, resolveRange, type ResolvedRange } from "@/lib/dashboard/range";
import type { WidgetMeta } from "@/lib/dashboard/types";
import { canSee } from "@/lib/dashboard/visibility";
import { getVisibilityOverrides } from "@/lib/dashboard/visibilityStore";
import { getTenantLocale } from "@/lib/locale/regionStore";
import type { TenantLocale } from "@/lib/locale/region";

export const dynamic = "force-dynamic";

const TITLES: Record<MoneyView, string> = {
  payments: "Payments received",
  cash: "Money received",
  clients: "Spend per client",
  deferred: "Deferred revenue",
  services: "Completed sessions",
  packages: "Package use",
};

const SUBS: Record<MoneyView, string> = {
  payments: "Cash, card, bank transfer and gift vouchers sold. Voucher and package redemptions are left out because that money was counted when originally sold.",
  cash: "Money received by cash, card, bank transfer and gift vouchers sold. Any voucher or package redemptions are shown separately below and never added to the total.",
  clients: "Money received per client: cash, card, bank transfer and desk vouchers.",
  deferred: "Money already paid for sessions not given yet: unused package sessions plus what is left on gift vouchers.",
  services: "Completed appointments and their value.",
  packages: "Every active package and how much of it has been used.",
};

function formatLocalTime(ms: number, tl: TenantLocale): string {
  return new Intl.DateTimeFormat(tl.locale, {
    timeZone: tl.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function Summary({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="money-summary">
      {items.map((i) => (
        <div key={i.label} className="money-summary-item">
          <span className="money-summary-label">{i.label}</span>
          <span className="money-summary-value">{i.value}</span>
        </div>
      ))}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="money-section">
      <div className="money-section-head">
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {children}
    </section>
  );
}

function ClientLink({ id, name }: { id: number | null; name: string }) {
  return id === null ? <>{name}</> : <Link href={`/clients/${id}`}>{name}</Link>;
}

function PaymentsTable({ lines, empty, tl }: { lines: PaymentLine[]; empty: string; tl: TenantLocale }) {
  return (
    <div className="dt-wrap">
      <table className="dt">
        <thead>
          <tr>
            <th>Date</th>
            <th>Client</th>
            <th>For</th>
            <th>Method</th>
            <th className="dt-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={5} className="dt-empty">{empty}</td>
            </tr>
          ) : (
            lines.map((l) => (
              <tr key={`${l.method}:${l.id}`}>
                <td className="dt-nowrap">
                  <div className="dt-cell">
                    <span className="dt-title">{tl.formatShortDay(l.atMs)}</span>
                    <span className="dt-meta">{formatLocalTime(l.atMs, tl)}</span>
                  </div>
                </td>
                <td><ClientLink id={l.clientId} name={l.clientName} /></td>
                <td className="dt-muted">{l.forWhat}</td>
                <td className="dt-nowrap">{methodLabel(l.method)}</td>
                <td className="dt-num dt-nowrap">{tl.formatMajor(l.amount)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function RangeLinks({ view, range, tab }: { view: MoneyView; range: ResolvedRange; tab: string }) {
  const tabQ = tab ? `&tab=${tab}` : "";
  return (
    <div className="money-ranges" role="group" aria-label="Period">
      {STORED_RANGE_KEYS.map((k) => (
        <Link
          key={k}
          href={`/dashboard/money/${view}?range=${k}${tabQ}`}
          className={`btn btn--sm ${range.key === k ? "btn--secondary" : "btn--ghost"}`}
          aria-current={range.key === k ? "true" : undefined}
        >
          {RANGE_LABELS[k]}
        </Link>
      ))}
    </div>
  );
}

function PackageFilterPills({
  active,
  counts,
  range,
  tab,
}: {
  active: PackageUseFilter;
  counts: Record<PackageUseFilter, number>;
  range: ResolvedRange;
  tab: string;
}) {
  const baseQ = range.key === "custom" ? `range=custom&from=${range.fromIso}&to=${range.toIso}` : `range=${range.key}`;
  const tabQ = tab ? `&tab=${tab}` : "";
  const pills: Array<{ key: PackageUseFilter; label: string }> = [
    { key: "all", label: "All" },
    { key: "used", label: "In use" },
    { key: "unused", label: "Unused" },
    { key: "stalled", label: "Stalled" },
  ];
  return (
    <div className="money-ranges" role="group" aria-label="Filter packages">
      {pills.map((p) => {
        const href =
          p.key === "all"
            ? `/dashboard/money/packages?${baseQ}${tabQ}`
            : `/dashboard/money/packages?${baseQ}&filter=${p.key}${tabQ}`;
        const isCurrent = active === p.key;
        return (
          <Link
            key={p.key}
            href={href}
            className={`btn btn--sm ${isCurrent ? "btn--secondary" : "btn--ghost"}`}
            aria-current={isCurrent ? "true" : undefined}
          >
            {p.label}
            <span className="tabular" style={{ opacity: isCurrent ? 0.85 : 0.6, fontSize: 13 }}>
              {counts[p.key]}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

export default async function MoneyBreakdownPage(props: {
  params: Promise<{ view: string }>;
  searchParams: Promise<{ range?: string; from?: string; to?: string; tab?: string; filter?: string }>;
}) {
  const [{ view: rawView }, sp] = await Promise.all([props.params, props.searchParams]);
  const view = parseMoneyView(rawView);
  if (!view) notFound();
  const membership = getCurrentMembership();
  if (!membership) redirect("/login");
  const meta = CATALOG_BY_KEY.get(VIEW_WIDGET[view]) as WidgetMeta | undefined;
  if (!meta || !canSee(meta, membership.role, getVisibilityOverrides())) redirect("/dashboard");

  const tl = getTenantLocale();
  const isoDay = (iso: string) => tl.formatShortDay(iso);
  const now = new Date();
  const today = tl.localDay(now.getTime());
  const range = resolveRange(parseRangeKey(sp.range) ?? "30d", now, { from: sp.from, to: sp.to });
  const tab = /^\d+$/.test(sp.tab ?? "") ? sp.tab! : "";
  const pkgFilter = parsePackageUseFilter(sp.filter);
  const ranged = !NO_RANGE_VIEWS.includes(view);
  let headerActionsExtra: React.ReactNode = null;

  let body: React.ReactNode;
  if (view === "payments" || view === "cash") {
    const all = paymentLines(range.fromIso, range.toIso);
    const revLines = revenueLines(all);
    const redemptionLines = all.filter((l) => !isMoneyReceived(l.method));
    const total = sumAmounts(revLines);
    const clients = new Set(revLines.flatMap((l) => (l.clientId === null ? [] : [l.clientId]))).size;
    const summary = [
      { label: "Total received", value: tl.formatMajor(total) },
      { label: "Payments", value: String(revLines.length) },
      { label: "Clients", value: String(clients) },
    ];
    if (view === "cash") {
      for (const m of revenueMethodTotals(revLines.map((l) => ({ clientId: l.clientId, amount: l.amount, method: l.method, atMs: l.atMs })))) {
        summary.push({ label: m.label, value: tl.formatMajor(m.value) });
      }
    }
    const left = redemptionLines.length;
    body = (
      <>
        <Summary items={summary} />
        <Section
          title="Payments received"
          note={
            left > 0
              ? `${left} voucher or package ${left === 1 ? "redemption is" : "redemptions are"} excluded from totals so prepaid money is never double-counted.`
              : undefined
          }
        >
          <PaymentsTable lines={revLines} empty="No payments in this period." tl={tl} />
        </Section>
        {view === "cash" && left > 0 && (
          <Section
            title={`Voucher & package redemptions (${left})`}
            note="Shown separately for reference only. Not added to Total received above."
          >
            <PaymentsTable lines={redemptionLines} empty="No redemptions in this period." tl={tl} />
          </Section>
        )}
        {view === "payments" && left > 0 && (
          <p className="money-foot">
            <Link href={`/dashboard/money/cash?range=${range.key}${range.key === "custom" ? `&from=${range.fromIso}&to=${range.toIso}` : ""}${tab ? `&tab=${tab}` : ""}`}>
              View redemptions separately ({left})
            </Link>
          </p>
        )}
      </>
    );
  } else if (view === "clients") {
    const rows = spendByClient(paymentLines(range.fromIso, range.toIso));
    const total = sumAmounts(rows.map((r) => ({ amount: r.total })));
    body = (
      <>
        <Summary
          items={[
            { label: "Total", value: tl.formatMajor(total) },
            { label: "Clients who paid", value: String(rows.length) },
            { label: "Average per client", value: rows.length ? tl.formatMajor(total / rows.length) : "None" },
          ]}
        />
        <Section title="Clients">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Client</th>
                  <th className="dt-num">Payments</th>
                  <th className="dt-num">Share</th>
                  <th className="dt-num">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="dt-empty">No payments in this period.</td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.clientId}>
                      <td><ClientLink id={r.clientId} name={r.clientName} /></td>
                      <td className="dt-num">{r.payments}</td>
                      <td className="dt-num dt-muted">{total > 0 ? `${Math.round((r.total / total) * 100)}%` : ""}</td>
                      <td className="dt-num dt-nowrap">{tl.formatMajor(r.total)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </>
    );
  } else if (view === "deferred") {
    const pkgs = packagesWithCredit(today);
    const vouchers = openVouchers(today);
    const pkgTotal = sumAmounts(pkgs.map((p) => ({ amount: packageValueLeft(p) })));
    const voucherTotal = sumAmounts(vouchers.map((v) => ({ amount: v.balance })));
    body = (
      <>
        <Summary
          items={[
            { label: "Total", value: tl.formatMajor(pkgTotal + voucherTotal) },
            { label: "Unused package sessions", value: tl.formatMajor(pkgTotal) },
            { label: "Gift voucher balances", value: tl.formatMajor(voucherTotal) },
          ]}
        />
        <Section title="Packages with sessions left" note="Value left is the price paid divided by the sessions in the package, times the sessions not used.">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Package</th>
                  <th className="dt-num">Sessions left</th>
                  <th>Bought</th>
                  <th>Expires</th>
                  <th className="dt-num">Value left</th>
                </tr>
              </thead>
              <tbody>
                {pkgs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="dt-empty">No packages with sessions left.</td>
                  </tr>
                ) : (
                  pkgs.map((p) => (
                    <tr key={p.id}>
                      <td><ClientLink id={p.clientId} name={p.clientName} /></td>
                      <td>
                        <div className="dt-cell">
                          <span className="dt-title">{p.packageName}</span>
                          <span className="dt-meta">{tl.formatMajor(p.pricePaid)} paid</span>
                        </div>
                      </td>
                      <td className="dt-num dt-nowrap">
                        {p.totalSessions - p.sessionsUsed} of {p.totalSessions}
                      </td>
                      <td className="dt-nowrap dt-muted">{isoDay(p.purchaseDate)}</td>
                      <td className="dt-nowrap">{isoDay(p.expiryDate)}</td>
                      <td className="dt-num dt-nowrap">{tl.formatMajor(packageValueLeft(p))}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
        <Section title="Gift vouchers with money left">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Bought by</th>
                  <th>For</th>
                  <th>Bought</th>
                  <th>Expires</th>
                  <th className="dt-num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {vouchers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="dt-empty">No gift vouchers with money left.</td>
                  </tr>
                ) : (
                  vouchers.map((v) => (
                    <tr key={v.id}>
                      <td className="dt-mono">
                        <Link href={`/vouchers/${encodeURIComponent(v.code)}`}>{v.code}</Link>
                      </td>
                      <td>
                        <div className="dt-cell">
                          <span className="dt-title">{v.purchaserName}</span>
                          <span className="dt-meta">{v.source === "online" ? "Bought online" : "Sold at the desk"}</span>
                        </div>
                      </td>
                      <td className={v.recipientName ? undefined : "dt-muted"}>{v.recipientName || "Not set"}</td>
                      <td className="dt-nowrap dt-muted">{isoDay(v.purchaseDate)}</td>
                      <td className="dt-nowrap">{isoDay(v.expiryDate)}</td>
                      <td className="dt-num dt-nowrap">
                        <div className="dt-cell">
                          <span className="dt-title">{tl.formatMajor(v.balance)}</span>
                          {v.balance !== v.value && <span className="dt-meta" style={{ justifyContent: "flex-end" }}>of {tl.formatMajor(v.value)}</span>}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </>
    );
  } else if (view === "services") {
    const lines = serviceLines(range.fromIso, range.toIso);
    const byService = serviceTotals(range.fromIso, range.toIso);
    const total = sumAmounts(lines.map((l) => ({ amount: l.value })));
    body = (
      <>
        <Summary
          items={[
            { label: "Total value", value: tl.formatMajor(total) },
            { label: "Sessions completed", value: String(lines.length) },
          ]}
        />
        <Section title="By service" note="A booking with more than one service is split evenly across them.">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Service</th>
                  <th className="dt-num">Sessions</th>
                  <th className="dt-num">Value</th>
                </tr>
              </thead>
              <tbody>
                {byService.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="dt-empty">No completed appointments with a price in this period.</td>
                  </tr>
                ) : (
                  byService.map((s) => (
                    <tr key={s.label}>
                      <td>{s.label}</td>
                      <td className="dt-num">{s.count}</td>
                      <td className="dt-num dt-nowrap">{tl.formatMajor(s.value)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
        <Section title="Appointments">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Services</th>
                  <th className="dt-num">Value</th>
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="dt-empty">No completed appointments in this period.</td>
                  </tr>
                ) : (
                  lines.map((l) => (
                    <tr key={l.id}>
                      <td className="dt-nowrap">
                        <Link href={`/appointments/${l.id}`}>{isoDay(l.date)}</Link>
                      </td>
                      <td><ClientLink id={l.clientId} name={l.clientName} /></td>
                      <td className="dt-muted">{l.services}</td>
                      <td className={`dt-num dt-nowrap${l.value ? "" : " dt-muted"}`}>{tl.formatMajor(l.value)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </>
    );
  } else {
    const pkgs = activePackages();
    const nowMs = now.getTime();
    const sold = pkgs.reduce((s, p) => s + p.totalSessions, 0);
    const used = pkgs.reduce((s, p) => s + p.sessionsUsed, 0);
    const pkgCounts: Record<PackageUseFilter, number> = {
      all: pkgs.length,
      used: pkgs.filter(isPackageUsed).length,
      unused: pkgs.filter(isPackageUnused).length,
      stalled: pkgs.filter((p) => isPackageStalled(p, nowMs)).length,
    };
    const filteredPkgs = filterActivePackages(pkgs, pkgFilter, nowMs);
    const sectionTitles: Record<PackageUseFilter, string> = {
      all: "Active packages",
      used: "Packages in use",
      unused: "Unused packages",
      stalled: "Stalled packages",
    };
    const sectionNotes: Partial<Record<PackageUseFilter, string>> = {
      used: "Active packages with at least one session used.",
      unused: "Active packages with zero sessions used so far.",
      stalled: "Bought at least 30 days ago, under 50% used, and expiring within 60 days.",
    };
    const emptyText: Record<PackageUseFilter, string> = {
      all: "No active packages.",
      used: "No active packages are in use yet.",
      unused: "Every active package has been started.",
      stalled: "No stalled packages right now.",
    };
    headerActionsExtra = (
      <PackageFilterPills active={pkgFilter} counts={pkgCounts} range={range} tab={tab} />
    );
    body = (
      <>
        <Summary
          items={[
            { label: "Active packages", value: String(pkgs.length) },
            { label: "Sessions used", value: `${used} of ${sold}` },
            { label: "Average use", value: sold ? `${Math.round((used / sold) * 1000) / 10}%` : "None" },
            { label: "Stalled packages", value: String(pkgCounts.stalled) },
          ]}
        />
        <Section title={sectionTitles[pkgFilter]} note={sectionNotes[pkgFilter]}>
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Package</th>
                  <th>Status</th>
                  <th className="dt-num">Used</th>
                  <th>Bought</th>
                  <th>Expires</th>
                  <th className="dt-num">Value left</th>
                </tr>
              </thead>
              <tbody>
                {filteredPkgs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="dt-empty">{emptyText[pkgFilter]}</td>
                  </tr>
                ) : (
                  filteredPkgs.map((p) => {
                    const expired = p.expiryDate < today;
                    const stalled = isPackageStalled(p, nowMs);
                    const pct = packageUsedPct(p);
                    const statusLabel = expired
                      ? "Expired"
                      : stalled
                        ? "Stalled"
                        : p.sessionsUsed >= p.totalSessions && p.totalSessions > 0
                          ? "Complete"
                          : p.sessionsUsed > 0
                            ? "In use"
                            : "Unused";
                    const statusTone = expired
                      ? "var(--text-tertiary)"
                      : stalled
                        ? "var(--warning, #f59e0b)"
                        : statusLabel === "Complete"
                          ? "var(--success, #22c55e)"
                          : statusLabel === "In use"
                            ? "var(--accent, #5b95ff)"
                            : "var(--text-secondary)";
                    return (
                      <tr key={p.id}>
                        <td className="dt-nowrap"><ClientLink id={p.clientId} name={p.clientName} /></td>
                        <td className="dt-nowrap">{p.packageName}</td>
                        <td className="dt-nowrap">
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              fontSize: 13.5,
                              fontWeight: 500,
                              color: statusTone,
                            }}
                          >
                            <span
                              aria-hidden
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: "50%",
                                background: statusTone,
                              }}
                            />
                            {statusLabel}
                          </span>
                        </td>
                        <td className="dt-num dt-nowrap" data-sort-value={`${p.sessionsUsed} of ${p.totalSessions} ${pct}%`}>
                          <span className="dt-title">{p.sessionsUsed} of {p.totalSessions}</span>
                          <span className="dt-muted" style={{ marginLeft: 8, fontSize: 13 }}>{pct}%</span>
                        </td>
                        <td className="dt-nowrap dt-muted" data-sort-value={p.purchaseDate}>{isoDay(p.purchaseDate)}</td>
                        <td className={`dt-nowrap${expired ? " dt-muted" : ""}`} data-sort-value={p.expiryDate}>
                          {isoDay(p.expiryDate)}
                          {expired ? " (expired)" : ""}
                        </td>
                        <td className="dt-num dt-nowrap" data-sort-value={String(expired ? 0 : packageValueLeft(p))}>{tl.formatMajor(expired ? 0 : packageValueLeft(p))}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </>
    );
  }

  return (
    <div className="app-page">
      <Link href={tab ? `/dashboard?tab=${tab}` : "/dashboard"} className="settings-back">
        <ChevronLeft size={15} strokeWidth={2} />
        Dashboard
      </Link>
      <PageHeader
        title={TITLES[view]}
        subtitle={ranged ? `${range.label}. ${SUBS[view]}` : SUBS[view]}
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            {(view === "payments" || view === "cash") && (
              <Link
                href="/payments"
                style={{ fontSize: 14, color: "var(--text-secondary)", textDecoration: "underline" }}
              >
                Payments & receipts ledger
              </Link>
            )}
            {headerActionsExtra}
            {ranged ? <RangeLinks view={view} range={range} tab={tab} /> : null}
          </div>
        }
      />
      {body}
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, X } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { getCurrentMembership } from "@/lib/auth";
import { CATALOG_BY_KEY } from "@/lib/dashboard/catalog";
import {
  SALE_CATEGORY_LABELS,
  SALE_CATEGORY_SINGULAR,
  SALE_PAYMENT_RAIL_LABELS,
  SALE_PAYMENT_TYPE_LABELS,
  filterSales,
  itemGroupLabel,
  parseSaleCategory,
  parseSalePaymentRail,
  parseSalePaymentType,
  parseSalesDrillView,
  salesByCategory,
  salesByCustomerDetail,
  salesByItem,
  salesByPaymentRail,
  salesByPaymentType,
  summarizeSales,
  type SaleCategory,
  type SalePaymentRail,
  type SalePaymentType,
  type SalesDrillView,
} from "@/lib/dashboard/metrics/salesLedger";
import { loadSalesLedger } from "@/lib/dashboard/metrics/salesLedgerQueries";
import {
  RANGE_LABELS,
  STORED_RANGE_KEYS,
  parseRangeKey,
  resolveRange,
  type ResolvedRange,
} from "@/lib/dashboard/range";
import { buildSalesDrillHref } from "@/lib/dashboard/salesHref";
import type { WidgetMeta } from "@/lib/dashboard/types";
import { canSee } from "@/lib/dashboard/visibility";
import { getVisibilityOverrides } from "@/lib/dashboard/visibilityStore";
import type { TenantLocale } from "@/lib/locale/region";
import { getTenantLocale } from "@/lib/locale/regionStore";

export const dynamic = "force-dynamic";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formatLocalTime(ms: number, tl: TenantLocale): string {
  return new Intl.DateTimeFormat(tl.locale, {
    timeZone: tl.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function pageHeading(opts: {
  view: SalesDrillView;
  category: SaleCategory | null;
  method: SalePaymentRail | null;
  type: SalePaymentType | null;
  item: string | null;
}): { title: string; subtitle: string } {
  if (opts.item) {
    const scopeParts: string[] = [];
    if (opts.category) scopeParts.push(SALE_CATEGORY_LABELS[opts.category]);
    if (opts.method) scopeParts.push(SALE_PAYMENT_RAIL_LABELS[opts.method]);
    if (opts.type) scopeParts.push(SALE_PAYMENT_TYPE_LABELS[opts.type]);
    return {
      title: opts.item,
      subtitle:
        scopeParts.length > 0
          ? `Every date and customer who bought this (${scopeParts.join(" / ")}).`
          : "Every date and customer who bought this item in the selected period.",
    };
  }
  if (opts.category) {
    const labels: Record<SaleCategory, string> = {
      treatment: "Treatment sales",
      membership: "Membership sales",
      package: "Package sales",
      online_offer: "Online offer sales",
      gift_voucher: "Gift voucher sales",
      other: "Other desk sales",
    };
    return {
      title: labels[opts.category],
      subtitle: "Breakdown by exact item bought, with every date, customer, payment type and payment method.",
    };
  }
  if (opts.method) {
    return {
      title: `${SALE_PAYMENT_RAIL_LABELS[opts.method]} sales`,
      subtitle: "Everything bought using this payment method, with dates and customers.",
    };
  }
  if (opts.type) {
    return {
      title: `${SALE_PAYMENT_TYPE_LABELS[opts.type]} sales`,
      subtitle: "Every sale of this payment type, broken down by item, date and customer.",
    };
  }
  if (opts.view === "buyers") {
    return {
      title: "Paying customers",
      subtitle: "Who bought in this period, what they purchased, and every individual sale.",
    };
  }
  if (opts.view === "categories") {
    return {
      title: "Sales by what was bought",
      subtitle: "Pick any category or specific treatment below to drill straight into dates and buyers.",
    };
  }
  if (opts.view === "methods") {
    return {
      title: "Sales by payment method",
      subtitle: "Breakdown across Stripe, GoCardless, desk card, cash and bank transfer.",
    };
  }
  if (opts.view === "types") {
    return {
      title: "Sales by payment type",
      subtitle: "Recurring memberships versus one-off purchases, deposits and balance settlements.",
    };
  }
  return {
    title: "Customer sales",
    subtitle: "Exact breakdown of what customers bought, when they paid, and how they paid.",
  };
}

function Summary({ items }: { items: { label: string; value: string; note?: string }[] }) {
  return (
    <div className="money-summary">
      {items.map((i) => (
        <div key={i.label} className="money-summary-item">
          <span className="money-summary-label">{i.label}</span>
          <span className="money-summary-value">{i.value}</span>
          {i.note && <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{i.note}</span>}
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
  return id === null ? (
    <span>{name}</span>
  ) : (
    <Link href={`/clients/${id}`} style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}>
      {name}
    </Link>
  );
}

export default async function SalesDrilldownPage(props: {
  searchParams: Promise<{
    range?: string;
    from?: string;
    to?: string;
    tab?: string;
    view?: string;
    category?: string;
    method?: string;
    type?: string;
    item?: string;
  }>;
}) {
  const sp = await props.searchParams;
  const membership = getCurrentMembership();
  if (!membership) redirect("/login");

  const meta = CATALOG_BY_KEY.get("orders.totalSales") as WidgetMeta | undefined;
  if (!meta || !canSee(meta, membership.role, getVisibilityOverrides())) {
    redirect("/dashboard");
  }

  const tl = getTenantLocale();
  const now = new Date();
  const range: ResolvedRange = resolveRange(parseRangeKey(sp.range) ?? "30d", now, {
    from: sp.from,
    to: sp.to,
  });
  const tab = /^\d+$/.test(sp.tab ?? "") ? sp.tab! : "";
  const view = parseSalesDrillView(sp.view);
  const category = parseSaleCategory(sp.category);
  const method = parseSalePaymentRail(sp.method);
  const type = parseSalePaymentType(sp.type);
  const item = sp.item?.trim() || null;

  const ledger = loadSalesLedger(range.fromIso, range.toIso);
  const allCategoryCounts = salesByCategory(ledger.sales);
  const allMethodCounts = salesByPaymentRail(ledger.sales);
  const allTypeCounts = salesByPaymentType(ledger.sales);

  const filtered = filterSales(ledger.sales, { category, method, type, item });
  const summary = summarizeSales(filtered, ledger.priorBuyerClientIds);
  const itemRows = salesByItem(filtered);
  const customerRows = salesByCustomerDetail(filtered, ledger.priorBuyerClientIds);
  const filteredCategoryRows = salesByCategory(filtered);
  const filteredMethodRows = salesByPaymentRail(filtered);
  const filteredTypeRows = salesByPaymentType(filtered);

  const hasFilters = Boolean(category || method || type || item);

  const hrefWith = (patch: {
    range?: Pick<ResolvedRange, "key" | "fromIso" | "toIso">;
    view?: SalesDrillView | null;
    category?: SaleCategory | null;
    method?: SalePaymentRail | null;
    type?: SalePaymentType | null;
    item?: string | null;
  }) =>
    buildSalesDrillHref({
      range: patch.range ?? range,
      tab: tab || null,
      view: patch.view !== undefined ? patch.view : view,
      category: patch.category !== undefined ? patch.category : category,
      method: patch.method !== undefined ? patch.method : method,
      type: patch.type !== undefined ? patch.type : type,
      item: patch.item !== undefined ? patch.item : item,
    });

  const backParams = new URLSearchParams();
  if (tab) backParams.set("tab", tab);
  backParams.set("range", range.key);
  if (range.key === "custom") {
    backParams.set("from", range.fromIso);
    backParams.set("to", range.toIso);
  }
  const backHref = `/dashboard?${backParams.toString()}`;

  const heading = pageHeading({ view, category, method, type, item });

  return (
    <div className="app-page">
      <Link href={backHref} className="settings-back">
        <ChevronLeft size={15} strokeWidth={2} />
        Dashboard
      </Link>

      <PageHeader
        title={heading.title}
        subtitle={`${range.label}. ${heading.subtitle}`}
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <Link
              href="/payments"
              style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
            >
              Payments &amp; receipts
            </Link>
            <div className="money-ranges" role="group" aria-label="Period">
              {STORED_RANGE_KEYS.map((k) => {
                const targetRange = resolveRange(k, now);
                return (
                  <Link
                    key={k}
                    href={hrefWith({ range: targetRange })}
                    className={`btn btn--sm ${range.key === k ? "btn--secondary" : "btn--ghost"}`}
                    aria-current={range.key === k ? "true" : undefined}
                  >
                    {RANGE_LABELS[k]}
                  </Link>
                );
              })}
            </div>
          </div>
        }
      />

      {/* Interactive slice filter bar */}
      <div className="sales-filter-groups">
        {allCategoryCounts.length > 0 && (
          <div className="sales-filter-row" role="group" aria-label="Filter by what was bought">
            <span className="sales-filter-label">Bought</span>
            <Link
              href={hrefWith({ category: null, item: null })}
              className={`sales-chip${!category ? " sales-chip--active" : ""}`}
            >
              All
            </Link>
            {allCategoryCounts.map((c) => {
              const cat = c.key as SaleCategory;
              const active = category === cat;
              return (
                <Link
                  key={cat}
                  href={hrefWith({ category: active ? null : cat, item: null })}
                  className={`sales-chip${active ? " sales-chip--active" : ""}`}
                >
                  <span>{c.label}</span>
                  <span className="sales-chip-count">{c.count}</span>
                </Link>
              );
            })}
          </div>
        )}

        {allMethodCounts.length > 0 && (
          <div className="sales-filter-row" role="group" aria-label="Filter by payment method">
            <span className="sales-filter-label">Paid via</span>
            <Link
              href={hrefWith({ method: null })}
              className={`sales-chip${!method ? " sales-chip--active" : ""}`}
            >
              All methods
            </Link>
            {allMethodCounts.map((m) => {
              const rail = m.key as SalePaymentRail;
              const active = method === rail;
              return (
                <Link
                  key={rail}
                  href={hrefWith({ method: active ? null : rail })}
                  className={`sales-chip${active ? " sales-chip--active" : ""}`}
                >
                  <span>{m.label}</span>
                  <span className="sales-chip-count">{m.count}</span>
                </Link>
              );
            })}
          </div>
        )}

        {(allTypeCounts.length > 1 || type !== null) && (
          <div className="sales-filter-row" role="group" aria-label="Filter by payment type">
            <span className="sales-filter-label">Payment type</span>
            <Link
              href={hrefWith({ type: null })}
              className={`sales-chip${!type ? " sales-chip--active" : ""}`}
            >
              All types
            </Link>
            {allTypeCounts.map((t) => {
              const pt = t.key as SalePaymentType;
              const active = type === pt;
              return (
                <Link
                  key={pt}
                  href={hrefWith({ type: active ? null : pt })}
                  className={`sales-chip${active ? " sales-chip--active" : ""}`}
                >
                  <span>{t.label}</span>
                  <span className="sales-chip-count">{t.count}</span>
                </Link>
              );
            })}
          </div>
        )}

        {(item || hasFilters) && (
          <div className="sales-filter-row">
            <span className="sales-filter-label">Active filter</span>
            {item && (
              <Link
                href={hrefWith({ item: null })}
                className="sales-chip sales-chip--active"
                title="Clear item filter"
              >
                <span>Item: {item}</span>
                <X size={12} />
              </Link>
            )}
            <Link
              href={hrefWith({ view: "all", category: null, method: null, type: null, item: null })}
              className="sales-chip"
            >
              Clear all filters
            </Link>
          </div>
        )}
      </div>

      {/* KPI summary for the active slice */}
      <Summary
        items={[
          {
            label: "Net sales",
            value: tl.formatCentsExact(summary.netSalesCents),
            note: summary.refundedCount > 0 ? `${summary.refundedCount} refunded` : undefined,
          },
          {
            label: "Sales",
            value: String(summary.activeSaleCount),
            note:
              summary.recurringCount > 0
                ? `${summary.recurringCount} recurring, ${summary.oneOffCount} one-off`
                : undefined,
          },
          {
            label: "Paying customers",
            value: String(summary.uniqueBuyers),
            note:
              summary.uniqueBuyers > 0
                ? `${summary.newBuyers} new, ${summary.repeatBuyers} repeat`
                : undefined,
          },
          {
            label: "Average sale",
            value: summary.avgSaleCents !== null ? tl.formatCentsExact(summary.avgSaleCents) : "None",
          },
        ]}
      />

      {/* Primary card-specific rollup when viewing categories/methods/types/buyers */}
      {view === "buyers" && !item && (
        <Section
          title="Customers who bought"
          note="Ranked by net spend in this selection. Click a customer to open their profile."
        >
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>What they bought</th>
                  <th className="dt-num">Sales</th>
                  <th>Latest</th>
                  <th className="dt-num">Net spend</th>
                </tr>
              </thead>
              <tbody>
                {customerRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="dt-empty">
                      No customer sales match this filter.
                    </td>
                  </tr>
                ) : (
                  customerRows.map((c) => (
                    <tr key={c.key}>
                      <td className="dt-nowrap">
                        <ClientLink id={c.clientId} name={c.clientName} />
                      </td>
                      <td className="dt-nowrap">
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            padding: "2px 8px",
                            borderRadius: 999,
                            fontSize: 11.5,
                            fontWeight: 500,
                            background: c.isRepeat
                              ? "var(--accent-soft, rgba(59,130,246,0.14))"
                              : "var(--surface-2)",
                            color: c.isRepeat ? "var(--accent)" : "var(--text-secondary)",
                            border: "1px solid var(--hairline)",
                          }}
                        >
                          {c.isRepeat ? "Repeat" : "New"}
                        </span>
                      </td>
                      <td className="dt-muted">{c.itemsSummary}</td>
                      <td className="dt-num">{c.count}</td>
                      <td className="dt-nowrap dt-muted">{tl.formatShortDay(c.lastAtMs)}</td>
                      <td className="dt-num dt-nowrap">{tl.formatCentsExact(c.netCents)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {view === "categories" && !category && !item && filteredCategoryRows.length > 0 && (
        <Section
          title="By category"
          note="Click any category to narrow down to its exact items, dates and customers."
        >
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="dt-num">Sales</th>
                  <th className="dt-num">Share</th>
                  <th className="dt-num">Net sales</th>
                </tr>
              </thead>
              <tbody>
                {filteredCategoryRows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <Link
                        href={hrefWith({ category: r.key as SaleCategory, item: null })}
                        style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                      >
                        {r.label}
                      </Link>
                    </td>
                    <td className="dt-num">{r.count}</td>
                    <td className="dt-num dt-muted">
                      {summary.netSalesCents > 0 ? `${Math.round((r.netCents / summary.netSalesCents) * 100)}%` : ""}
                    </td>
                    <td className="dt-num dt-nowrap">{tl.formatCentsExact(r.netCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {view === "methods" && !method && !item && filteredMethodRows.length > 0 && (
        <Section title="By payment method" note="Click any payment method to filter the sales list below.">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Payment method</th>
                  <th className="dt-num">Sales</th>
                  <th className="dt-num">Share</th>
                  <th className="dt-num">Net sales</th>
                </tr>
              </thead>
              <tbody>
                {filteredMethodRows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <Link
                        href={hrefWith({ method: r.key as SalePaymentRail })}
                        style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                      >
                        {r.label}
                      </Link>
                    </td>
                    <td className="dt-num">{r.count}</td>
                    <td className="dt-num dt-muted">
                      {summary.netSalesCents > 0 ? `${Math.round((r.netCents / summary.netSalesCents) * 100)}%` : ""}
                    </td>
                    <td className="dt-num dt-nowrap">{tl.formatCentsExact(r.netCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {view === "types" && !type && !item && filteredTypeRows.length > 0 && (
        <Section title="By payment type" note="Click any payment type to filter the sales list below.">
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Payment type</th>
                  <th className="dt-num">Sales</th>
                  <th className="dt-num">Share</th>
                  <th className="dt-num">Net sales</th>
                </tr>
              </thead>
              <tbody>
                {filteredTypeRows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <Link
                        href={hrefWith({ type: r.key as SalePaymentType })}
                        style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                      >
                        {r.label}
                      </Link>
                    </td>
                    <td className="dt-num">{r.count}</td>
                    <td className="dt-num dt-muted">
                      {summary.netSalesCents > 0 ? `${Math.round((r.netCents / summary.netSalesCents) * 100)}%` : ""}
                    </td>
                    <td className="dt-num dt-nowrap">{tl.formatCentsExact(r.netCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {/* Breakdown by exact treatment / package / membership / offer / voucher */}
      {!item && itemRows.length > 0 && (
        <Section
          title={
            category === "treatment"
              ? "Treatments bought"
              : category === "package"
                ? "Packages bought"
                : category === "membership"
                  ? "Memberships billed"
                  : category === "online_offer"
                    ? "Online offers bought"
                    : category === "gift_voucher"
                      ? "Gift vouchers sold"
                      : "Breakdown by item bought"
          }
          note="Click any row to filter the sales ledger below to just the dates and customers who bought that item."
        >
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Item</th>
                  {!category && <th>Category</th>}
                  <th className="dt-num">Sales</th>
                  <th className="dt-num">Customers</th>
                  <th className="dt-num">Share</th>
                  <th className="dt-num">Net sales</th>
                </tr>
              </thead>
              <tbody>
                {itemRows.map((r) => (
                  <tr key={`${r.category}:${r.item}`}>
                    <td>
                      <Link
                        href={hrefWith({ category: r.category, item: r.item })}
                        style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                      >
                        {r.item}
                      </Link>
                    </td>
                    {!category && <td className="dt-muted">{SALE_CATEGORY_SINGULAR[r.category]}</td>}
                    <td className="dt-num">{r.count}</td>
                    <td className="dt-num">{r.uniqueBuyers}</td>
                    <td className="dt-num dt-muted">
                      {summary.netSalesCents > 0 ? `${Math.round((r.netCents / summary.netSalesCents) * 100)}%` : ""}
                    </td>
                    <td className="dt-num dt-nowrap">{tl.formatCentsExact(r.netCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {/* Full itemised sales ledger (never truncated) */}
      <Section
        title={`Individual sales (${filtered.length})`}
        note="Every matching sale in this period, newest first. Click a customer to open their profile or click an item to filter by it."
      >
        <div className="dt-wrap">
          <table className="dt">
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th>What they bought</th>
                <th>Type</th>
                <th>Paid via</th>
                <th className="dt-num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="dt-empty">
                    No customer sales match this filter in {range.label.toLowerCase()}.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const grp = itemGroupLabel(s);
                  const isRecurring = s.paymentType === "recurring";
                  const refundNote =
                    s.state === "refunded"
                      ? "Refunded"
                      : s.state === "partially_refunded"
                        ? `Refunded ${tl.formatCentsExact(s.refundedCents)}`
                        : null;
                  return (
                    <tr key={s.id}>
                      <td className="dt-nowrap">
                        <div className="dt-cell">
                          <span className="dt-title">{tl.formatShortDay(s.atMs)}</span>
                          <span className="dt-meta">{formatLocalTime(s.atMs, tl)}</span>
                        </div>
                      </td>
                      <td className="dt-nowrap">
                        <ClientLink id={s.clientId} name={s.clientName} />
                      </td>
                      <td>
                        <div className="dt-cell">
                          <Link
                            href={hrefWith({ category: s.category, item: grp })}
                            className="dt-title"
                            style={{ color: "var(--text-primary)", textDecoration: "none" }}
                          >
                            {s.itemLabel}
                          </Link>
                          <span className="dt-meta">{SALE_CATEGORY_SINGULAR[s.category]}</span>
                        </div>
                      </td>
                      <td className="dt-nowrap">
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            padding: "2px 8px",
                            borderRadius: 999,
                            fontSize: 11.5,
                            fontWeight: 500,
                            background: isRecurring
                              ? "var(--accent-soft, rgba(59,130,246,0.14))"
                              : "var(--surface-2)",
                            color: isRecurring ? "var(--accent)" : "var(--text-secondary)",
                            border: "1px solid var(--hairline)",
                          }}
                        >
                          {SALE_PAYMENT_TYPE_LABELS[s.paymentType]}
                        </span>
                      </td>
                      <td className="dt-nowrap dt-muted">{SALE_PAYMENT_RAIL_LABELS[s.paymentRail]}</td>
                      <td className="dt-num dt-nowrap">
                        <div className="dt-cell" style={{ alignItems: "flex-end" }}>
                          <span
                            className="dt-title"
                            style={
                              s.state === "refunded"
                                ? { textDecoration: "line-through", color: "var(--text-tertiary)" }
                                : undefined
                            }
                          >
                            {s.state === "refunded"
                              ? tl.formatCentsExact(s.grossCents)
                              : tl.formatCentsExact(s.netCents)}
                          </span>
                          {refundNote && (
                            <span className="dt-meta" style={{ color: "var(--warning, #d97706)" }}>
                              {refundNote}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Section>

      {ledger.redemptionCount > 0 && (
        <p className="money-foot" style={{ color: "var(--text-tertiary)" }}>
          {plural(ledger.redemptionCount, "prepaid package or voucher redemption", "prepaid package and voucher redemptions")}{" "}
          ({tl.formatCentsExact(ledger.redemptionCents)}) in this period are excluded from new sales because the money was counted when originally purchased.
        </p>
      )}
    </div>
  );
}

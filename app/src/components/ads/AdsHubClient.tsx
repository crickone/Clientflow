"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink, Plus, RefreshCw } from "lucide-react";

import { SortHeaderBtn } from "@/components/ui/SortHeaderBtn";
import type { AccountPerformance, AdsOverview } from "@/lib/ads/accountInsights";
import { RANGES } from "@/lib/ads/accountInsightsModel";
import { AD_URL_TAGS } from "@/lib/ads/spec";
import type { SortDir } from "@/lib/ui/tableSort";
import type { AdCampaignListItem } from "./AdCampaignList";
import { AD_STATUS, money, shownStatus } from "./status";
import "./adsHub.css";

const STATE_STYLE: Record<string, { label: string; color: string }> = {
  active: { label: "Active", color: "var(--success, #22c55e)" },
  in_review: { label: "In review", color: "var(--accent, #5b95ff)" },
  rejected: { label: "Rejected", color: "var(--danger, #f87171)" },
  paused: { label: "Paused", color: "var(--text-tertiary)" },
  issue: { label: "Needs attention", color: "var(--warning, #f59e0b)" },
  ended: { label: "Ended", color: "var(--text-tertiary)" },
  other: { label: "Not running", color: "var(--text-tertiary)" },
};

const OBJECTIVE_NAME: Record<string, string> = {
  awareness: "Awareness",
  traffic: "Traffic",
  engagement: "Engagement",
  leads: "Leads",
  website_leads: "Website leads",
  sales: "Sales",
  messages: "Messages",
};

const intFmt = new Intl.NumberFormat("en-IE");
const int = (n: number) => intFmt.format(Math.round(n));
const pct = (n: number | null) => (n == null ? "-" : `${n.toFixed(2)}%`);

type StatusFilter = "all" | "active" | "paused" | "ended";
type MetaSortKey = "name" | "state" | "spend" | "results" | "clicks" | "reach" | "sales";

function defaultMetaDir(key: MetaSortKey): SortDir {
  return key === "name" || key === "state" ? "asc" : "desc";
}

function shortError(e: string): string {
  return e.replace(/\s*(Learn (more|how)[^:]*:)?\s*https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim() || "Meta did not accept the launch.";
}

function IsometricAdsGraphic() {
  return (
    <svg
      className="ads-empty-graphic"
      viewBox="0 0 200 148"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Dashed rounded isometric baseplate */}
      <path
        d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        strokeDasharray="3.5 3.5"
        strokeLinejoin="round"
      />
      {/* Isometric ad card back layer */}
      <path
        d="M72 30 L122 55 L122 97 L72 72 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Isometric ad card front layer */}
      <path
        d="M84 36 L134 61 L134 103 L84 78 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.64"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      {/* Image placeholder panel inside ad card */}
      <path
        d="M91 46 L127 64 L127 83 L91 65 Z"
        fill="color-mix(in srgb, var(--text-primary) 4%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Rising performance sparkline inside ad card */}
      <path
        d="M96 63 L105 63 L112 69 L122 65"
        stroke="currentColor"
        strokeOpacity="0.65"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Subtle copy bars below image */}
      <line x1="91" y1="71" x2="112" y2="81.5" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="91" y1="76" x2="105" y2="83" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

function AccountPerformanceSection({
  account: a,
  several,
  statusFilter,
}: {
  account: AccountPerformance;
  several: boolean;
  statusFilter: StatusFilter;
}) {
  const [sortKey, setSortKey] = React.useState<MetaSortKey>("spend");
  const [sortDir, setSortDir] = React.useState<SortDir>("desc");
  const [copiedTags, setCopiedTags] = React.useState(false);

  async function copyMetaTags() {
    try {
      await navigator.clipboard.writeText(AD_URL_TAGS);
      setCopiedTags(true);
      window.setTimeout(() => setCopiedTags(false), 2200);
    } catch {
      /* clipboard blocked */
    }
  }

  function toggleSort(key: MetaSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(defaultMetaDir(key));
    }
  }

  const m = (n: number | null) => (n == null ? "-" : money(n, a.currency));
  const selling =
    a.sales > 0 ||
    a.revenue > 0 ||
    a.campaigns.some((c) => c.objectiveKind === "purchases" || c.ours.sales > 0 || c.ours.revenue > 0);
  const untaggedCount = a.untaggedCampaigns ?? 0;
  const unassignedSales = a.unassignedMetaSales ?? 0;
  const unassignedRev = a.unassignedMetaRevenue ?? 0;

  const filtered = React.useMemo(() => {
    const base = a.campaigns.filter((c) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "active") return c.state === "active" || c.state === "in_review";
      if (statusFilter === "paused") return c.state === "paused";
      if (statusFilter === "ended") return c.state === "ended" || c.state === "other" || c.state === "rejected";
      return true;
    });
    const mult = sortDir === "asc" ? 1 : -1;
    return [...base].sort((x, y) => {
      switch (sortKey) {
        case "name":
          return x.name.localeCompare(y.name, undefined, { sensitivity: "base" }) * mult;
        case "state":
          return x.state.localeCompare(y.state) * mult;
        case "spend":
          return (x.numbers.spend - y.numbers.spend) * mult;
        case "results":
          return (x.results - y.results) * mult;
        case "clicks":
          return (x.numbers.linkClicks - y.numbers.linkClicks) * mult;
        case "reach":
          return (x.numbers.reach - y.numbers.reach) * mult;
        case "sales":
          return (x.ours.revenue - y.ours.revenue) * mult;
      }
    });
  }, [a.campaigns, statusFilter, sortKey, sortDir]);

  if (a.error) {
    return (
      <div className="ads-error-banner">
        {several && <strong style={{ color: "var(--text-primary)", marginRight: 6 }}>{a.name}:</strong>}
        Meta did not return numbers for this ad account: {a.error}
      </div>
    );
  }

  const t = a.totals;
  const primaryResultValue = a.leads > 0 ? int(a.leads) : a.conversations > 0 ? int(a.conversations) : int(t.linkClicks);
  const primaryResultLabel = a.leads > 0 ? "Leads" : a.conversations > 0 ? "Conversations" : "Link clicks";
  const primaryResultSub =
    a.leads > 0
      ? `${m(a.costPerLead)} / lead · ${int(t.linkClicks)} clicks (${pct(t.ctr)})`
      : `${pct(t.ctr)} click rate · ${int(t.linkClicks)} clicks`;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {several && <div className="ads-account-title">{a.name}</div>}

      {/* Clean symmetric 4-up KPI strip */}
      <div className="ads-kpis">
        <div className="ads-kpi">
          <span className="ads-kpi-label">Ad spend</span>
          <span className="ads-kpi-val">{m(t.spend)}</span>
          <span className="ads-kpi-sub">
            {int(t.reach)} reached · {int(t.impressions)} impressions
          </span>
        </div>

        <div className="ads-kpi">
          <span className="ads-kpi-label">{primaryResultLabel}</span>
          <span className="ads-kpi-val">{primaryResultValue}</span>
          <span className="ads-kpi-sub">{primaryResultSub}</span>
        </div>

        <div className="ads-kpi">
          <span className="ads-kpi-label">Attributed revenue</span>
          <span className="ads-kpi-val">{a.revenue > 0 ? m(a.revenue) : m(0)}</span>
          <span className="ads-kpi-sub">
            {a.sales === 1 ? "1 sale traced to ads" : `${int(a.sales)} sales traced to ads`}
          </span>
        </div>

        <div className="ads-kpi">
          <span className="ads-kpi-label">Return on ad spend</span>
          <span className="ads-kpi-val">
            {a.returnOnSpend == null ? "-" : `${a.returnOnSpend.toFixed(1)}x`}
          </span>
          <span className="ads-kpi-sub">
            {a.returnOnSpend == null ? "No tracked ad sales yet" : "Tracked revenue vs spend"}
          </span>
        </div>
      </div>

      {untaggedCount > 0 && (
        <div className="ads-notice-banner ads-notice-banner--action" role="status">
          <div className="ads-notice-main">
            <span className="ads-notice-dot ads-notice-dot--info" aria-hidden />
            <span>
              <strong>
                {untaggedCount === 1
                  ? "1 Ads Manager campaign is missing UTM URL tags"
                  : `${untaggedCount} Ads Manager campaigns are missing UTM URL tags`}
              </strong>{" "}
              (campaigns built in Adonis are tagged automatically). Paste Adonis&apos;s URL parameters into Meta Ads
              Manager so every sale maps cleanly to the exact campaign.
            </span>
          </div>
          <button
            type="button"
            className="ads-tool-btn ads-copy-btn"
            onClick={copyMetaTags}
            title={AD_URL_TAGS}
          >
            {copiedTags ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedTags ? "Copied tags" : "Copy URL tags"}</span>
          </button>
        </div>
      )}

      {/* Streamlined 7-column sortable table */}
      {filtered.length === 0 ? (
        <div className="ads-error-banner">
          {a.campaigns.length === 0
            ? `No campaign spent anything in this period.${a.quiet ? ` ${a.quiet} paused or ended ${a.quiet === 1 ? "campaign is" : "campaigns are"} hidden.` : ""}`
            : "No campaigns match this status filter."}
        </div>
      ) : (
        <div className="dt-wrap">
          <table className="dt" data-sort-managed="true">
            <thead>
              <tr>
                <th aria-sort={sortKey === "name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Campaign" active={sortKey === "name"} dir={sortDir} onToggle={() => toggleSort("name")} />
                </th>
                <th aria-sort={sortKey === "state" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Status" active={sortKey === "state"} dir={sortDir} onToggle={() => toggleSort("state")} />
                </th>
                <th className="dt-num" aria-sort={sortKey === "spend" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Spent" active={sortKey === "spend"} dir={sortDir} onToggle={() => toggleSort("spend")} />
                </th>
                <th className="dt-num" aria-sort={sortKey === "results" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Results" active={sortKey === "results"} dir={sortDir} onToggle={() => toggleSort("results")} />
                </th>
                <th className="dt-num" aria-sort={sortKey === "clicks" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Clicks" active={sortKey === "clicks"} dir={sortDir} onToggle={() => toggleSort("clicks")} />
                </th>
                <th className="dt-num" aria-sort={sortKey === "reach" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Reach" active={sortKey === "reach"} dir={sortDir} onToggle={() => toggleSort("reach")} />
                </th>
                {selling && (
                  <th className="dt-num" aria-sort={sortKey === "sales" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                    <SortHeaderBtn label="Sales" active={sortKey === "sales"} dir={sortDir} onToggle={() => toggleSort("sales")} />
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const st = STATE_STYLE[c.state] ?? STATE_STYLE.other;
                return (
                  <tr key={c.id}>
                    <td>
                      <div className="ads-name-cell">
                        {c.builtHere ? (
                          <Link href={c.href} className="ads-name-link" title={c.name}>
                            <span>{c.name}</span>
                          </Link>
                        ) : (
                          <a
                            href={c.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ads-name-link"
                            title={`${c.name} (Open in Meta Ads Manager)`}
                          >
                            <span>{c.name}</span>
                            <ExternalLink size={11} className="ads-name-ext" aria-hidden />
                          </a>
                        )}
                        {c.trackingStatus === "untagged" && (
                          <span
                            className="ads-tag-pill"
                            title="Missing utm_campaign={{campaign.id}} in Meta Ads Manager URL parameters"
                          >
                            No UTM
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className="ads-status" style={{ color: st.color }}>
                        <span className="ads-status-dot" style={{ background: st.color }} aria-hidden />
                        {st.label}
                      </span>
                    </td>
                    <td className="dt-num">{m(c.numbers.spend)}</td>
                    <td className="dt-num">
                      <span>
                        {int(c.results)}{" "}
                        <span style={{ color: "var(--text-tertiary)", fontSize: 13.5 }}>
                          {c.resultLabel.toLowerCase()}
                        </span>
                      </span>
                      {c.costPerResult != null && c.results > 0 && (
                        <span className="ads-sub-metric">{m(c.costPerResult)}/ea</span>
                      )}
                    </td>
                    <td className="dt-num">
                      <span>{int(c.numbers.linkClicks)}</span>
                      {c.numbers.ctr != null && (
                        <span className="ads-sub-metric">{pct(c.numbers.ctr)}</span>
                      )}
                    </td>
                    <td className="dt-num dt-muted">{int(c.numbers.reach)}</td>
                    {selling && (
                      <td className="dt-num">
                        {c.ours.sales > 0 || c.ours.revenue > 0 ? (
                          <>
                            <span>
                              {int(c.ours.sales)} · {m(c.ours.revenue)}
                            </span>
                            {c.ours.returnOnSpend != null && c.ours.revenue > 0 && (
                              <span className="ads-roas">{c.ours.returnOnSpend.toFixed(1)}x</span>
                            )}
                          </>
                        ) : (
                          <span className="dt-muted">-</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(unassignedSales > 0 || (a.campaigns.length > 0 && a.quiet > 0)) && (
        <div className="ads-footnotes">
          {unassignedSales > 0 && (
            <div className="ads-footnote">
              Totals include {int(unassignedSales)}{" "}
              {unassignedSales === 1 ? "Meta-click sale" : "Meta-click sales"} ({m(unassignedRev)}) from untagged Ads
              Manager ads that could not be matched to a single campaign.
            </div>
          )}
          {a.campaigns.length > 0 && a.quiet > 0 && (
            <div className="ads-footnote">
              {a.quiet} paused or ended {a.quiet === 1 ? "campaign" : "campaigns"} with no spend or attributed sales in
              this period {a.quiet === 1 ? "is" : "are"} hidden.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AdsHubClient({
  overview,
  campaigns,
  metaNotCounting = [],
}: {
  overview: AdsOverview | null;
  campaigns: AdCampaignListItem[];
  metaNotCounting?: string[];
}) {
  const hasMetaRows = Boolean(
    overview?.accounts.some((a) => a.campaigns.length > 0 || a.quiet > 0 || a.error),
  );
  const blockedSalesEvents = metaNotCounting.filter((e) => e === "Purchase" || e === "InitiateCheckout");
  const [tab, setTab] = React.useState<"meta" | "adonis">(hasMetaRows ? "meta" : "adonis");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");

  const fetchedTime = overview
    ? new Date(overview.fetchedAt).toLocaleTimeString("en-IE", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Dublin",
      })
    : null;

  const metaCount = overview
    ? overview.accounts.reduce((sum, a) => sum + a.campaigns.length, 0)
    : 0;

  return (
    <div className="ads-shell">
      <header className="ads-topbar">
        <div className="ads-topbar-left">
          <h1 className="ads-topbar-title">Ads</h1>
        </div>
        <div className="ads-topbar-right">
          {overview && (
            <>
              <nav className="ads-range-bar" aria-label="Date range">
                {RANGES.map((r) => (
                  <Link
                    key={r.key}
                    href={`/marketing/ads?range=${r.key}`}
                    className="ads-range-link"
                    aria-current={r.key === overview.range.key ? "page" : undefined}
                  >
                    {r.label}
                  </Link>
                ))}
              </nav>
              <Link
                href={`/marketing/ads?range=${overview.range.key}&fresh=1`}
                className="ads-tool-btn"
                title={fetchedTime ? `Last synced from Meta at ${fetchedTime}` : "Sync from Meta"}
              >
                <RefreshCw size={13} />
                <span>Sync</span>
              </Link>
            </>
          )}
          <Link href="/marketing/ads/new" className="ads-tool-btn ads-tool-btn--new">
            <Plus size={13} />
            <span>New campaign</span>
          </Link>
        </div>
      </header>

      {!hasMetaRows && campaigns.length === 0 ? (
        <div className="ads-empty">
          <div className="ads-empty-inner">
            <IsometricAdsGraphic />
            <h2 className="ads-empty-title">Launch your first ad campaign</h2>
            <p className="ads-empty-sub">
              Build Facebook and Instagram ads from your creative library and track real sales in one place.
            </p>
            <Link href="/marketing/ads/new" className="ads-pill-cta">
              New ad campaign
            </Link>
          </div>
        </div>
      ) : (
        <div className="ads-body">
          {/* Clean view tabs + status pills */}
          <div className="ads-toolbar">
            <div className="ads-tabs" role="tablist" aria-label="Ad views">
              {overview && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "meta"}
                  className={`ads-tab${tab === "meta" ? " is-active" : ""}`}
                  onClick={() => setTab("meta")}
                >
                  <span>Meta account</span>
                  <span className="ads-tab-n">{metaCount}</span>
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={tab === "adonis"}
                className={`ads-tab${tab === "adonis" ? " is-active" : ""}`}
                onClick={() => setTab("adonis")}
              >
                <span>Built in Adonis</span>
                <span className="ads-tab-n">{campaigns.length}</span>
              </button>
            </div>

            {tab === "meta" && metaCount > 0 && (
              <div className="ads-filters" role="group" aria-label="Filter by status">
                {(
                  [
                    ["all", "All"],
                    ["active", "Active"],
                    ["paused", "Paused"],
                    ["ended", "Ended"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`ads-filter-pill${statusFilter === key ? " is-active" : ""}`}
                    onClick={() => setStatusFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {tab === "meta" && overview ? (
            <div style={{ display: "grid", gap: 28 }}>
              {blockedSalesEvents.length > 0 && (
                <div className="ads-notice-banner" role="status">
                  <span className="ads-notice-dot" aria-hidden />
                  <span>
                    <strong>Meta is not counting {blockedSalesEvents.join(" or ")} events on your Pixel</strong>{" "}
                    (common on Health &amp; Wellness domains). Meta&apos;s Results column may show 0 purchases even
                    when Adonis sends them. Real Stripe offer and gift voucher sales traced to ad links appear in the
                    Sales column. Check Data Restrictions in Meta Events Manager.
                  </span>
                </div>
              )}
              {overview.accounts.map((a) => (
                <AccountPerformanceSection
                  key={a.adAccountId}
                  account={a}
                  several={overview.accounts.length > 1}
                  statusFilter={statusFilter}
                />
              ))}
            </div>
          ) : campaigns.length === 0 ? (
            <div className="ads-empty" style={{ paddingTop: 24 }}>
              <div className="ads-empty-inner">
                <IsometricAdsGraphic />
                <h2 className="ads-empty-title">No campaigns built in Adonis yet</h2>
                <p className="ads-empty-sub">
                  Draft a campaign here from your creative library. Nothing spends until you launch.
                </p>
                <Link href="/marketing/ads/new" className="ads-pill-cta">
                  New ad campaign
                </Link>
              </div>
            </div>
          ) : (
            <div className="dt-wrap">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Objective</th>
                    <th className="dt-num">Daily budget</th>
                    <th>Status</th>
                    <th className="dt-num">Spent</th>
                    <th className="dt-num">Results</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => {
                    const key = shownStatus(c.status, c.reviewState);
                    const st = AD_STATUS[key] ?? AD_STATUS.draft;
                    const color =
                      st.tone === "success"
                        ? "var(--success, #22c55e)"
                        : st.tone === "danger"
                          ? "var(--danger, #f87171)"
                          : st.tone === "warning"
                            ? "var(--warning, #f59e0b)"
                            : st.tone === "info"
                              ? "var(--accent, #5b95ff)"
                              : "var(--text-tertiary)";
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/marketing/ads/${c.id}`} className="ads-name-link" title={c.name}>
                            {c.name}
                          </Link>
                          {c.error && (
                            <span className="ads-sub-metric" style={{ color: "var(--danger)" }}>
                              {shortError(c.error)}
                            </span>
                          )}
                        </td>
                        <td className="dt-muted">{OBJECTIVE_NAME[c.objective] ?? c.objective}</td>
                        <td className="dt-num">{money(c.dailyBudget, c.currency)}/day</td>
                        <td>
                          <span className="ads-status" style={{ color }}>
                            <span className="ads-status-dot" style={{ background: color }} aria-hidden />
                            {st.label}
                          </span>
                        </td>
                        <td className="dt-num">
                          {c.spend != null ? money(c.spend, c.currency) : <span className="dt-muted">-</span>}
                        </td>
                        <td className="dt-num">
                          {c.spend != null ? (
                            <>
                              <span>{int(c.results ?? 0)}</span>
                              {c.resultLabel && (
                                <span className="ads-sub-metric">{c.resultLabel.toLowerCase()}</span>
                              )}
                            </>
                          ) : (
                            <span className="dt-muted">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

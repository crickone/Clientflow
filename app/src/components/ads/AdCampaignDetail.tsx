"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ExternalLink, Pause, Play, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { refreshAdInsightsAction, setAdCampaignStatusAction, setAdMarketingCampaignAction, setAdPlacementsAction, setAdSetBudgetAction, setCampaignBudgetAction } from "@/app/marketing/ads/actions";
import type { AdInsights } from "@/lib/ads/service";
import { adSetFigures } from "@/lib/ads/listFigures";
import { PLATFORM_LABEL, PLATFORMS, type Platforms } from "@/lib/ads/spec";
import { Segmented } from "./builder/controls";
import { selectStyle, type BuilderMarketingCampaign } from "./AdCampaignBuilder";
import { AD_STATUS, money, shownStatus } from "./status";

/**
 * A launched campaign: what it has spent and achieved (pulled from Meta on
 * open and on demand), each ad set's daily budget, where it shows, adding
 * an ad, and pause / resume / archive. Resuming, raising a budget and
 * changing where it shows confirm first.
 */
export function AdCampaignDetail({
  id,
  status,
  objective,
  currency,
  campaignBudget,
  adSets,
  insights,
  insightsAt,
  launchedAt,
  adAccountId,
  metaCampaignId,
  platforms,
  marketingCampaigns = [],
  marketingCampaignId = null,
}: {
  id: number;
  status: string;
  objective: string;
  currency: string;
  /** Set when the campaign shares one daily budget across its ad sets. */
  campaignBudget?: number | null;
  /** adSetId is Meta's id for the set once launched; its figures match on it. */
  adSets: Array<{ name: string; dailyBudget: number; ads: number; adSetId?: string | null }>;
  insights: AdInsights | null;
  insightsAt: string | null;
  launchedAt: string | null;
  adAccountId: string;
  metaCampaignId: string | null;
  platforms: Platforms;
  /** Marketing campaigns, for "Part of campaign". */
  marketingCampaigns?: BuilderMarketingCampaign[];
  marketingCampaignId?: number | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, start] = useTransition();
  const [budgets, setBudgets] = useState(adSets.map((s) => String(s.dailyBudget)));
  const [shared, setShared] = useState(String(campaignBudget ?? ""));
  const [where, setWhere] = useState<Platforms>(platforms);
  const [partOf, setPartOf] = useState<number | null>(marketingCampaignId);
  const st = AD_STATUS[shownStatus(status, insights?.reviewState)] ?? AD_STATUS.draft;

  function refresh(quiet = false) {
    start(async () => {
      const r = await refreshAdInsightsAction(id);
      if (!r.ok) {
        if (!quiet) toast.error(r.error);
        return;
      }
      router.refresh();
    });
  }

  // Results are fetched from Meta when the page opens if they are older than 15 minutes.
  useEffect(() => {
    if (status === "archived") return;
    if (!insightsAt || Date.now() - Date.parse(insightsAt) > 15 * 60 * 1000) refresh(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setStatus(next: "active" | "paused" | "archived") {
    const total = campaignBudget ?? adSets.reduce((s, a) => s + a.dailyBudget, 0);
    const copy =
      next === "active"
        ? { title: "Resume this campaign?", body: `It starts spending again, up to ${money(total, currency)} a day.`, confirmLabel: "Resume" }
        : next === "paused"
          ? { title: "Pause this campaign?", body: "It stops showing and stops spending until you resume it.", confirmLabel: "Pause" }
          : { title: "Archive this campaign?", body: "It stops for good and moves out of the way. Its results stay here.", confirmLabel: "Archive", destructive: true };
    if (!(await confirm(copy))) return;
    start(async () => {
      const r = await setAdCampaignStatusAction(id, next);
      if (!r.ok) return void toast.error(r.error);
      toast.success(next === "active" ? "Campaign resumed" : next === "paused" ? "Campaign paused" : "Campaign archived");
      router.refresh();
    });
  }

  async function saveBudget(i: number) {
    const amount = Number(budgets[i]);
    if (!(amount >= 1)) return void toast.error("The daily budget must be at least 1.");
    if (amount > adSets[i].dailyBudget) {
      const ok = await confirm({
        title: "Raise this budget?",
        body: `"${adSets[i].name}" will spend up to ${money(amount, currency)} a day (was ${money(adSets[i].dailyBudget, currency)}).`,
        confirmLabel: "Raise budget",
      });
      if (!ok) return;
    }
    start(async () => {
      const r = await setAdSetBudgetAction(id, i, amount);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Budget updated");
      router.refresh();
    });
  }

  async function saveSharedBudget() {
    const amount = Number(shared);
    if (!(amount >= 1)) return void toast.error("The campaign budget must be at least 1.");
    if (campaignBudget && amount > campaignBudget) {
      const ok = await confirm({
        title: "Raise this budget?",
        body: `The campaign will spend up to ${money(amount, currency)} a day, shared across its ad sets (was ${money(campaignBudget, currency)}).`,
        confirmLabel: "Raise budget",
      });
      if (!ok) return;
    }
    start(async () => {
      const r = await setCampaignBudgetAction(id, amount);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Budget updated");
      router.refresh();
    });
  }

  async function savePlacements() {
    const ok = await confirm({
      title: `Show it on ${PLATFORM_LABEL[where]}?`,
      body: "Every ad set in this campaign is updated on Meta. Meta may review the ads again, which can pause delivery for a few hours.",
      confirmLabel: "Update",
    });
    if (!ok) return;
    start(async () => {
      const r = await setAdPlacementsAction(id, where);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Now shows on ${PLATFORM_LABEL[where]}`);
      router.refresh();
    });
  }

  function savePartOf(next: number | null) {
    const was = partOf;
    setPartOf(next);
    start(async () => {
      const r = await setAdMarketingCampaignAction(id, next);
      if (!r.ok) {
        setPartOf(was);
        return void toast.error(r.error);
      }
      toast.success(next == null ? "No longer part of a campaign" : "Saved");
      router.refresh();
    });
  }

  const managerUrl = metaCampaignId
    ? `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${adAccountId.replace(/^act_/, "")}&selected_campaign_ids=${metaCampaignId}`
    : null;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card style={{ padding: 20, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Badge tone={st.tone} dot>
          {st.label}
        </Badge>
        <span style={{ fontSize: 13, color: "var(--text-tertiary)", textTransform: "capitalize" }}>
          {objective}
          <span style={{ textTransform: "none" }}> · {PLATFORM_LABEL[platforms]}</span>
          {launchedAt ? ` · launched ${new Date(launchedAt).toLocaleDateString("en-IE")}` : ""}
        </span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {status === "active" && (
            <Button variant="outline" onClick={() => setStatus("paused")} disabled={busy}>
              <Pause size={14} /> Pause
            </Button>
          )}
          {status === "paused" && (
            <Button onClick={() => setStatus("active")} disabled={busy}>
              <Play size={14} /> Resume
            </Button>
          )}
          {status !== "archived" && (
            <Button variant="ghost" onClick={() => setStatus("archived")} disabled={busy}>
              <Archive size={14} /> Archive
            </Button>
          )}
        </span>
      </Card>

      {status === "active" && insights?.reviewState === "rejected" && (
        <div style={{ padding: 14, border: "1px solid var(--danger)", borderRadius: "var(--radius)", fontSize: 13.5, color: "var(--text-secondary)" }}>
          Meta rejected these ads. Open Ads Manager to see why, change the ad and launch again.
        </div>
      )}

      <Card style={{ padding: 20, display: "grid", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <CardLabel>Results so far</CardLabel>
          <Button variant="ghost" size="sm" style={{ marginLeft: "auto" }} onClick={() => refresh()} disabled={busy}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
        {insights ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 14 }}>
            <Stat label="Spent" value={money(insights.spend, currency)} />
            <Stat label={insights.resultLabel} value={insights.results.toLocaleString("en-IE")} />
            <Stat label="Cost per result" value={insights.costPerResult != null ? money(insights.costPerResult, currency) : "-"} />
            <Stat label="People reached" value={insights.reach.toLocaleString("en-IE")} />
            <Stat label="Impressions" value={insights.impressions.toLocaleString("en-IE")} />
            <Stat label="Clicks" value={insights.clicks.toLocaleString("en-IE")} />
          </div>
        ) : (
          <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>No results yet. Meta usually reports within a few hours of launch.</div>
        )}
        {insightsAt && <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>Updated {new Date(insightsAt).toLocaleString("en-IE")}</div>}
      </Card>

      <Card style={{ padding: 20, display: "grid", gap: 10 }}>
        <CardLabel>{campaignBudget ? "Campaign budget and ad sets" : "Ad sets and daily budgets"}</CardLabel>
        {campaignBudget ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", paddingBottom: 8, borderBottom: "1px solid var(--hairline)" }}>
            <div style={{ flex: "1 1 200px" }}>
              <div style={{ fontSize: 14, color: "var(--text-primary)" }}>One budget for the whole campaign</div>
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>Meta shares it across the ad sets below.</div>
            </div>
            {status !== "archived" && (
              <>
                <Input aria-label="Daily budget for the campaign" type="number" min={1} value={shared} onChange={(e) => setShared(e.target.value)} style={{ width: 110 }} />
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{currency} a day</span>
                <Button variant="outline" size="sm" onClick={saveSharedBudget} disabled={busy || Number(shared) === campaignBudget}>
                  Save
                </Button>
              </>
            )}
          </div>
        ) : null}
        {adSets.map((s, i) => {
          const row = adSetFigures(insights, s.adSetId);
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 0", borderTop: i ? "1px solid var(--hairline)" : "none" }}>
              <div style={{ flex: "1 1 200px" }}>
                <div style={{ fontSize: 14, color: "var(--text-primary)" }}>
                  {s.name} <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>· {s.ads} ad{s.ads === 1 ? "" : "s"}</span>
                </div>
                {row && (
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                    {money(row.spend, currency)} spent · {row.results} {insights?.resultLabel.toLowerCase()}
                  </div>
                )}
              </div>
              {status !== "archived" && !campaignBudget && (
                <>
                  <Input aria-label={`Daily budget for ${s.name}`} type="number" min={1} value={budgets[i]} onChange={(e) => setBudgets((b) => b.map((x, j) => (j === i ? e.target.value : x)))} style={{ width: 110 }} />
                  <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{currency} a day</span>
                  <Button variant="outline" size="sm" onClick={() => saveBudget(i)} disabled={busy || Number(budgets[i]) === s.dailyBudget}>
                    Save
                  </Button>
                </>
              )}
            </div>
          );
        })}
      </Card>

      {status !== "archived" && (
        <Card style={{ padding: 20, display: "grid", gap: 12 }}>
          <CardLabel>Where it shows</CardLabel>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Segmented label="Where it shows" value={where} onChange={setWhere} options={PLATFORMS.map((k) => ({ key: k, label: PLATFORM_LABEL[k] }))} />
            <Button variant="outline" size="sm" onClick={savePlacements} disabled={busy || where === platforms}>
              Save
            </Button>
          </div>
        </Card>
      )}

      {marketingCampaigns.length > 0 && (
        <Card style={{ padding: 20, display: "grid", gap: 12 }}>
          <CardLabel>Part of campaign (optional)</CardLabel>
          <div style={{ maxWidth: 360 }}>
            <select
              id="ad-part-of"
              aria-label="Part of campaign"
              style={selectStyle}
              value={partOf ?? ""}
              disabled={busy}
              onChange={(e) => savePartOf(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">None</option>
              {marketingCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>Its lead-form leads and ad spend show on that campaign&apos;s page. Leads that came in before stay where they are.</span>
        </Card>
      )}

      {status !== "archived" && (
        <Card style={{ padding: 20, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 260px", display: "grid", gap: 4 }}>
            <CardLabel>Add an ad</CardLabel>
            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              New ads come from Content Studio. Open one and choose Use in a campaign, then pick this campaign. It runs inside the ad set you choose, from that budget, once Meta approves it.
            </span>
          </div>
          <Link href={`/content-studio/ads?targetCampaignId=${id}`}>
            <Button variant="outline">
              <Plus size={14} /> Choose an ad
            </Button>
          </Link>
        </Card>
      )}

      {managerUrl && (
        <div>
          <a href={managerUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 6 }}>
            Open in Meta Ads Manager <ExternalLink size={13} />
          </a>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{label}</div>
      <CardValue>{value}</CardValue>
    </div>
  );
}

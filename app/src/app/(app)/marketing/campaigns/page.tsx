import { Megaphone, Plus } from "lucide-react";
import Link from "next/link";

import { requireAdminPage } from "@/lib/auth";
import { listCampaigns } from "@/lib/campaigns/store";
import { getCampaignBuildModel, CAMPAIGN_MODEL_CHOICES } from "@/lib/campaigns/buildModel";
import { getCampaignResultsBatch, toCampaignMetrics, type CampaignMetrics } from "@/lib/campaigns/results";
import { PageHeader } from "@/components/layout/PageHeader";
import { MarketingPlanTabs } from "@/components/marketing/MarketingPlanTabs";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { CampaignRows } from "@/components/campaigns/CampaignRows";
import { setCampaignBuildModelAction } from "./actions";

export const dynamic = "force-dynamic";

// Campaign Engine hub (Slice 1, Task 7) — the operator-facing list of
// campaign kits Adonis builds conversationally (see /adonis).
// Admin-gated to match that agent chat + the email Campaigns group (both
// requireAdminPage) — see Sidebar.tsx's comment on the Marketing nav item
// for why. Single-agent product (2026-08-25): this used to be the Marketing
// agent's own chat at /agents/marketing — that agent card was retired, and
// Adonis (which absorbed its campaign-kit tools) is now the only place this
// build happens.
//
// Expandable metrics panel (this task): each row's chevron reveals a full
// per-campaign metrics panel (funnel, money grid, email stats, meta line) —
// STATUS_TONE and the CFA-badge tri-state read moved to
// components/campaigns/CampaignRows.tsx along with the rest of the row
// markup, since that's now a "use client" component (it needs React state
// for which rows are expanded); this file stays a server component that
// only gathers data.

export default async function MarketingCampaignsPage() {
  await requireAdminPage();

  // Task 5: the tenant's current campaign build model, for the selector
  // below. requireAdminPage() above already redirects any non-admin away
  // before this line runs, so everything the rest of this component renders
  // — selector included — is admin-only by construction; no extra isAdmin
  // check is needed here (same reasoning as the /agents page).
  const buildModel = await getCampaignBuildModel();

  // OpenRouter build models (DeepSeek / GLM) only run with OPENROUTER_API_KEY —
  // getProvider throws without it. Offer them only when it's configured (same
  // gate the agent model picker uses), so an admin can't pick one that would
  // then fail every generation call. process.env is safe to read here (server
  // component).
  const openRouterConfigured = !!process.env.OPENROUTER_API_KEY;
  const modelChoices = CAMPAIGN_MODEL_CHOICES.filter(
    (m) => openRouterConfigured || !m.id.startsWith("openrouter:"),
  );

  const campaigns = listCampaigns();

  // Full per-campaign metrics roll-up via the canonical results module:
  // one batch call gathers revenue, ad spend, tracked/legacy landing views,
  // derived panel ratios, asset progress, build estimate, email metrics, and
  // landing URLs, then projects each entry into plain JSON-safe props for
  // the "use client" <CampaignRows>.
  const batch = await getCampaignResultsBatch(campaigns, { buildModel });
  const rows: CampaignMetrics[] = batch.map(({ campaign, results }) =>
    toCampaignMetrics(campaign, results),
  );

  return (
    <div className="workspace-tabs-wrap">
      <MarketingPlanTabs />
      <div className="app-page">
      <PageHeader
        eyebrow="Marketing"
        title="Campaign kits"
        subtitle="Seasonal campaign kits — offer, blog, social posts, emails, ad copy and a video script, drafted by Adonis and approved one asset at a time."
        actions={
          <Link href="/adonis?new=campaign">
            <Button size="sm">
              <Plus size={14} /> New campaign kit
            </Button>
          </Link>
        }
      />

      <Card
        style={{
          padding: 16,
          marginBottom: 24,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
            Campaign build model
          </div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
            Drives campaign generation and the cost estimate.
          </div>
        </div>
        <form
          action={setCampaignBuildModelAction}
          style={{ display: "flex", alignItems: "center", gap: 8 }}
        >
          <select
            name="model"
            defaultValue={buildModel}
            style={{
              background: "var(--bg)",
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius)",
              padding: "8px 12px",
              color: "var(--text-primary)",
              fontSize: 13,
              fontFamily: "inherit",
            }}
          >
            {modelChoices.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.hint}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="outline">
            Save
          </Button>
        </form>
      </Card>

      {campaigns.length === 0 ? (
        <EmptyState
          icon={<Megaphone size={32} strokeWidth={1.4} />}
          title="No campaigns yet"
          message="Tell Adonis what the campaign is for, when it runs and what's on offer. It drafts the whole kit (offer, landing page, blog, social posts, emails, ad copy, video script) for you to approve one asset at a time, or all at once."
          action={
            <Link href="/adonis?new=campaign">
              <Button>
                <Plus size={15} /> New campaign
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="dt-wrap">
          <table className="dt">
            <thead>
              <tr>
                {/* Empty header cell for CampaignRows' leading chevron-toggle column. */}
                <th style={{ width: 36 }} />
                <th>Name</th>
                <th>Season</th>
                <th>Status</th>
                <th>Assets</th>
                <th>Performance</th>
                <th>Created</th>
              </tr>
            </thead>
            <CampaignRows rows={rows} />
          </table>
        </div>
      )}
      </div>
    </div>
  );
}

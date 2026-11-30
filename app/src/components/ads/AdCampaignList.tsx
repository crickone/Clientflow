import Link from "next/link";
import { Eye, Globe, Heart, Megaphone, MessageCircle, MousePointerClick, ShoppingBag, UserPlus } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { AD_STATUS, money, shownStatus } from "./status";

export interface AdCampaignListItem {
  id: number;
  name: string;
  objective: string;
  status: string;
  dailyBudget: number;
  currency: string;
  spend: number | null;
  results: number | null;
  resultLabel: string | null;
  /** Set when the figures are the cached ones: when Meta last gave them (ISO). */
  asOf?: string | null;
  error: string | null;
  /** Meta's review of a live campaign's ads, when it is still checking or refused them. */
  reviewState?: "in_review" | "rejected" | null;
}

const OBJECTIVE_ICON: Record<string, typeof Megaphone> = { awareness: Eye, traffic: MousePointerClick, engagement: Heart, leads: UserPlus, website_leads: Globe, sales: ShoppingBag, messages: MessageCircle };

const OBJECTIVE_NAME: Record<string, string> = { awareness: "Awareness", traffic: "Traffic", engagement: "Engagement", leads: "Leads", website_leads: "Website leads", sales: "Sales", messages: "Messages" };

/** The card's one-line reason: Meta's message without its help links (the campaign page has them). */
function shortError(e: string): string {
  return e.replace(/\s*(Learn (more|how)[^:]*:)?\s*https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim() || "Meta did not accept the launch.";
}

function asOfText(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });
}

export function AdCampaignList({ campaigns }: { campaigns: AdCampaignListItem[] }) {
  if (campaigns.length === 0) {
    return (
      <EmptyState
        icon={<Megaphone size={22} strokeWidth={1.75} />}
        title="No ad campaigns yet"
        message="Build one here, or ask Adonis to draft a campaign from a Content Studio design."
      />
    );
  }
  return (
    <div className="adc-grid">
      {campaigns.map((c) => {
        const st = AD_STATUS[shownStatus(c.status, c.reviewState)] ?? AD_STATUS.draft;
        const Icon = OBJECTIVE_ICON[c.objective] ?? Megaphone;
        return (
          <Link key={c.id} href={`/marketing/ads/${c.id}`} className="adc-card">
            <div className="adc-card-top">
              <span className="adc-card-icon">
                <Icon size={17} strokeWidth={1.9} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="adc-card-name">{c.name}</div>
                <div className="adc-card-sub">
                  {OBJECTIVE_NAME[c.objective] ?? c.objective} · {money(c.dailyBudget, c.currency)} a day
                </div>
              </div>
              <span style={{ flexShrink: 0 }}>
                <Badge tone={st.tone} dot>
                  {st.label}
                </Badge>
              </span>
            </div>
            {c.error && <div className="adc-card-error">{shortError(c.error)}</div>}
            <dl className="adc-stats">
              <div className="adc-stat">
                <dt>Spent</dt>
                <dd>{c.spend != null ? money(c.spend, c.currency) : "–"}</dd>
              </div>
              <div className="adc-stat">
                <dt>{c.resultLabel ?? "Results"}</dt>
                <dd>{c.spend != null ? (c.results ?? 0) : "–"}</dd>
              </div>
              <div className="adc-stat">
                <dt>Per result</dt>
                <dd>{c.spend != null && c.results ? money(c.spend / c.results, c.currency) : "–"}</dd>
              </div>
            </dl>
            {c.asOf && <div className="adc-card-sub">As of {asOfText(c.asOf)}</div>}
          </Link>
        );
      })}
    </div>
  );
}

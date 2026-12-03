import type { ConvArtifact, ConvMessage } from "@/lib/agents/conversationModel";
import type { ChatExchange } from "@/components/adonis/chat/exchanges";
import { formatEuros, type TodayCounts } from "./todayModel";

export type BriefTone = "accent" | "warning" | "neutral";

export interface MorningBriefCard {
  id: "leads" | "drafts" | "momentum" | "schedule";
  eyebrow: string;
  title: string;
  metric: string;
  subtitle: string;
  tone: BriefTone;
  prompt: string;
  /** Optional secondary link to open the underlying workspace directly. */
  href?: string;
  hrefLabel?: string;
}

/**
 * Turns `/api/adonis/today` counts into 3 actionable Morning Brief cards for
 * the `/adonis` opening screen. Pure, so the wording and prompt targeting are
 * tested without React or a database.
 */
export function buildMorningBrief(
  today: TodayCounts,
  businessName: string,
): MorningBriefCard[] {
  const biz = businessName.trim();
  const leadsCount = today.leadsWaiting;
  const draftsCount = today.draftsToApprove;

  const leadsCard: MorningBriefCard =
    leadsCount > 0
      ? {
          id: "leads",
          eyebrow: "Lead response",
          title: leadsCount === 1 ? "1 lead waiting" : `${leadsCount} leads waiting`,
          metric: String(leadsCount),
          subtitle: "Draft prioritised replies for the hottest enquiries first.",
          tone: "accent",
          prompt: `Review the ${leadsCount} ${leadsCount === 1 ? "lead" : "leads"} waiting for a reply and draft the highest-priority responses first.`,
          href: "/communication",
          hrefLabel: "Inbox",
        }
      : {
          id: "leads",
          eyebrow: "Lead response",
          title: "Inbox up to date",
          metric: "0",
          subtitle: "No leads waiting right now. Check quiet enquiries to nudge.",
          tone: "neutral",
          prompt: "Check recent enquiries that went quiet and suggest any warm follow-ups.",
          href: "/leads",
          hrefLabel: "Leads",
        };

  const draftsCard: MorningBriefCard =
    draftsCount > 0
      ? {
          id: "drafts",
          eyebrow: "Drafts queue",
          title: draftsCount === 1 ? "1 draft ready" : `${draftsCount} drafts ready`,
          metric: String(draftsCount),
          subtitle: "Review suggested replies waiting for your sign-off.",
          tone: "warning",
          prompt: `Review the ${draftsCount} AI ${draftsCount === 1 ? "draft" : "drafts"} waiting for approval and summarize what is ready to send.`,
          href: "/communication",
          hrefLabel: "Review",
        }
      : {
          id: "drafts",
          eyebrow: "Drafts queue",
          title: "No drafts waiting",
          metric: "0",
          subtitle: "Ask Adonis to follow up recent no-shows or quiet clients.",
          tone: "neutral",
          prompt: "Surface recent no-shows or clients who haven't visited in 30 days and draft warm check-ins.",
        };

  const thirdCard: MorningBriefCard =
    today.salesCents !== null
      ? {
          id: "momentum",
          eyebrow: "This week",
          title: "Online sales & slots",
          metric: formatEuros(today.salesCents),
          subtitle:
            (today.salesCount ?? 0) === 1
              ? "1 online sale since Monday. Check open slots & ad pacing."
              : `${today.salesCount ?? 0} online sales since Monday. Check open slots & ad pacing.`,
          tone: "neutral",
          prompt: `Summarize this week's sales, bookings, and open slots for tomorrow${biz ? ` at ${biz}` : ""}.`,
          href: "/reports",
          hrefLabel: "Reports",
        }
      : {
          id: "schedule",
          eyebrow: "Today's floor",
          title: "Schedule & open slots",
          metric: "Today",
          subtitle: "Check today's bookings, no-shows, and gaps to fill.",
          tone: "neutral",
          prompt: "Show today's schedule, recent no-shows, and any open slots we should fill.",
          href: "/dashboard",
          hrefLabel: "Home",
        };

  return [leadsCard, draftsCard, thirdCard];
}

export interface CockpitApprovalItem {
  exchangeKey: string;
  question: string;
  messageIndex: number;
  pending: NonNullable<ConvMessage["pending"]>;
}

export interface CockpitPanelState {
  openApprovals: CockpitApprovalItem[];
  latestArtifacts: ConvArtifact[];
  hasContent: boolean;
}

/**
 * Collects open approval proposals from the latest exchange only (earlier
 * turns were superseded once the operator moved the chat forward) plus the
 * latest exchange's artifacts for the desktop Split-Pane rail beside `/adonis`.
 */
export function collectCockpitPanel(
  exchanges: ChatExchange[],
  hasCampaignChecklist = false,
): CockpitPanelState {
  const latest = exchanges[exchanges.length - 1];
  const openApprovals: CockpitApprovalItem[] = [];
  if (latest) {
    for (const r of latest.replies) {
      const status = r.message.pending?.status;
      if (r.message.pending && (status === "awaiting" || status === "approving")) {
        openApprovals.push({
          exchangeKey: latest.key,
          question: latest.question,
          messageIndex: r.index,
          pending: r.message.pending,
        });
      }
    }
  }

  const latestArtifacts = latest ? latest.artifacts : [];
  const hasContent = openApprovals.length > 0 || latestArtifacts.length > 0 || hasCampaignChecklist;

  return { openApprovals, latestArtifacts, hasContent };
}

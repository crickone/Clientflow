import Link from "next/link";
import { ArrowUpRight, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ClientSearch } from "@/components/clients/ClientSearch";
import { ClientsToolbar } from "@/components/clients/ClientsToolbar";
import { DirectoryFacets, FilterTabs, SortableColumnHead } from "@/components/clients/FilterTabs";
import { PeopleTabs } from "@/components/clients/PeopleTabs";
import { listClients } from "@/lib/queries";
import { dublinDay } from "@/lib/cashModel";
import { activeClientIds, activityCutoff } from "@/lib/clientVisits";
import { allClientIds, directoryFacts } from "@/lib/clients/directory";
import { buildCheckInPrompt, computeClientChurnMap } from "@/lib/retention/clientChurn";
import type { ChurnRiskAssessment } from "@/lib/retention/outcomeAndChurn";
import {
  NO_FACTS,
  countDirectoryFacets,
  directoryLabels,
  endsText,
  filterByActivity,
  filterByFacets,
  lastText,
  leftText,
  nextText,
  parseBookingFilter,
  parseDirectoryFilter,
  parseDirectorySort,
  parsePlanFilter,
  parseSortDir,
  phoneLastLine,
  phonePlanText,
  sortDirectoryRows,
  type DirectoryLabels,
  type DirectoryPlan,
  type DirectoryVisit,
} from "@/lib/clients/directoryModel";
import { getCurrentMembership } from "@/lib/auth";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{
    q?: string;
    filter?: string;
    plan?: string;
    planName?: string;
    booking?: string;
    sort?: string;
    dir?: string;
  }>;
}

/**
 * Members (Clients in a clinic): one table, Member / Membership / Last
 * attended / Next booking. The facts come from lib/clients/directory in a
 * fixed number of queries; contact details and treatments live on each
 * person's own page. On a phone each person is two lines.
 */
export default async function ClientsPage(props: Props) {
  const searchParams = await props.searchParams;
  const venue = getVenueType();
  const vocab = getVocab(venue);
  const labels = directoryLabels(venue, vocab);
  const filter = parseDirectoryFilter(searchParams.filter);
  const planFilter = parsePlanFilter(searchParams.plan);
  const planNameFilter = (searchParams.planName ?? "").trim();
  const bookingFilter = parseBookingFilter(searchParams.booking);
  const sortKey = parseDirectorySort(searchParams.sort);
  const q = searchParams.q ?? "";

  const nowMs = Date.now();
  const today = dublinDay(nowMs);
  // Active = the shared activity rule (lib/clientVisits); Lapsed is everyone else.
  const activeIds = activeClientIds(activityCutoff(nowMs));
  const everyone = allClientIds();
  const activeCount = everyone.filter((id) => activeIds.has(id)).length;
  const lapsedCount = everyone.length - activeCount;

  const facts = everyone.length ? directoryFacts(nowMs) : new Map();
  const churnMap = everyone.length ? computeClientChurnMap(everyone, facts, nowMs) : new Map<number, ChurnRiskAssessment>();
  const riskScores = new Map<number, number>();
  // Flag active or plan-holding members scoring medium or high churn risk.
  const atRiskIds = new Set<number>();
  let totalWithPlan = 0;
  for (const id of everyone) {
    if (facts.get(id)?.plan) totalWithPlan++;
    const r = churnMap.get(id);
    const tracked = activeIds.has(id) || Boolean(facts.get(id)?.plan);
    if (r && tracked) {
      riskScores.set(id, r.score);
      if (r.band === "high" || r.band === "medium") {
        atRiskIds.add(id);
      }
    } else {
      riskScores.set(id, 0);
    }
  }
  const atRiskCount = atRiskIds.size;

  const activitySlice = filterByActivity(await listClients({ q }), activeIds, filter, atRiskIds);
  const facetCounts = countDirectoryFacets(activitySlice, facts);
  const filtered = filterByFacets(activitySlice, facts, {
    plan: planFilter,
    planName: planNameFilter || null,
    booking: bookingFilter,
  });

  const list = sortKey
    ? sortDirectoryRows(filtered, facts, riskScores, sortKey, parseSortDir(searchParams.dir, sortKey))
    : filter === "at-risk"
      ? sortDirectoryRows(filtered, facts, riskScores, "risk", "desc")
      : filtered;
  const hasNarrowingFilter =
    Boolean(q) || planFilter !== "all" || Boolean(planNameFilter) || bookingFilter !== "all";
  const addLabel = `Add ${vocab.member.toLowerCase()}`;
  const isAdmin = getCurrentMembership()?.role === "admin";

  return (
    <div className="workspace-tabs-wrap">
      <PeopleTabs membersLabel={vocab.members} />
      <div className="app-page">
      <header className="dash-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="dash-title">{vocab.members}</h1>
          {everyone.length > 0 && (
            <div className="dash-date dash-date--under mdir-count">
              {activeCount} active
              {totalWithPlan > 0 ? <> &middot; {totalWithPlan} with {vocab.plan.toLowerCase()}</> : null}
              {atRiskCount > 0 ? <> &middot; {atRiskCount} at risk</> : null}
              {" "}&middot; {lapsedCount} lapsed
            </div>
          )}
        </div>
        <ClientsToolbar addLabel={addLabel} isAdmin={isAdmin} />
      </header>

      <div className="mdir-bar">
        <ClientSearch />
        <FilterTabs
          atRiskCount={atRiskCount}
          counts={{
            active: activeCount,
            atRisk: atRiskCount,
            lapsed: lapsedCount,
            all: everyone.length,
          }}
        />
      </div>

      {everyone.length > 0 && (
        <DirectoryFacets
          planSingular={vocab.plan}
          planPlural={vocab.plans}
          counts={facetCounts}
          shownCount={list.length}
          sliceTotal={activitySlice.length}
        />
      )}

      {list.length === 0 ? (
        <EmptyState
          icon={<Users size={32} strokeWidth={1.4} />}
          title={
            hasNarrowingFilter
              ? `No matching ${vocab.members.toLowerCase()}`
              : filter === "at-risk"
                ? `No at-risk ${vocab.members.toLowerCase()}`
                : filter !== "all" && everyone.length > 0
                  ? `No ${filter} ${vocab.members.toLowerCase()}`
                  : `No ${vocab.members.toLowerCase()} yet`
          }
          message={
            hasNarrowingFilter
              ? "Try clearing one of the active filters or searching a different name."
              : filter === "at-risk"
                ? "Everyone with an active plan or recent visit is keeping steady cadence."
                : filter !== "all" && everyone.length > 0
                  ? "Try another filter."
                  : `Add your first ${vocab.member.toLowerCase()} to start tracking sessions.`
          }
          action={
            hasNarrowingFilter ? (
              <Link href={filter === "all" ? "/clients" : `/clients?filter=${filter}`}>
                <Button variant="secondary">Clear filters</Button>
              </Link>
            ) : (
              everyone.length === 0 && (
                <Link href="/clients/new">
                  <Button>
                    <Plus size={15} />
                    {addLabel}
                  </Button>
                </Link>
              )
            )
          }
        />
      ) : (
        <div className="dt-wrap mdir">
          <table className="dt mdir-table">
            <thead>
              <tr>
                <th><SortableColumnHead sortKey="name" label={labels.person} /></th>
                <th><SortableColumnHead sortKey="plan" label={labels.plan} /></th>
                <th><SortableColumnHead sortKey="last" label={labels.last} /></th>
                <th><SortableColumnHead sortKey="next" label={labels.next} /></th>
                <th><SortableColumnHead sortKey="risk" label="Retention" /></th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const f = facts.get(c.id) ?? NO_FACTS;
                const risk = churnMap.get(c.id) ?? null;
                const tracked = activeIds.has(c.id) || Boolean(f.plan);
                const cleanLast = c.lastName && !/^[-—–]+$/.test(c.lastName.trim()) ? c.lastName.trim() : "";
                const name = `${c.firstName ?? ""} ${cleanLast}`.trim() || "No name";
                const showCheckIn = Boolean(tracked && risk && (risk.band === "high" || risk.band === "medium"));
                const checkInHref = risk
                  ? `/adonis?prompt=${encodeURIComponent(buildCheckInPrompt(name, risk))}`
                  : "/adonis";
                return (
                  <tr key={c.id}>
                    <td className="mdir-who">
                      <Link href={`/clients/${c.id}`} className="mdir-name">
                        {name}
                      </Link>
                      <span className="mdir-phone-plan">{phonePlanText(f.plan, today, labels)}</span>
                      <span className="mdir-phone-last">{phoneLastLine(f.last, today, labels)}</span>
                    </td>
                    <td>
                      <PlanCell plan={f.plan} today={today} labels={labels} />
                    </td>
                    <td>
                      <VisitCell visit={f.last} text={f.last ? lastText(f.last, today) : labels.never} />
                    </td>
                    <td>
                      <VisitCell visit={f.next} text={f.next ? nextText(f.next, today) : labels.noneBooked} />
                    </td>
                    <td>
                      <RetentionCell
                        risk={tracked ? risk : null}
                        isUpcomingFirstVisit={!f.last && Boolean(f.next)}
                        isTracked={tracked}
                        checkInHref={showCheckIn ? checkInHref : null}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  );
}

function RetentionCell({
  risk,
  isUpcomingFirstVisit,
  isTracked,
  checkInHref,
}: {
  risk: ChurnRiskAssessment | null;
  isUpcomingFirstVisit: boolean;
  isTracked: boolean;
  checkInHref: string | null;
}) {
  if (isUpcomingFirstVisit && (!risk || risk.band === "low")) {
    return <span className="mdir-risk-ok">Upcoming</span>;
  }
  if (!isTracked) {
    return <span className="mdir-risk-ok">-</span>;
  }
  if (!risk || risk.band === "low") {
    return <span className="mdir-risk-ok">Steady</span>;
  }
  const label = risk.band === "high" ? "High risk" : "Watch";
  const topSignal = risk.signals[0] ?? null;
  return (
    <div className="mdir-risk-cell">
      <div className="mdir-risk-top">
        <span className={`mdir-risk-pill mdir-risk-pill--${risk.band}`} title={topSignal ?? undefined}>
          <i aria-hidden />
          {label} &middot; {risk.score}
        </span>
        {checkInHref && (
          <Link href={checkInHref} className="mdir-risk-act" title={topSignal ? `${topSignal}. Draft check-in with Adonis` : "Draft check-in with Adonis"}>
            Check in
            <ArrowUpRight size={12} strokeWidth={2} aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

function PlanCell({ plan, today, labels }: { plan: DirectoryPlan | null; today: string; labels: DirectoryLabels }) {
  if (!plan) {
    return (
      <span className="mdir-plan mdir-plan--none">
        <i aria-hidden />
        {labels.noPlan}
      </span>
    );
  }
  const ends = endsText(plan, today);
  const left = leftText(plan);
  return (
    <div className="dt-cell">
      <span className={`mdir-plan mdir-plan--${plan.state}`}>
        <i aria-hidden />
        {plan.name}
      </span>
      {(ends || left) && (
        <span className="dt-meta">
          {ends && <span>{ends}</span>}
          {left && <span>{left}</span>}
        </span>
      )}
    </div>
  );
}

function VisitCell({ visit, text }: { visit: DirectoryVisit | null; text: string }) {
  if (!visit) return <span className="dt-muted">{text}</span>;
  return (
    <div className="dt-cell">
      <span className="dt-nowrap">{text}</span>
      {visit.name && <span className="dt-meta" title={visit.name}>{visit.name}</span>}
    </div>
  );
}

import Link from "next/link";
import { Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ClientSearch } from "@/components/clients/ClientSearch";
import { ClientsToolbar } from "@/components/clients/ClientsToolbar";
import { FilterTabs } from "@/components/clients/FilterTabs";
import { listClients } from "@/lib/queries";
import { dublinDay } from "@/lib/cashModel";
import { activeClientIds, activityCutoff } from "@/lib/clientVisits";
import { allClientIds, directoryFacts } from "@/lib/clients/directory";
import {
  NO_FACTS,
  directoryLabels,
  endsText,
  filterByActivity,
  lastText,
  leftText,
  nextText,
  parseDirectoryFilter,
  phoneLastLine,
  phonePlanText,
  type DirectoryLabels,
  type DirectoryPlan,
  type DirectoryVisit,
} from "@/lib/clients/directoryModel";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ q?: string; filter?: string }>;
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
  const q = searchParams.q ?? "";

  const nowMs = Date.now();
  const today = dublinDay(nowMs);
  // Active = the shared activity rule (lib/clientVisits); Lapsed is everyone else.
  const activeIds = activeClientIds(activityCutoff(nowMs));
  const everyone = allClientIds();
  const activeCount = everyone.filter((id) => activeIds.has(id)).length;
  const lapsedCount = everyone.length - activeCount;

  const list = filterByActivity(await listClients({ q }), activeIds, filter);
  const facts = list.length ? directoryFacts(nowMs) : new Map();
  const addLabel = `Add ${vocab.member.toLowerCase()}`;

  return (
    <div className="app-page">
      <header className="dash-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="dash-title">{vocab.members}</h1>
          {everyone.length > 0 && (
            <div className="dash-date dash-date--under mdir-count">
              {activeCount} active &middot; {lapsedCount} lapsed
            </div>
          )}
        </div>
        <ClientsToolbar addLabel={addLabel} />
      </header>

      <div className="mdir-bar">
        <ClientSearch />
        <FilterTabs />
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon={<Users size={32} strokeWidth={1.4} />}
          title={q ? "No matches" : filter !== "all" && everyone.length > 0 ? `No ${filter} ${vocab.members.toLowerCase()}` : `No ${vocab.members.toLowerCase()} yet`}
          message={
            q
              ? "Try a different search term."
              : filter !== "all" && everyone.length > 0
                ? "Try another filter."
                : `Add your first ${vocab.member.toLowerCase()} to start tracking sessions.`
          }
          action={
            !q && everyone.length === 0 && (
              <Link href="/clients/new">
                <Button>
                  <Plus size={15} />
                  {addLabel}
                </Button>
              </Link>
            )
          }
        />
      ) : (
        <div className="dt-wrap mdir">
          <table className="dt mdir-table">
            <thead>
              <tr>
                <th>{labels.person}</th>
                <th>{labels.plan}</th>
                <th>{labels.last}</th>
                <th>{labels.next}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const f = facts.get(c.id) ?? NO_FACTS;
                const name = `${c.firstName} ${c.lastName ?? ""}`.trim() || "No name";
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
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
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
      {visit.name && <span className="dt-meta">{visit.name}</span>}
    </div>
  );
}

"use client";

import "./chat.css";
import type { ReactNode } from "react";

import { AdonisMark } from "@/components/ui/AdonisMark";
import type { CockpitPanelState } from "@/lib/adonis/briefModel";
import { ApprovalCard } from "./ApprovalCard";
import type { ExchangeActions } from "./Exchange";
import { ResultCards } from "./ResultCards";

export interface ProposalQueuePanelProps {
  panel: CockpitPanelState;
  campaign: ReactNode;
  busy: boolean;
  canApprove: boolean;
  actions: ExchangeActions;
}

/**
 * Desktop Split-Pane Proposal & Preview rail beside the /adonis chat thread.
 * Surfaces pending write approvals, active campaign checklists, and latest
 * artifacts in one calm queue without forcing operators to scroll the thread.
 */
export function ProposalQueuePanel({
  panel,
  campaign,
  busy,
  canApprove,
  actions,
}: ProposalQueuePanelProps) {
  const waitingCount = panel.openApprovals.length;

  return (
    <aside className="ax-rail" aria-label="Action and preview queue">
      <div className="ax-rail-head">
        <div className="ax-rail-brand">
          <AdonisMark size={16} pulse={waitingCount > 0} />
          <span>{waitingCount > 0 ? "Action & preview queue" : "Created & ready"}</span>
        </div>
        <span className="ax-rail-pill tabular" data-waiting={waitingCount > 0 ? "true" : "false"}>
          {waitingCount > 0
            ? `${waitingCount} awaiting OK`
            : `${panel.latestArtifacts.length + (campaign ? 1 : 0)} ready`}
        </span>
      </div>

      <div className="ax-rail-body">
        {panel.openApprovals.map((item) => (
          <div key={`rail-appr-${item.messageIndex}`} className="ax-rail-block">
            {item.question ? <div className="ax-rail-context">{item.question}</div> : null}
            <ApprovalCard
              pending={item.pending}
              busy={busy}
              canApprove={canApprove}
              onApprove={() => actions.onApprove(item.messageIndex)}
              onApproveAll={() => actions.onApproveAll(item.messageIndex)}
              onCancel={() => actions.onCancel(item.messageIndex)}
              onChange={(tweak) => actions.onChange(item.messageIndex, tweak)}
            />
          </div>
        ))}

        {(panel.latestArtifacts.length > 0 || campaign) && (
          <div className="ax-rail-block">
            {waitingCount > 0 && <div className="ax-rail-k">Created &amp; ready</div>}
            <ResultCards artifacts={panel.latestArtifacts} campaign={campaign} />
          </div>
        )}
      </div>
    </aside>
  );
}

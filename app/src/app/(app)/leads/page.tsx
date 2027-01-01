import { PipelineBoard } from "@/components/pipeline/PipelineBoard";
import { listLeadsForBoard } from "@/lib/leads";
import { listStages } from "@/lib/pipeline/stageRepo";
import { defaultPipelineId, listPipelines } from "@/lib/pipeline/pipelineRepo";
import { getCurrentMembership } from "@/lib/auth";
import { leadFiguresSince } from "@/lib/firstContact";

export const dynamic = "force-dynamic";

export default async function LeadsPage(props: { searchParams?: Promise<{ pipeline?: string }> }) {
  const searchParams = await props.searchParams;
  // One board per campaign: `?pipeline=<id>` picks the board, the default
  // board when absent or unknown. Leads and stages are both read for THAT
  // board only, so a campaign's sign-ups never mix into the main funnel.
  const pipelines = listPipelines();
  const requested = Number(searchParams?.pipeline);
  const activePipelineId = pipelines.some((p) => p.id === requested) ? requested : defaultPipelineId();
  const figuresSince = leadFiguresSince();
  const leads = listLeadsForBoard(activePipelineId);
  const stages = listStages(activePipelineId);
  // Only admins get the "Manage stages" and "Import" affordances on the board
  // (the underlying actions are admin-guarded server-side too).
  const canManageStages = getCurrentMembership()?.role === "admin";

  return (
    <div className="leads-shell">
      <PipelineBoard
        leads={leads}
        stages={stages}
        canManageStages={canManageStages}
        pipelines={pipelines}
        activePipelineId={activePipelineId}
        figuresSince={figuresSince}
      />
    </div>
  );
}

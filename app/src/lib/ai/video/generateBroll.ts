import "server-only";

import { getCurrentTenant } from "@/lib/db/tenant";
import {
  executeBrollGenerationJob,
  quoteBrollJob,
  startBrollGenerationJobs,
  type BrollJobInput,
  type VideoJobOptions,
} from "./jobs";

/**
 * Detached launcher for a single AI b-roll generation job.
 *
 * Delegates through the unified generative video job module (`./jobs`), which
 * owns cap enforcement, provider routing, asset state transitions, and flat
 * metering. Never throws to the caller.
 */
export function runBrollGeneration(
  input: BrollJobInput,
  opts?: VideoJobOptions,
): void {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  void executeBrollGenerationJob(input, { ...opts, tenantId });
}

export { executeBrollGenerationJob, quoteBrollJob, startBrollGenerationJobs };
export type { BrollJobInput };

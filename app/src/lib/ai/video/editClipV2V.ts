import "server-only";

import { getCurrentTenant } from "@/lib/db/tenant";
import {
  clampV2vSlice,
  estimateV2vCostCents,
  executeV2VJob,
  quoteV2VJob,
  resolveV2vProvider,
  startV2VJob,
  v2vProviderConfigured,
  type ResolvedV2VProvider,
  type V2VJobInput,
  type V2VProvider,
  type VideoJobOptions,
} from "./jobs";

export type V2VEditInput = V2VJobInput;

/**
 * Detached launcher for a single non-destructive generative video-to-video
 * edit job.
 *
 * Delegates through the unified generative video job module (`./jobs`), which
 * shares `transposeFor` and `runFfmpeg` from `@/lib/video/ffmpeg`, enforces
 * the AI spend cap, transitions the output asset row, meters flat spend, and
 * cleans up staged temporary clips in `finally`. Never throws to the caller.
 */
export function runVideoToVideoEdit(
  input: V2VEditInput,
  opts?: VideoJobOptions,
): void {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  void executeV2VJob(input, { ...opts, tenantId });
}

export {
  clampV2vSlice,
  estimateV2vCostCents,
  executeV2VJob,
  quoteV2VJob,
  resolveV2vProvider,
  startV2VJob,
  v2vProviderConfigured,
};
export type { ResolvedV2VProvider, V2VProvider };

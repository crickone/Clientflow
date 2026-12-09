/**
 * Compatibility re-exports for the unified pure campaign performance math
 * consolidated in `./scoreboard` (and orchestrated server-side in `./results`).
 */
export {
  campaignPageViews,
  computeCampaignPerformance,
  computePanelMetrics,
  type CampaignMetrics,
  type CampaignPerformance,
  type CampaignPerformanceInput,
  type PanelMetricsDerived,
  type PanelMetricsInput,
} from "./scoreboard";

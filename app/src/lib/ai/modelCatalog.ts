/**
 * Client-safe model catalog & thinking-effort re-exports, derived from
 * `@/lib/ai/modelRegistry`. Adding or retiring a model is a single edit in
 * `modelRegistry.ts`.
 */
export {
  DEFAULT_THINKING_EFFORT,
  MODEL_CATALOG,
  THINKING_EFFORT_OPTIONS,
  effortLabel,
  isCatalogModel,
  isThinkingEffort,
  modelLabel,
  normalizeThinkingEffort,
  supportsThinkingEffort,
  type ModelChoice,
  type ThinkingEffort,
  type ThinkingEffortOption,
} from "./modelRegistry";

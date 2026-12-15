/**
 * Client-safe model catalog re-exports, derived from `@/lib/ai/modelRegistry`.
 * Adding or retiring a model is a single edit in `modelRegistry.ts`.
 */
export {
  MODEL_CATALOG,
  isCatalogModel,
  modelLabel,
  type ModelChoice,
} from "./modelRegistry";

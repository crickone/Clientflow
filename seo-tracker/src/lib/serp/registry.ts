import { createDataForSeoProvider } from "./dataforseo";
import { createDemoProvider } from "./demo";
import { createSerperProvider } from "./serper";
import { SerpProviderError, type ProviderId, type SerpProvider } from "./types";

export interface ResolvedProviderInfo {
  provider: SerpProvider;
  effectiveMode: ProviderId;
  configuredSetting: string;
  configuredProviders: Record<ProviderId, boolean>;
}

function isProviderId(value: string | undefined): value is ProviderId {
  return value === "dataforseo" || value === "serper" || value === "demo";
}

export function resolveActiveProvider(
  settings: Record<string, string> = {},
): ResolvedProviderInfo {
  const serperUnitCost = Number(settings.serper_unit_cost_usd || "0.001");
  const dataforseo = createDataForSeoProvider();
  const serper = createSerperProvider({
    unitCostUsd: Number.isFinite(serperUnitCost) && serperUnitCost > 0 ? serperUnitCost : 0.001,
  });
  const demo = createDemoProvider();

  const providers: Record<ProviderId, SerpProvider> = {
    dataforseo,
    serper,
    demo,
  };

  const configuredProviders: Record<ProviderId, boolean> = {
    dataforseo: dataforseo.isConfigured(),
    serper: serper.isConfigured(),
    demo: true,
  };

  const settingPref = (settings.serp_provider || "auto").trim().toLowerCase();
  const envPref = (process.env.SEO_SERP_PROVIDER || "auto").trim().toLowerCase();

  let chosen: ProviderId;
  if (isProviderId(settingPref)) {
    chosen = settingPref;
  } else if (isProviderId(envPref)) {
    chosen = envPref;
  } else if (configuredProviders.dataforseo) {
    chosen = "dataforseo";
  } else if (configuredProviders.serper) {
    chosen = "serper";
  } else {
    chosen = "demo";
  }

  return {
    provider: providers[chosen],
    effectiveMode: chosen,
    configuredSetting: settingPref,
    configuredProviders,
  };
}

export function getProviderById(
  id: ProviderId,
  settings: Record<string, string> = {},
): SerpProvider {
  if (id === "dataforseo") return createDataForSeoProvider();
  if (id === "serper") {
    const unitCost = Number(settings.serper_unit_cost_usd || "0.001");
    return createSerperProvider({
      unitCostUsd: Number.isFinite(unitCost) && unitCost > 0 ? unitCost : 0.001,
    });
  }
  if (id === "demo") return createDemoProvider();
  throw new SerpProviderError(`Unknown SERP provider: ${String(id)}`, {
    code: "UNCONFIGURED",
  });
}

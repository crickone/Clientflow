/**
 * Pure URL builder for drilling down from any Sales dashboard card or chart
 * row into `/dashboard/sales`, preserving the active date range, dashboard tab,
 * view focus, and slice filters.
 */
import type {
  SaleCategory,
  SalePaymentRail,
  SalePaymentType,
  SalesDrillView,
} from "./metrics/salesLedger";
import type { ResolvedRange } from "./range";
import type { WidgetCtx } from "./types";

export interface SalesDrillHrefOptions {
  range: Pick<ResolvedRange, "key" | "fromIso" | "toIso">;
  tab?: number | string | null;
  view?: SalesDrillView | null;
  category?: SaleCategory | null;
  method?: SalePaymentRail | null;
  type?: SalePaymentType | null;
  item?: string | null;
}

export function buildSalesDrillHref(opts: SalesDrillHrefOptions): string {
  const sp = new URLSearchParams();
  sp.set("range", opts.range.key);
  if (opts.range.key === "custom") {
    sp.set("from", opts.range.fromIso);
    sp.set("to", opts.range.toIso);
  }
  if (opts.view && opts.view !== "all") sp.set("view", opts.view);
  if (opts.category) sp.set("category", opts.category);
  if (opts.method) sp.set("method", opts.method);
  if (opts.type) sp.set("type", opts.type);
  if (opts.item?.trim()) sp.set("item", opts.item.trim());
  const tabStr =
    typeof opts.tab === "number"
      ? opts.tab > 0
        ? String(opts.tab)
        : ""
      : typeof opts.tab === "string" && /^\d+$/.test(opts.tab) && Number(opts.tab) > 0
        ? opts.tab
        : "";
  if (tabStr) sp.set("tab", tabStr);
  return `/dashboard/sales?${sp.toString()}`;
}

/** Tile-level href builder compatible with `WidgetImpl.href`. */
export function salesHref(
  opts: Omit<SalesDrillHrefOptions, "range" | "tab"> = {},
): (ctx: WidgetCtx) => string {
  return (ctx) => buildSalesDrillHref({ ...opts, range: ctx.range });
}

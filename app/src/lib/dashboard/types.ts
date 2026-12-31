import type { ReactNode } from "react";
import type { RangeKey, ResolvedRange, StoredRangeKey } from "./range";
import type { getVocab } from "@/lib/vocabulary";

export type WidgetSize = "S" | "M" | "L" | "XL";
export const SIZE_SPAN: Record<WidgetSize, number> = { S: 1, M: 2, L: 3, XL: 4 };
export const SIZE_ORDER: readonly WidgetSize[] = ["S", "M", "L", "XL"];

export type Domain =
  | "overview"
  | "orders"
  | "sales"
  | "marketing"
  | "email"
  | "communication"
  | "frontdesk"
  | "classes"
  | "finance"
  | "vouchers"
  | "content"
  | "website"
  | "competitors"
  | "social"
  | "google"
  | "ai";

export const DOMAIN_LABELS: Record<Domain, string> = {
  overview: "Overview",
  orders: "Sales",
  sales: "Leads & Pipeline",
  marketing: "Marketing",
  email: "Email",
  communication: "Communication",
  frontdesk: "Front desk",
  classes: "Classes",
  finance: "Finance",
  vouchers: "Gift Vouchers",
  content: "Content Studio",
  website: "Website",
  competitors: "Competitors",
  social: "Social Media",
  google: "Google",
  ai: "AI & Usage",
};

/** Something a tenant must have set up before a widget can show data. */
export type Requirement = "site" | "sendingDomain" | "competitors" | "social" | "google" | "searchConsole" | "analytics";
export type { RecorderKey } from "@/lib/recorders/started";
import type { RecorderKey } from "@/lib/recorders/started";

export type Sensitivity = "general" | "financial" | "spend";
export type Venue = "clinic" | "gym";
/** tab = follows the tab range; pinned = always `pinnedRange`; none = not time-based. */
export type RangeMode = "tab" | "pinned" | "none";

export interface WidgetMeta {
  key: string;
  title: string;
  description: string;
  domain: Domain;
  sizes: readonly WidgetSize[];
  defaultSize: WidgetSize;
  venues: readonly Venue[];
  sensitivity: Sensitivity;
  rangeMode: RangeMode;
  pinnedRange?: StoredRangeKey;
  /** Unmet requirement renders a call-to-action instead of loading the widget. */
  requires?: readonly Requirement[];
  /** Event recorder backing this widget; drives the "Collecting since" note. */
  recorder?: RecorderKey;
  /**
   * Drawn without a card: the widget renders its own heading and sits on
   * hairline dividers (the gym Dashboard's top blocks). Edit mode still
   * shows the usual tile so it can be moved, resized and removed.
   */
  bare?: boolean;
}

/** One widget as saved on a tab. */
export interface WidgetRef {
  key: string;
  size: WidgetSize;
  /** Per-widget override of the tab range (only for rangeMode "tab"). */
  range?: StoredRangeKey;
}

export interface WidgetCtx {
  venue: Venue;
  vocab: ReturnType<typeof getVocab>;
  range: ResolvedRange;
  previous: ResolvedRange;
  now: Date;
  tenantId: number;
  /** Active dashboard tab index so per-row drill-down links return to the same tab. */
  tabIndex?: number;
  /** When the given recorder started collecting for this tenant, or null. */
  recorderStart: (key: RecorderKey) => Date | null;
  /** Per-request memo shared by every widget on the page. */
  cache: Map<string, Promise<unknown>>;
  /**
   * Whether the viewer may see another widget (role + visibility settings).
   * A widget that combines figures uses it to leave out one the viewer may
   * not see. Missing means no: hide it.
   */
  canSeeKey?: (key: string) => boolean;
}

export interface WidgetImpl<T = unknown> {
  /** Title override that needs tenant vocabulary; falls back to meta.title. */
  label?: (ctx: WidgetCtx) => string;
  /** Click-through for the tile: a fixed page, or one built from the tile's range. */
  href?: string | ((ctx: WidgetCtx) => string);
  load(ctx: WidgetCtx): Promise<T>;
  render(data: T, ctx: WidgetCtx): ReactNode;
}

export type { RangeKey };

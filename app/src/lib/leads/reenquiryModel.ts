/**
 * Someone who is already a lead enquires again (a lead-ad form, a website
 * form, an online purchase, an unfinished checkout). Their card is reused,
 * never doubled. This decides where the card goes.
 *
 * Moved to the entry column of the new enquiry's board when the card is not
 * being worked:
 *   - Lost, or Lapsed (written off, or gone quiet for 90 days);
 *   - Long-term nurture or Message undelivered (follow-up columns where flows
 *     park leads nobody is working);
 *   - the GoHighLevel import's Holding column;
 *   - Sale or Repeat customer, when the new enquiry is for a campaign (a
 *     customer answering a new offer is a new sale to work);
 *   - or on another board than the one the new enquiry asked for.
 * Otherwise the card is open and stays where it is; the enquiry is logged.
 *
 * Pure: no DB.
 */
import type { FollowUpKey } from "@/lib/pipeline/followUpColumns";
import { WON_ROLES, type StageRole } from "@/lib/pipeline/roles";

/** Follow-up columns that hold leads nobody is working. */
const PARKED_FOLLOW_UPS: ReadonlySet<FollowUpKey> = new Set<FollowUpKey>(["nurture", "undelivered"]);
const CLOSED_ROLES: ReadonlySet<StageRole> = new Set<StageRole>(["lost", "lapsed"]);

export interface ReenquiryStage {
  role: StageRole | null;
  systemKey?: FollowUpKey | null;
  name: string;
}

/** True when the column holds leads that are not being worked. */
export function isParkedColumn(stage: ReenquiryStage, opts: { forCampaign: boolean }): boolean {
  if (stage.role && CLOSED_ROLES.has(stage.role)) return true;
  if (stage.role && WON_ROLES.has(stage.role)) return opts.forCampaign;
  if (stage.systemKey && PARKED_FOLLOW_UPS.has(stage.systemKey)) return true;
  // The GoHighLevel import's Holding column (lib/ghlImport/apply.ts ensureHoldingColumn).
  return stage.role == null && stage.systemKey == null && stage.name.trim().toLowerCase() === "holding";
}

export type ReenquiryMove = "move" | "stay";

/**
 * Where a reused card goes. `stage` is its current column (null when it has
 * none). `otherBoard` is true when the new enquiry asked for a board and the
 * card is on a different one.
 */
export function reenquiryMove(input: { stage: ReenquiryStage | null; otherBoard: boolean; forCampaign: boolean }): ReenquiryMove {
  if (input.otherBoard) return "move";
  if (!input.stage) return "move";
  return isParkedColumn(input.stage, { forCampaign: input.forCampaign }) ? "move" : "stay";
}

const SOURCE_LABEL: Record<string, string> = {
  facebook: "a Facebook lead form",
  meta: "a Facebook lead form",
  website: "the website",
  "website-demo": "the website demo form",
  landing: "a campaign page",
  form: "a form",
  offer: "an online purchase",
  checkout: "an unfinished checkout",
  manual: "staff",
  email: "email",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  gohighlevel: "GoHighLevel",
};

/** "a Facebook lead form", "the website": for "Enquired again via ...". */
export function enquirySourceLabel(source: string | null | undefined): string {
  const s = (source ?? "").trim().toLowerCase();
  return SOURCE_LABEL[s] ?? (s || "an enquiry");
}

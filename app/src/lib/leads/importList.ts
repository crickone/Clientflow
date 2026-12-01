import "server-only";

import { asc } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { importPlacement, importedEnquiry } from "@/lib/leads/intake";
import { cleanLeadMapping, importNotes, leadRowDate, mapLeadRow, validateLeadRow, type LeadColumnMapping } from "@/lib/leadImport";
import { MAX_IMPORT_ROWS, parseCsv } from "@/lib/memberImport";
import { notify } from "@/lib/notifications/notify";
import { clientIndex } from "@/lib/people/clients";
import { personIndex } from "@/lib/people/samePersonModel";
import { getPipeline } from "@/lib/pipeline/pipelineRepo";
import { logActivity } from "@/lib/queries";

/**
 * Import a lead list (a CSV matched to lead fields, lib/leadImport.ts) onto a
 * board and column. Ambient tenant. Every row goes through Enquiry intake's
 * bulk entry point (lib/leads/intake.ts importedEnquiry), so one person is
 * one lead (lib/people same-person rule):
 *   - the same person already a lead: empty fields filled, the card stays;
 *   - the same person as a client: a new lead linked to that client;
 *   - anyone else: a new lead in the chosen column.
 * Nothing is sent and nobody is alerted unless `followUps`; then each new
 * lead starts what a new lead in that column starts, and the team gets one
 * summary notification instead of one per lead.
 * The preview (lib/people/importPreview classifyLeadImportRows) runs the
 * same rule over the same lists in the same order.
 *
 * Rows are written in transactions of IMPORT_CHUNK rows (one commit per
 * chunk, so a big file takes seconds), each row in its own savepoint: a row
 * that fails is rolled back alone, counted as `failed` with its reason, and
 * the rest go on. The leads.import activity is always logged.
 */

export interface LeadImportInput {
  csvText: string;
  /** As sent by the browser; checked here (lib/leadImport cleanLeadMapping). */
  mapping: LeadColumnMapping;
  pipelineId: number;
  stageId: number;
  followUps: boolean;
}

export interface LeadImportSkipped {
  /** No email and no phone. */
  noContact: number;
  badEmail: number;
  badPhone: number;
  /** Already a lead, and the row had nothing to add. */
  nothingNew: number;
  /** The row could not be saved (see LeadImportResult.failures). */
  failed: number;
}

export interface LeadImportResult {
  ok: true;
  added: number;
  /** Existing leads with empty fields filled (or put on the board from the Inbox). */
  updated: number;
  /** New leads linked to an existing client. */
  linkedToClients: number;
  /**
   * Rows for the same person as an earlier row in the file. Anything such a
   * row adds goes on that lead; the preview counts them the same way.
   */
  repeats: number;
  skipped: LeadImportSkipped;
  /** Why rows failed, the first few: "Row 12: ...". */
  failures: string[];
  pipelineId: number;
  stageName: string;
  followUps: boolean;
}

export type LeadImportOutcome = LeadImportResult | { ok: false; error: string };

/** Rows per transaction. */
export const IMPORT_CHUNK = 500;
const MAX_FAILURES_LISTED = 5;

export function importLeadList(input: LeadImportInput): LeadImportOutcome {
  const { headers, rows } = parseCsv(String(input.csvText ?? ""));
  if (rows.length === 0) return { ok: false, error: "No rows to import." };
  if (rows.length > MAX_IMPORT_ROWS) return { ok: false, error: `That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).` };
  const mapping = cleanLeadMapping(input.mapping, headers.length);
  if (mapping.email === undefined && mapping.phone === undefined) return { ok: false, error: "Match an email or a phone column." };

  if (!getPipeline(Number(input.pipelineId))) return { ok: false, error: "That board no longer exists." };
  const followUps = input.followUps === true;
  // Board, column, entry column and default assignee: looked up once, not per row.
  const placement = importPlacement(Number(input.pipelineId), Number(input.stageId));
  if (!placement) return { ok: false, error: "That column is not on this board." };
  const { stage } = placement;

  // Loaded once, in id order, so thousands of rows stay linear; leads added
  // here go into the index, so a person twice in the file is one lead.
  const loadLeadIndex = () => personIndex(db.select().from(leads).orderBy(asc(leads.id)).all());
  let leadIdx = loadLeadIndex();
  const clientIdx = clientIndex();
  let createdHere = new Set<number>();

  const counts = { added: 0, updated: 0, placed: 0, linkedToClients: 0, repeats: 0 };
  const skipped: LeadImportSkipped = { noContact: 0, badEmail: 0, badPhone: 0, nothingNew: 0, failed: 0 };
  const failures: string[] = [];
  const fail = (rowNumber: number, err: unknown) => {
    skipped.failed++;
    if (failures.length < MAX_FAILURES_LISTED) failures.push(`Row ${rowNumber}: ${err instanceof Error ? err.message : String(err)}`);
  };

  /** One row, in its own savepoint. Row numbers count the header as row 1, as a spreadsheet shows them. */
  const importRow = (raw: string[], rowNumber: number) => {
    const r = mapLeadRow(raw, mapping);
    const check = validateLeadRow(r);
    if (!check.ok) {
      if (check.errors.includes("No email or phone")) skipped.noContact++;
      else if (check.errors.includes("Invalid email")) skipped.badEmail++;
      else skipped.badPhone++;
      return;
    }
    const client = clientIdx.find({ firstName: r.firstName || null, email: r.email, phone: r.phone });
    const day = leadRowDate(r);
    let res: ReturnType<typeof importedEnquiry>;
    try {
      res = db.transaction(() =>
        importedEnquiry(
          {
            person: { firstName: r.firstName || null, lastName: r.lastName || null, email: r.email || null, phone: r.phone || null },
            campaign: r.campaign || null,
            therapyInterest: r.therapyInterest || null,
            notes: importNotes(r) || null,
            createdAt: day ? new Date(`${day}T00:00:00`) : null,
            clientId: client?.id ?? null,
            actor: "user",
          },
          { followUps, place: placement, findLead: (want) => leadIdx.find(want) },
        ),
      );
    } catch (err) {
      fail(rowNumber, err);
      return;
    }
    if (res.outcome === "created") {
      counts.added++;
      counts.placed++;
      if (client) counts.linkedToClients++;
      createdHere.add(res.lead.id);
      leadIdx.add(res.lead);
      return;
    }
    leadIdx.replace(res.lead);
    if (res.outcome === "reopened") counts.placed++;
    // A repeat of an earlier row counts as a repeat whether or not it added anything (as the preview shows it).
    if (createdHere.has(res.lead.id)) counts.repeats++;
    else if (res.filled) counts.updated++;
    else skipped.nothingNew++;
  };

  for (let start = 0; start < rows.length; start += IMPORT_CHUNK) {
    const chunk = rows.slice(start, start + IMPORT_CHUNK);
    const before = { counts: { ...counts }, skipped: { ...skipped }, createdHere: new Set(createdHere) };
    try {
      db.transaction(() => {
        chunk.forEach((raw, i) => importRow(raw, start + i + 2));
      });
    } catch (err) {
      // The chunk's commit failed: none of its rows were saved. Count them as
      // failed and reload the index, which may list leads that were rolled back.
      Object.assign(counts, before.counts);
      Object.assign(skipped, before.skipped);
      createdHere = before.createdHere;
      skipped.failed += chunk.length;
      if (failures.length < MAX_FAILURES_LISTED) failures.push(`Rows ${start + 2} to ${start + chunk.length + 1}: ${err instanceof Error ? err.message : String(err)}`);
      leadIdx = loadLeadIndex();
    }
  }

  const { added, updated, placed, linkedToClients, repeats } = counts;
  const skippedTotal = Object.values(skipped).reduce((a, b) => a + b, 0);
  void logActivity(
    "leads.import",
    `Imported ${added} lead${added === 1 ? "" : "s"} from a spreadsheet into ${stage.name}${updated ? `, ${updated} updated` : ""}${repeats ? `, ${repeats} repeated` : ""}${skippedTotal ? `, ${skippedTotal} skipped` : ""}${skipped.failed ? ` (${skipped.failed} could not be saved)` : ""}. Follow-ups ${followUps ? "on" : "off"}.`,
    { pipelineId: placement.pipelineId, stageId: stage.id, added, updated, linkedToClients, repeats, skipped, failures, followUps },
  );
  // One summary for the team instead of an alert per lead; only when the import started follow-ups.
  if (followUps && placed > 0) {
    try {
      notify({
        kind: "lead",
        title: `${placed} lead${placed === 1 ? "" : "s"} imported`,
        body: `Follow-ups started in ${stage.name}.`,
        href: `/leads?pipeline=${placement.pipelineId}`,
        key: `lead-import:${placement.pipelineId}:${Date.now()}`,
      });
    } catch (err) {
      console.error("[leads] import summary notification not sent:", err);
    }
  }
  return { ok: true, added, updated, linkedToClients, repeats, skipped, failures, pipelineId: placement.pipelineId, stageName: stage.name, followUps };
}

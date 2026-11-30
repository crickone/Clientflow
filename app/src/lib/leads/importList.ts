import "server-only";

import { asc } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { upsertLead } from "@/lib/leads";
import { leadRowDate, mapLeadRow, validateLeadRow, type LeadColumnMapping } from "@/lib/leadImport";
import { MAX_IMPORT_ROWS, parseCsv } from "@/lib/memberImport";
import { notify } from "@/lib/notifications/notify";
import { clientIndex } from "@/lib/people/clients";
import { personIndex } from "@/lib/people/samePersonModel";
import { getPipeline } from "@/lib/pipeline/pipelineRepo";
import { listStages } from "@/lib/pipeline/stageRepo";
import { logActivity } from "@/lib/queries";

/**
 * Import a lead list (a CSV matched to lead fields, lib/leadImport.ts) onto a
 * board and column. Ambient tenant. Every row goes through upsertLead as a
 * bulk row, so one person is one lead (lib/people same-person rule):
 *   - the same person already a lead: empty fields filled, the card stays;
 *   - the same person as a client: a new lead linked to that client;
 *   - anyone else: a new lead in the chosen column.
 * Nothing is sent and nobody is alerted unless `followUps`; then each new
 * lead starts what a new lead in that column starts, and the team gets one
 * summary notification instead of one per lead.
 * The preview (lib/people/importPreview classifyLeadImportRows) runs the
 * same rule over the same lists in the same order.
 */

export interface LeadImportInput {
  csvText: string;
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
  /** The same person as an earlier row, with nothing to add. */
  repeat: number;
}

export interface LeadImportResult {
  ok: true;
  added: number;
  /** Existing leads with empty fields filled (or put on the board from the Inbox). */
  updated: number;
  /** New leads linked to an existing client. */
  linkedToClients: number;
  skipped: LeadImportSkipped;
  pipelineId: number;
  stageName: string;
  followUps: boolean;
}

export type LeadImportOutcome = LeadImportResult | { ok: false; error: string };

export function importLeadList(input: LeadImportInput): LeadImportOutcome {
  const mapping = (input.mapping ?? {}) as LeadColumnMapping;
  const { rows } = parseCsv(String(input.csvText ?? ""));
  if (rows.length === 0) return { ok: false, error: "No rows to import." };
  if (rows.length > MAX_IMPORT_ROWS) return { ok: false, error: `That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).` };
  if (mapping.email === undefined && mapping.phone === undefined) return { ok: false, error: "Match an email or a phone column." };

  const pipeline = getPipeline(Number(input.pipelineId));
  if (!pipeline) return { ok: false, error: "That board no longer exists." };
  const stage = listStages(pipeline.id).find((s) => s.id === Number(input.stageId));
  if (!stage) return { ok: false, error: "That column is not on this board." };
  const followUps = input.followUps === true;

  // Loaded once, in id order, so thousands of rows stay linear; leads added
  // here go into the index, so a person twice in the file is one lead.
  const leadIdx = personIndex(db.select().from(leads).orderBy(asc(leads.id)).all());
  const clientIdx = clientIndex();
  const createdHere = new Set<number>();

  let added = 0;
  let updated = 0;
  let placed = 0;
  let linkedToClients = 0;
  const skipped: LeadImportSkipped = { noContact: 0, badEmail: 0, badPhone: 0, nothingNew: 0, repeat: 0 };

  for (const raw of rows) {
    const r = mapLeadRow(raw, mapping);
    const check = validateLeadRow(r);
    if (!check.ok) {
      if (check.errors.includes("No email or phone")) skipped.noContact++;
      else if (check.errors.includes("Invalid email")) skipped.badEmail++;
      else skipped.badPhone++;
      continue;
    }
    const client = clientIdx.find({ firstName: r.firstName || null, email: r.email, phone: r.phone });
    const day = leadRowDate(r);
    const res = upsertLead({
      source: r.source || "import",
      sourceLeadId: null,
      campaign: r.campaign || null,
      firstName: r.firstName || null,
      lastName: r.lastName || null,
      email: r.email || null,
      phone: r.phone || null,
      therapyInterest: r.therapyInterest || null,
      notes: r.notes || null,
      pipelineId: pipeline.id,
      stageId: stage.id,
      createdAt: day ? new Date(`${day}T00:00:00`) : null,
      clientId: client?.id ?? null,
      actor: "user",
      bulk: { followUps, findLead: (want) => leadIdx.find(want) },
    });
    if (res.created) {
      added++;
      placed++;
      if (client) linkedToClients++;
      createdHere.add(res.lead.id);
      leadIdx.add(res.lead);
      continue;
    }
    leadIdx.replace(res.lead);
    if (res.reopened) placed++;
    if (res.filled) updated++;
    else if (createdHere.has(res.lead.id)) skipped.repeat++;
    else skipped.nothingNew++;
  }

  const skippedTotal = Object.values(skipped).reduce((a, b) => a + b, 0);
  void logActivity(
    "leads.import",
    `Imported ${added} lead${added === 1 ? "" : "s"} from a spreadsheet into ${stage.name}${updated ? `, ${updated} updated` : ""}${skippedTotal ? `, ${skippedTotal} skipped` : ""}. Follow-ups ${followUps ? "on" : "off"}.`,
    { pipelineId: pipeline.id, stageId: stage.id, added, updated, linkedToClients, skipped, followUps },
  );
  // One summary for the team instead of an alert per lead; only when the import started follow-ups.
  if (followUps && placed > 0) {
    notify({
      kind: "lead",
      title: `${placed} lead${placed === 1 ? "" : "s"} imported`,
      body: `Follow-ups started in ${stage.name}.`,
      href: `/leads?pipeline=${pipeline.id}`,
      key: `lead-import:${pipeline.id}:${Date.now()}`,
    });
  }
  return { ok: true, added, updated, linkedToClients, skipped, pipelineId: pipeline.id, stageName: stage.name, followUps };
}

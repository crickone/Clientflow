import "server-only";

import JSZip from "jszip";
import { fenceUntrusted, tdb, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { clients, payments } from "@/lib/db/schema";
import { gmailDownloadAttachment, gmailGetMessageDetail, gmailSearchMessageIds, isDriveConnected, isGmailConnected } from "@/lib/gmail";
import { uploadFilesToDrive } from "@/lib/google/drive";
import { saveDownload } from "@/lib/assistant/downloadStore";
import { runWithTenant } from "@/lib/db/tenant";
import { dublinDay } from "@/lib/cashModel";
import { isMoneyReceived } from "@/lib/dashboard/metrics/finance";
import { receivedRowsForDays } from "@/lib/money/received";
import { emailReceipt, receiptsForRecordedMoney } from "@/lib/receipts/email";
import { clientPaymentHistory, receiptBelongsTo, receiptByNumber, receiptView } from "@/lib/receipts/store";
import { STATE_LABEL as RECEIPT_STATE_LABEL, dublinDayOf as receiptDayOf, dublinYearOf as receiptYearOf, formatCents, parseYear as parseReceiptYear } from "@/lib/receipts/model";
import { onPaymentRecorded } from "@/lib/pipeline/stage";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { DAY, eur, clientName, findOneClient } from "@/lib/agents/toolLookups";

/**
 * Money: supplier invoices from Gmail, money received, payments and receipts.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const MONEY_TOOLS = {
  list_invoices: defineTool({
    name: "list_invoices",
    description:
      "Find invoice / receipt / bill emails (with attachments) in the connected Gmail over the last N months. Returns sender, subject, date and attachment filenames. Use to answer 'what invoices came in / are due'.",
    inputSchema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
    category: "money",
    stepLabel: "Finding invoices",
    run: (ctx, input) => listInvoices(ctx, Number(input.months) || 3, input.query ? String(input.query) : ""),
  }),
  bundle_invoices: defineTool({
    name: "bundle_invoices",
    description:
      "Collect the PDF attachments from invoice/receipt/bill emails over the last N months into a single ZIP the user can download to their computer. Returns a download link. Use when asked to 'pull/download all invoices'.",
    inputSchema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
    category: "money",
    stepLabel: "Bundling invoices",
    run: (ctx, input) => bundleInvoices(ctx, Number(input.months) || 3, input.query ? String(input.query) : ""),
  }),
  upload_invoices_to_drive: defineTool({
    name: "upload_invoices_to_drive",
    description:
      "Collect invoice/receipt PDF emails over the last N months and upload them to the tenant's connected Google Drive (into a ClientFlow folder). Returns a Drive link. Use when the user asks to save/upload invoices to Google Drive.",
    inputSchema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
        query: { type: "string", description: "Optional extra keyword to narrow (e.g. a supplier name)." },
      },
    },
    category: "money",
    stepLabel: "Uploading to Google Drive",
    modes: { needsDrive: true },
    write: { label: "Upload invoices to Google Drive", summarize: () => "Upload the invoices to your Google Drive" },
    run: (ctx, input) => uploadInvoicesToDrive(ctx, Number(input.months) || 3, input.query ? String(input.query) : ""),
  }),
  financial_summary: defineTool({
    name: "financial_summary",
    description:
      "The business's OWN money received over the last N months: cash, card and bank transfer payments plus gift vouchers sold (voucher_sale), totals by month and by method. Voucher and package redemptions are listed apart and not counted. This is money taken in, not supplier invoices.",
    inputSchema: {
      type: "object",
      properties: {
        months: { type: "integer", description: "Look-back window in months (default 3)." },
      },
    },
    category: "money",
    stepLabel: "Adding up the numbers",
    run: (ctx, input) => financialSummary(ctx, Number(input.months) || 3),
  }),
  log_payment: defineTool({
    name: "log_payment",
    description: "Record a payment taken from a client. Confirm the amount and method first. Selling a package with assign_package already records its payment; do not also log_payment for it.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        amountEur: { type: "number" },
        method: { type: "string", enum: ["cash", "card", "voucher", "bank_transfer", "package"] },
      },
      required: ["clientName", "amountEur"],
    },
    category: "money",
    stepLabel: "Logging the payment",
    write: { label: "Log payment", summarize: ({ v, who }) => `Log a payment${v("amountEur") ? ` of €${v("amountEur")}` : ""}${who ? ` for ${who}` : ""}` },
    run: (ctx, input) => logPayment(ctx, input),
  }),
  list_client_receipts: defineTool({
    name: "list_client_receipts",
    description:
      "A client's payment history with receipt numbers, newest first: each cash, card or bank transfer payment, online purchase and gift voucher they bought, with what it was for, how it was paid, the amount and whether it was refunded. Payments made with a gift voucher or a prepaid package have no receipt (the money was received when the voucher or package was sold). Optional year (e.g. 2026) for one calendar year. Call it before email_receipt.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        year: { type: "number", description: "One calendar year, e.g. 2026. Leave out for all years." },
      },
      required: ["clientName"],
    },
    category: "money",
    run: (ctx, input) => listClientReceiptsTool(ctx, input),
  }),
  email_receipt: defineTool({
    name: "email_receipt",
    description:
      "Email one of a client's receipts to them as a PDF, to the email on file. Take the receipt number from list_client_receipts. Needs the operator's approval.",
    inputSchema: {
      type: "object",
      properties: {
        receiptNumber: { type: "string", description: "The receipt number, e.g. R-000123." },
        clientName: { type: "string" },
      },
      required: ["receiptNumber", "clientName"],
    },
    category: "money",
    write: { label: "Email receipt", summarize: ({ v, who }) => `Email receipt${v("receiptNumber") ? ` ${v("receiptNumber")}` : ""} to ${who || "the client"}` },
    run: (ctx, input) => emailReceiptTool(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

const INVOICE_QUERY = "(invoice OR receipt OR bill OR statement OR subscription OR payment)";

async function listInvoices(ctx: ToolContext, months: number, extra: string): Promise<string> {
  if (!isGmailConnected(ctx.tenantId)) {
    return JSON.stringify({ error: "Gmail isn't connected, so invoice emails can't be searched. Connect Gmail in Settings → Email." });
  }
  const days = Math.max(1, Math.round(months * 30));
  const q = `newer_than:${days}d has:attachment ${INVOICE_QUERY}${extra ? ` (${extra})` : ""}`;
  const ids = await gmailSearchMessageIds(ctx.tenantId, q, 40);
  const items: Record<string, unknown>[] = [];
  for (const { id } of ids) {
    const d = await gmailGetMessageDetail(ctx.tenantId, id);
    if (!d) continue;
    const pdfs = d.attachments.filter((a) => /pdf/i.test(a.mimeType) || /\.pdf$/i.test(a.filename));
    items.push({
      from: d.from,
      subject: d.subject,
      date: d.date ? new Date(d.date).toISOString().slice(0, 10) : null,
      attachments: (pdfs.length ? pdfs : d.attachments).map((a) => a.filename),
    });
  }
  return fenceUntrusted(JSON.stringify({ months, count: items.length, invoices: items }));
}

/** Gather invoice/receipt PDF attachments from Gmail over the last N months. */
async function gatherInvoicePdfs(
  tenantId: number,
  months: number,
  extra: string,
): Promise<{ name: string; mimeType: string; bytes: Buffer }[]> {
  const days = Math.max(1, Math.round(months * 30));
  const q = `newer_than:${days}d has:attachment filename:pdf ${INVOICE_QUERY}${extra ? ` (${extra})` : ""}`;
  const ids = await gmailSearchMessageIds(tenantId, q, 60);
  const out: { name: string; mimeType: string; bytes: Buffer }[] = [];
  const used = new Set<string>();
  for (const { id } of ids) {
    const d = await gmailGetMessageDetail(tenantId, id);
    if (!d) continue;
    const pdfs = d.attachments.filter((a) => /pdf/i.test(a.mimeType) || /\.pdf$/i.test(a.filename));
    for (const att of pdfs) {
      const bytes = await gmailDownloadAttachment(tenantId, id, att.attachmentId);
      if (!bytes) continue;
      const datePrefix = d.date ? new Date(d.date).toISOString().slice(0, 10) : "nodate";
      let name = `${datePrefix}_${att.filename}`.replace(/[^\w.\-]+/g, "_");
      while (used.has(name)) name = name.replace(/(\.pdf)?$/i, `_${out.length}$1`);
      used.add(name);
      out.push({ name, mimeType: att.mimeType || "application/pdf", bytes });
    }
  }
  return out;
}

async function bundleInvoices(ctx: ToolContext, months: number, extra: string): Promise<ToolResult> {
  if (!isGmailConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Gmail isn't connected — connect it in Settings → Email to bundle invoices." }) };
  }
  const files = await gatherInvoicePdfs(ctx.tenantId, months, extra);
  if (files.length === 0) return { text: JSON.stringify({ result: "No PDF invoices found in that period." }) };
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.bytes);
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  const filename = `invoices-last-${months}-months.zip`;
  const saved = saveDownload(ctx.tenantId, filename, buf);
  return {
    text: JSON.stringify({ result: `Bundled ${files.length} invoice PDF(s) into ${filename}.`, downloadUrl: saved.url, count: files.length }),
    artifact: { url: saved.url, filename: saved.filename, label: `Download ${files.length} invoices (.zip)` },
  };
}

async function uploadInvoicesToDrive(ctx: ToolContext, months: number, extra: string): Promise<ToolResult> {
  if (!isGmailConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Gmail isn't connected — needed to find the invoice emails. Connect it in Settings → Email." }) };
  }
  if (!isDriveConnected(ctx.tenantId)) {
    return { text: JSON.stringify({ error: "Google Drive isn't connected. Reconnect Google in Settings → Email to grant Drive access." }) };
  }
  const files = await gatherInvoicePdfs(ctx.tenantId, months, extra);
  if (files.length === 0) return { text: JSON.stringify({ result: "No PDF invoices found in that period." }) };
  const folderName = `Invoices — last ${months} month${months === 1 ? "" : "s"}`;
  try {
    const res = await uploadFilesToDrive(ctx.tenantId, folderName, files);
    return {
      text: JSON.stringify({
        result: `Uploaded ${res.uploaded} invoice PDF(s) to your Google Drive in "ClientFlow/${folderName}".`,
        driveLink: res.folderLink,
        count: res.uploaded,
      }),
    };
  } catch (err) {
    return { text: JSON.stringify({ error: `Drive upload failed: ${err instanceof Error ? err.message : "unknown error"}` }) };
  }
}

function financialSummary(ctx: ToolContext, months: number): string {
  const db = tdb(ctx);
  // Money received (lib/money/received): cash, card and bank transfer payments
  // plus gift vouchers sold, by Irish day. Voucher and package payments are
  // redemptions of money counted when sold, so they are listed apart.
  const endIso = dublinDay(Date.now());
  const startIso = dublinDay(Date.now() - (Math.round(months * 30) - 1) * DAY);
  // Each row is dated noon UTC of its Irish day, so its ISO month is the Irish month.
  const rows = receivedRowsForDays(startIso, endIso, db);
  const byMonth: Record<string, number> = {};
  const byMethod: Record<string, number> = {};
  const redemptions: Record<string, number> = {};
  let total = 0;
  let count = 0;
  for (const p of rows) {
    if (!isMoneyReceived(p.method)) {
      redemptions[p.method] = (redemptions[p.method] ?? 0) + p.amount;
      continue;
    }
    total += p.amount;
    count++;
    const m = new Date(p.atMs).toISOString().slice(0, 7);
    byMonth[m] = (byMonth[m] ?? 0) + p.amount;
    byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount;
  }
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v.toFixed(2))]));
  return JSON.stringify({
    months,
    from: startIso,
    to: endIso,
    totalEur: Number(total.toFixed(2)),
    payments: count,
    byMonth: round(byMonth),
    byMethod: round(byMethod),
    redemptionsNotCountedEur: round(redemptions),
  });
}

async function logPayment(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const amount = Number(input.amountEur);
  if (!isFinite(amount) || amount <= 0) return JSON.stringify({ error: "amountEur must be a positive number." });
  const allowed = ["cash", "card", "voucher", "bank_transfer", "package"] as const;
  const method = (allowed as readonly string[]).includes(String(input.method))
    ? (String(input.method) as (typeof allowed)[number])
    : "card";
  const [paid] = db.insert(payments).values({ clientId: c.id, amountEur: amount, paymentMethod: method }).returning({ id: payments.id }).all();
  // A payment moves the client's lead card (won, then repeat customer), as on the screens.
  runWithTenant(ctx.tenantId, () => {
    try {
      onPaymentRecorded(c.id);
    } catch (err) {
      console.error("[pipeline] payment hook failed:", err);
    }
  });
  // Its receipt (cash, card or bank transfer only), emailed when the business has automatic receipts on.
  if (paid) receiptsForRecordedMoney(ctx.tenantId, [{ kind: "payment", id: paid.id }]);
  return JSON.stringify({ result: `Logged ${eur(amount)} (${method}) for ${c.name}.` });
}

/** A client's payment history with receipt numbers (lib/receipts). Read only. */
function listClientReceiptsTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const year = parseReceiptYear(input.year == null ? null : String(input.year));
  const rows = clientPaymentHistory(db, c.id).filter((r) => year == null || receiptYearOf(r.atMs) === year);
  return JSON.stringify({
    client: c.name,
    email: c.email ?? null,
    year: year ?? "all",
    payments: rows.map((r) => ({
      date: receiptDayOf(r.atMs),
      for: r.what,
      method: r.method,
      amount: formatCents(r.amountCents),
      ...(r.refundedCents > 0 ? { refunded: formatCents(r.refundedCents) } : {}),
      state: RECEIPT_STATE_LABEL[r.state],
      receipt: r.receipt?.number ?? null,
      ...(r.noReceipt ? { noReceipt: r.noReceipt } : {}),
    })),
  });
}

async function emailReceiptTool(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const r = receiptByNumber(db, String(input.receiptNumber || ""));
  if (!r || !receiptBelongsTo(db, c.id, r.id)) return JSON.stringify({ error: `${c.name} has no receipt ${String(input.receiptNumber || "").trim() || "with that number"}. Call list_client_receipts for their receipt numbers.` });
  if (receiptView(db, ctx.tenantId, r.id)?.state === "void") return JSON.stringify({ error: `Receipt ${r.number} is void (its payment was removed), so it is not sent.` });
  if (!c.email) return JSON.stringify({ error: `${c.name} has no email address on file.` });
  const res = await emailReceipt(ctx.tenantId, r.id, { to: c.email, userId: ctx.userId });
  return JSON.stringify(res.ok ? { result: `Emailed receipt ${r.number} to ${c.name} (${c.email}).` } : { error: `Receipt ${r.number} was not sent: ${res.error}` });
}

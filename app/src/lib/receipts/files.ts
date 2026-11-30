import "server-only";

import fs from "node:fs";
import path from "node:path";

import JSZip from "jszip";

import { resolveLogoPathForTenant } from "@/lib/branding";
import type { TenantDb } from "@/lib/db/tenant";
import { receiptFileName, zipFileName, type ReceiptView } from "./model";
import { renderReceiptPdf, type ReceiptLogo } from "./pdf";
import { clientReceipts, receiptView } from "./store";

/** The business's uploaded logo when it is a PNG or JPEG (the PDF can't take SVG or WebP); null otherwise. */
export function receiptLogo(tenantId: number): ReceiptLogo | null {
  try {
    const file = resolveLogoPathForTenant(tenantId);
    if (!file) return null;
    const ext = path.extname(file).toLowerCase();
    const type = ext === ".png" ? "png" : ext === ".jpg" || ext === ".jpeg" ? "jpg" : null;
    if (!type) return null;
    const bytes = fs.readFileSync(file);
    return bytes.length > 0 && bytes.length < 4 * 1024 * 1024 ? { bytes: new Uint8Array(bytes), type } : null;
  } catch {
    return null;
  }
}

export interface ReceiptFile {
  view: ReceiptView;
  filename: string;
  bytes: Uint8Array;
}

/** One receipt's PDF, or null when this business has no such receipt. */
export async function receiptPdf(h: TenantDb, tenantId: number, receiptId: number): Promise<ReceiptFile | null> {
  const view = receiptView(h, tenantId, receiptId);
  if (!view) return null;
  const bytes = await renderReceiptPdf(view, receiptLogo(tenantId));
  return { view, filename: receiptFileName(view.number), bytes };
}

/** Every receipt of one client for a year (or all years) in one zip, one PDF per receipt. */
export async function clientReceiptsZip(
  h: TenantDb,
  tenantId: number,
  clientId: number,
  clientName: string,
  year: number | null,
  opts: { member?: boolean } = {},
): Promise<{ filename: string; bytes: Uint8Array; count: number }> {
  const zip = new JSZip();
  const logo = receiptLogo(tenantId);
  let count = 0;
  for (const row of clientReceipts(h, clientId, year, opts)) {
    const view = receiptView(h, tenantId, row.receipt.id);
    if (!view) continue;
    zip.file(receiptFileName(view.number), await renderReceiptPdf(view, logo));
    count++;
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { filename: zipFileName(clientName, year), bytes, count };
}

/** Response headers for a download. */
export function downloadHeaders(filename: string, mime: string): Record<string, string> {
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, "");
  return {
    "Content-Type": mime,
    "Content-Disposition": `attachment; filename="${safe}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
}

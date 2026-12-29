/**
 * One receipt as an A4 PDF (pdf-lib, pure JS: no browser, no native deps).
 * Pure apart from pdf-lib, so the tests render it directly.
 *
 * Laid out for a health insurer or Revenue to read at a glance: who issued
 * it, the receipt number and dates, who paid, each treatment with its date
 * (and practitioner when the booking records one), refunds as credit lines,
 * how it was paid and the total. A refunded, cancelled or void receipt says
 * so in large type under the title.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

import { formatCents, formatLongDay, formatShortDay, STATE_LABEL, dublinDayOf, type ReceiptView } from "./model";

export interface ReceiptLogo {
  bytes: Uint8Array;
  type: "png" | "jpg";
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.42, 0.45, 0.5);
const RULE = rgb(0.85, 0.86, 0.88);
const ALERT = rgb(0.72, 0.11, 0.11);

/** Text the standard fonts can draw: accents kept where WinAnsi has them, anything else simplified or dropped. */
function drawable(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  let out = "";
  for (const ch of text.replace(/[\r\n\t]+/g, " ")) {
    const cp = ch.codePointAt(0)!;
    if (supported.has(cp)) {
      out += ch;
      continue;
    }
    const plain = ch.normalize("NFKD").replace(/\p{M}/gu, "");
    out += [...plain].every((c) => supported.has(c.codePointAt(0)!)) ? plain : "";
  }
  return out;
}

/** Split text into lines no wider than `width`. */
function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const words = drawable(font, text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export async function renderReceiptPdf(view: ReceiptView, logo: ReceiptLogo | null = null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Receipt ${view.number}`);
  pdf.setAuthor(view.business.name);
  pdf.setSubject(`Receipt ${view.number} for ${view.clientName}`);
  pdf.setCreator("AdonisAgent");
  pdf.setProducer("AdonisAgent");
  pdf.setCreationDate(new Date(view.issuedAt));

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let image: PDFImage | null = null;
  if (logo) {
    try {
      image = logo.type === "png" ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes);
    } catch {
      image = null;
    }
  }

  let page: PDFPage = pdf.addPage(A4);
  const right = A4[0] - MARGIN;
  const contentWidth = right - MARGIN;
  let y = A4[1] - MARGIN;

  const text = (s: string, x: number, at: number, size: number, font: PDFFont = regular, color = INK) => {
    page.drawText(drawable(font, s), { x, y: at, size, font, color });
  };
  const textRight = (s: string, xRight: number, at: number, size: number, font: PDFFont = regular, color = INK) => {
    const t = drawable(font, s);
    page.drawText(t, { x: xRight - font.widthOfTextAtSize(t, size), y: at, size, font, color });
  };
  const rule = (at: number) => page.drawLine({ start: { x: MARGIN, y: at }, end: { x: right, y: at }, thickness: 0.75, color: RULE });
  const ensureRoom = (needed: number) => {
    if (y - needed >= MARGIN + 40) return;
    page = pdf.addPage(A4);
    y = A4[1] - MARGIN;
  };

  // Header: the business, its details, and its logo on the right.
  let logoBottom = y;
  if (image) {
    const scale = Math.min(140 / image.width, 56 / image.height, 1);
    const w = image.width * scale;
    const hgt = image.height * scale;
    page.drawImage(image, { x: right - w, y: y - hgt, width: w, height: hgt });
    logoBottom = y - hgt;
  }
  const headWidth = image ? contentWidth - 160 : contentWidth;
  for (const line of wrap(bold, 20, view.business.name || "Receipt", headWidth)) {
    text(line, MARGIN, y - 18, 20, bold);
    y -= 24;
  }
  const contact = [view.business.address, [view.business.phone, view.business.email].filter(Boolean).join("  |  "), view.business.website].filter(Boolean);
  for (const c of contact) {
    for (const line of wrap(regular, 9.5, c, headWidth)) {
      text(line, MARGIN, y - 10, 9.5, regular, MUTED);
      y -= 13;
    }
  }
  y = Math.min(y, logoBottom) - 24;

  // Title, number and dates.
  text("Receipt", MARGIN, y - 22, 24, bold);
  textRight(view.number, right, y - 20, 13, bold);
  y -= 34;
  if (view.state === "refunded" || view.state === "cancelled" || view.state === "void") {
    text(STATE_LABEL[view.state].toUpperCase(), MARGIN, y - 18, 18, bold, ALERT);
    y -= 28;
  }
  y -= 8;
  const money = (cents: number) => formatCents(cents, view.currency ?? "EUR", view.locale ?? "en-IE");
  const localDay = (ms: number) =>
    view.timeZone
      ? new Intl.DateTimeFormat("en-CA", { timeZone: view.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms)
      : dublinDayOf(ms);

  const facts: [string, string][] = [
    ["Receipt number", view.number],
    ["Date issued", formatLongDay(localDay(view.issuedAt))],
    ["Date paid", formatLongDay(localDay(view.paidAt))],
    ["Received from", view.clientName],
    ["Payment method", view.method || "Not recorded"],
  ];
  for (const [label, value] of facts) {
    text(label, MARGIN, y - 11, 10, regular, MUTED);
    for (const line of wrap(bold, 10.5, value, contentWidth - 130)) {
      text(line, MARGIN + 130, y - 11, 10.5, bold);
      y -= 15;
    }
  }
  y -= 14;

  // The lines.
  const showPractitioner = view.lines.some((l) => l.practitioner);
  const colDate = MARGIN;
  const colDesc = MARGIN + 86;
  const colPract = right - 92 - 130;
  const descWidth = (showPractitioner ? colPract : right - 92) - colDesc - 12;
  rule(y);
  y -= 16;
  text("Date", colDate, y, 9, bold, MUTED);
  text("Description", colDesc, y, 9, bold, MUTED);
  if (showPractitioner) text("Practitioner", colPract, y, 9, bold, MUTED);
  textRight("Amount", right, y, 9, bold, MUTED);
  y -= 10;
  rule(y);
  y -= 6;
  for (const l of view.lines) {
    const desc = wrap(regular, 10.5, l.description, descWidth);
    const detail = l.detail ? wrap(regular, 9, l.detail, descWidth) : [];
    const pract = l.practitioner ? wrap(regular, 10, l.practitioner, 120) : [];
    ensureRoom(16 * desc.length + 12 * detail.length + 12);
    const top = y - 14;
    text(formatShortDay(l.date), colDate, top, 10);
    textRight(money(l.amountCents), right, top, 10.5);
    pract.forEach((p, i) => text(p, colPract, top - i * 13, 10));
    let ly = top;
    for (const d of desc) {
      text(d, colDesc, ly, 10.5);
      ly -= 14;
    }
    for (const d of detail) {
      text(d, colDesc, ly + 1, 9, regular, MUTED);
      ly -= 12;
    }
    y = Math.min(ly, top - pract.length * 13) - 6;
  }
  for (const c of view.credits) {
    ensureRoom(24);
    text(c.description, colDesc, y - 14, 10.5, regular, ALERT);
    textRight(money(-c.amountCents), right, y - 14, 10.5, regular, ALERT);
    y -= 22;
  }
  rule(y);
  y -= 8;

  // Totals.
  ensureRoom(70);
  const totalRow = (label: string, value: string, strong = false) => {
    text(label, right - 230, y - 13, strong ? 11.5 : 10.5, strong ? bold : regular, strong ? INK : MUTED);
    textRight(value, right, y - 13, strong ? 11.5 : 10.5, strong ? bold : regular);
    y -= strong ? 20 : 16;
  };
  const refunded = view.credits.reduce((s, c) => s + c.amountCents, 0);
  if (refunded > 0) {
    totalRow("Amount paid", money(view.totalCents));
    totalRow("Refunded", money(-refunded));
  }
  totalRow(view.state === "void" ? "Total (void)" : "Total paid", money(view.state === "void" ? 0 : view.netCents), true);
  y -= 12;

  for (const n of view.notes) {
    for (const line of wrap(regular, 9.5, n, contentWidth)) {
      ensureRoom(14);
      text(line, MARGIN, y - 10, 9.5, regular, MUTED);
      y -= 13;
    }
    y -= 4;
  }

  // Footer on every page.
  for (const p of pdf.getPages()) {
    const line = drawable(regular, `Keep this receipt for health insurance claims and tax relief. Issued by ${view.business.name}.`);
    p.drawLine({ start: { x: MARGIN, y: MARGIN + 22 }, end: { x: right, y: MARGIN + 22 }, thickness: 0.5, color: RULE });
    p.drawText(line.length > 120 ? line.slice(0, 117) + "..." : line, { x: MARGIN, y: MARGIN + 8, size: 8.5, font: regular, color: MUTED });
  }

  return pdf.save();
}

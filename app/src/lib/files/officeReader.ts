// Pure Office document reader: .docx (Word) and .pptx (PowerPoint) to plain
// text using jszip + entities. No tenant, no DB, no network, no "server-only".
import JSZip from "jszip";
import { decodeXML } from "entities";

import { DEFAULT_MAX_CHARS, MAX_UNCOMPRESSED_BYTES, stripTagPrefixes } from "./sheetReader";

export class OfficeReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfficeReadError";
  }
}

export type OfficeReadLimits = {
  maxUncompressedBytes?: number;
  maxChars?: number;
};

export type OfficeReadResult = {
  text: string;
  truncated: boolean;
};

const TOO_LARGE = "That document is too large to read. Split it into smaller files and attach them again.";
const INVALID_DOCX = "That file is not a valid Word (.docx) document. Re-save it as .docx and attach it again.";
const INVALID_PPTX = "That file is not a valid PowerPoint (.pptx) presentation. Re-save it as .pptx and attach it again.";

type EntryStream = {
  on(event: "data", cb: (chunk: Uint8Array) => void): EntryStream;
  on(event: "end", cb: () => void): EntryStream;
  on(event: "error", cb: (err: Error) => void): EntryStream;
  resume(): EntryStream;
  pause(): EntryStream;
};

/**
 * Inflate a single zip entry chunk-by-chunk while enforcing a shared
 * uncompressed byte budget so zip bombs abort mid-stream.
 */
function inflateEntry(
  file: JSZip.JSZipObject,
  count: (bytes: number) => void,
  invalidMessage: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let settled = false;
    const stream = (file as unknown as { internalStream(type: "uint8array"): EntryStream }).internalStream("uint8array");
    stream.on("data", (chunk) => {
      if (settled) return;
      try {
        count(chunk.length);
      } catch (err) {
        settled = true;
        stream.pause();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", () => {
      if (settled) return;
      settled = true;
      reject(new OfficeReadError(invalidMessage));
    });
    stream.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    stream.resume();
  });
}

function makeByteCounter(maxBytes: number): (bytes: number) => void {
  let total = 0;
  return (bytes: number) => {
    total += bytes;
    if (total > maxBytes) throw new OfficeReadError(TOO_LARGE);
  };
}

/** Extract plain text from a single Word paragraph fragment (namespace prefixes already stripped). */
function extractWordParagraph(body: string): string {
  // Replace inline breaks and tabs with marker tokens before reading <t> runs.
  const tokenized = body
    .replace(/<br(?:\s[^>]*)?\/>/g, "<t>\n</t>")
    .replace(/<cr(?:\s[^>]*)?\/>/g, "<t>\n</t>")
    .replace(/<tab(?:\s[^>]*)?\/>/g, "<t>\t</t>");

  let out = "";
  const re = /<t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/t>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tokenized))) {
    out += decodeXML(m[1] ?? "");
  }
  return out.replace(/[ \t]+\n/g, "\n").trim();
}

/** Extract a Word table fragment into pipe-separated rows for clear model readability. */
function extractWordTable(tblBody: string): string {
  const lines: string[] = [];
  const rowRe = /<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(tblBody))) {
    const cells: string[] = [];
    const cellRe = /<tc(?:\s[^>]*)?>([\s\S]*?)<\/tc>/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1]))) {
      const paras: string[] = [];
      const pRe = /<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g;
      let pm: RegExpExecArray | null;
      while ((pm = pRe.exec(cm[1]))) {
        const txt = extractWordParagraph(pm[1]).replace(/\s+/g, " ").trim();
        if (txt) paras.push(txt);
      }
      cells.push(paras.join(" / "));
    }
    if (cells.some((c) => c.length > 0)) {
      lines.push(cells.join(" | "));
    }
  }
  return lines.join("\n");
}

function parseDocxXml(rawXml: string): string {
  const xml = stripTagPrefixes(rawXml);
  const bodyMatch = /<body(?:\s[^>]*)?>([\s\S]*?)<\/body>/.exec(xml);
  const scope = bodyMatch ? bodyMatch[1] : xml;

  const blocks: string[] = [];
  // Walk top-level <tbl> and <p> blocks in document order without double-reading paragraphs inside tables.
  const tokenRe = /<tbl(?:\s[^>]*)?>([\s\S]*?)<\/tbl>|<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(scope))) {
    if (m[1] !== undefined) {
      const tbl = extractWordTable(m[1]);
      if (tbl) blocks.push(tbl);
    } else if (m[2] !== undefined) {
      const para = extractWordParagraph(m[2]);
      if (para) blocks.push(para);
    }
  }
  return blocks.join("\n\n");
}

/** Extract paragraphs from a PowerPoint slide or notesSlide XML. */
function parsePptxSlideXml(rawXml: string): string {
  const xml = stripTagPrefixes(rawXml);
  const lines: string[] = [];
  const pRe = /<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(xml))) {
    const tokenized = pm[1].replace(/<br(?:\s[^>]*)?\/>/g, "<t>\n</t>");
    let line = "";
    const tRe = /<t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/t>)/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(tokenized))) {
      line += decodeXML(tm[1] ?? "");
    }
    const clean = line.trim();
    if (clean) lines.push(clean);
  }
  return lines.join("\n");
}

function capText(raw: string, maxChars: number): OfficeReadResult {
  const trimmed = raw.trim();
  if (trimmed.length > maxChars) {
    return { text: trimmed.slice(0, maxChars).trimEnd(), truncated: true };
  }
  return { text: trimmed, truncated: false };
}

export async function readDocx(buf: Buffer, limits: OfficeReadLimits = {}): Promise<OfficeReadResult> {
  const maxBytes = limits.maxUncompressedBytes ?? MAX_UNCOMPRESSED_BYTES;
  const maxChars = limits.maxChars ?? DEFAULT_MAX_CHARS;

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new OfficeReadError(INVALID_DOCX);
  }

  const docEntry = zip.file("word/document.xml");
  if (!docEntry) throw new OfficeReadError(INVALID_DOCX);

  const count = makeByteCounter(maxBytes);
  const xml = await inflateEntry(docEntry, count, INVALID_DOCX);
  const text = parseDocxXml(xml);
  return capText(text, maxChars);
}

export async function readPptx(buf: Buffer, limits: OfficeReadLimits = {}): Promise<OfficeReadResult> {
  const maxBytes = limits.maxUncompressedBytes ?? MAX_UNCOMPRESSED_BYTES;
  const maxChars = limits.maxChars ?? DEFAULT_MAX_CHARS;

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new OfficeReadError(INVALID_PPTX);
  }

  const slideEntries: { num: number; entry: JSZip.JSZipObject }[] = [];
  const notesBySlide = new Map<number, JSZip.JSZipObject>();

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const sm = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(relativePath);
    if (sm) {
      slideEntries.push({ num: Number(sm[1]), entry });
      return;
    }
    const nm = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i.exec(relativePath);
    if (nm) {
      notesBySlide.set(Number(nm[1]), entry);
    }
  });

  if (slideEntries.length === 0) throw new OfficeReadError(INVALID_PPTX);
  slideEntries.sort((a, b) => a.num - b.num);

  const count = makeByteCounter(maxBytes);
  const sections: string[] = [];

  for (const { num, entry } of slideEntries) {
    const slideXml = await inflateEntry(entry, count, INVALID_PPTX);
    const slideText = parsePptxSlideXml(slideXml);
    let notesText = "";
    const notesEntry = notesBySlide.get(num);
    if (notesEntry) {
      const notesXml = await inflateEntry(notesEntry, count, INVALID_PPTX);
      // Strip standalone trailing slide number lines commonly embedded in notes XML.
      notesText = parsePptxSlideXml(notesXml)
        .split("\n")
        .filter((l) => l.trim() !== String(num))
        .join("\n")
        .trim();
    }

    const parts: string[] = [`--- Slide ${num} ---`];
    if (slideText) parts.push(slideText);
    if (notesText) parts.push(`[Speaker notes]\n${notesText}`);
    sections.push(parts.join("\n"));

    if (sections.join("\n\n").length > maxChars) break;
  }

  return capText(sections.join("\n\n"), maxChars);
}

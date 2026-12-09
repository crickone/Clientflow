import "server-only";

import fs from "node:fs";
import path from "node:path";

import { resolveOwnedLibraryFile } from "@/lib/image/library";
import { isImageExt, mimeTypeForLibraryFile } from "@/lib/image/libraryPolicy";
import {
  MAX_UNCOMPRESSED_BYTES,
  readCsv,
  readXlsx,
  SheetReadError,
  sheetsToText,
  type Sheet,
} from "@/lib/files/sheetReader";
import { OfficeReadError, readDocx, readPptx } from "@/lib/files/officeReader";
import {
  MAX_IMAGE_RAW_BYTES,
  MAX_PDF_BYTES,
  readImageWithAi,
  readPdfWithAi,
  type MultimodalReadResult,
} from "@/lib/files/multimodalReader";

/**
 * A file or image in the current business's library, read as model-ready text.
 *
 * The asset is looked up through the current tenant's DB (`getLibraryAsset`),
 * never by a filename the caller supplies, so one business cannot read
 * another's files. The type is decided from the stored extension first (the
 * upload route derives it from an allow-list, never from the uploaded name)
 * and the recorded mime type second.
 *
 * Reused by the Adonis `read_attached_file` tool and by the program-from-file
 * converter.
 */

/** Plain text and office documents are cut at this many characters. */
export const MAX_TEXT_CHARS = 60_000;

export type LibraryFileRead =
  | {
      ok: true;
      name: string;
      kind: "spreadsheet" | "text" | "document" | "image";
      /** The parsed grids for a spreadsheet, null for other file types. */
      sheets: Sheet[] | null;
      /** The model-readable view: the grid as text, document text, or vision reading. */
      text: string;
      truncated: boolean;
    }
  | { ok: false; error: string };

export type LibraryFileView = { sheet?: string; fromRow?: number; toRow?: number };

export type ReadLibraryFileOpts = {
  /** Required to meter PDF and image AI reading against the tenant's allowance. */
  tenantId?: number;
  /** Test seams; default to the metered Claude Haiku 4.5 readers. */
  readPdf?: typeof readPdfWithAi;
  readImage?: typeof readImageWithAi;
};

const TEXT_EXT = new Set([".txt", ".md", ".json"]);
const TEXT_MIME = new Set(["text/plain", "text/markdown", "application/json"]);
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const NOT_FOUND = "I can't find that file in this business's library.";
const OLD_EXCEL = "That is an old Excel file (.xls). Save it as .xlsx from Excel and attach it again.";
const VIDEO_REFUSAL = "That is a video, not a document or image I can read. Videos can still be used directly in Meta video ads.";
const UNSUPPORTED_FILE =
  "I can read spreadsheets (.xlsx, .csv), PDFs, Word (.docx), PowerPoint (.pptx), text files, and images, not that kind of file.";

export async function readLibraryFile(
  id: number,
  view: LibraryFileView = {},
  opts: ReadLibraryFileOpts = {},
): Promise<LibraryFileRead> {
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: NOT_FOUND };
  const owned = resolveOwnedLibraryFile(
    { id },
    { tenantId: opts.tenantId, requireDisk: false },
  );
  if (!owned) return { ok: false, error: NOT_FOUND };
  const row = owned.asset;

  const name = row.originalName;
  const ext = path.extname(row.filename).toLowerCase();
  const mime = (row.mimeType || "").toLowerCase();

  if (row.kind === "video") {
    return { ok: false, error: VIDEO_REFUSAL };
  }
  if (ext === ".xls" || mime === "application/vnd.ms-excel") return { ok: false, error: OLD_EXCEL };

  const isImage = row.kind === "image" || isImageExt(ext) || mime.startsWith("image/");
  const isPdf = ext === ".pdf" || (!ext && mime === "application/pdf");
  const isDocx = ext === ".docx" || (!ext && mime === DOCX_MIME);
  const isPptx = ext === ".pptx" || (!ext && mime === PPTX_MIME);
  const isXlsx = ext === ".xlsx" || (!ext && mime === XLSX_MIME);
  const isCsv = ext === ".csv" || (!ext && mime === "text/csv");
  const isText = TEXT_EXT.has(ext) || (!ext && TEXT_MIME.has(mime));

  if (!isImage && !isPdf && !isDocx && !isPptx && !isXlsx && !isCsv && !isText) {
    return { ok: false, error: UNSUPPORTED_FILE };
  }

  const file = owned.filePath;
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { ok: false, error: `The file "${name}" is missing from the library.` };
  }

  try {
    if (isXlsx) {
      if (size > MAX_UNCOMPRESSED_BYTES) {
        throw new SheetReadError("That spreadsheet is too large to read. Split it into smaller files and attach them again.");
      }
      const sheets = await readXlsx(fs.readFileSync(file));
      const { text, truncated } = sheetsToText(sheets, view);
      return { ok: true, name, kind: "spreadsheet", sheets, text, truncated };
    }
    if (isCsv) {
      if (size > MAX_UNCOMPRESSED_BYTES) {
        throw new SheetReadError("That file is too large to read. Split it into smaller files and attach them again.");
      }
      const sheets = readCsv(fs.readFileSync(file, "utf8"));
      const { text, truncated } = sheetsToText(sheets, view);
      return { ok: true, name, kind: "spreadsheet", sheets, text, truncated };
    }
    if (isDocx) {
      if (size > MAX_UNCOMPRESSED_BYTES) {
        throw new OfficeReadError("That document is too large to read. Split it into smaller files and attach them again.");
      }
      const { text, truncated } = await readDocx(fs.readFileSync(file), { maxChars: MAX_TEXT_CHARS });
      return { ok: true, name, kind: "document", sheets: null, text, truncated };
    }
    if (isPptx) {
      if (size > MAX_UNCOMPRESSED_BYTES) {
        throw new OfficeReadError("That presentation is too large to read. Split it into smaller files and attach them again.");
      }
      const { text, truncated } = await readPptx(fs.readFileSync(file), { maxChars: MAX_TEXT_CHARS });
      return { ok: true, name, kind: "document", sheets: null, text, truncated };
    }
    if (isPdf) {
      if (size > MAX_PDF_BYTES) {
        return { ok: false, error: "That PDF is larger than 10 MB. Split it into a smaller file and attach it again." };
      }
      if (!opts.tenantId) {
        return { ok: false, error: "Reading PDFs requires an active business account context." };
      }
      const reader = opts.readPdf ?? readPdfWithAi;
      const res: MultimodalReadResult = await reader({
        tenantId: opts.tenantId,
        bytes: fs.readFileSync(file),
        name,
      });
      if (!res.ok) return res;
      return { ok: true, name, kind: "document", sheets: null, text: res.text, truncated: res.truncated };
    }
    if (isImage) {
      if (mime === "image/svg+xml" || ext === ".svg") {
        return { ok: false, error: "SVG vector files cannot be inspected visually. Upload a PNG or JPG copy instead." };
      }
      if (size > MAX_IMAGE_RAW_BYTES) {
        return { ok: false, error: "That image is larger than 15 MB. Upload a smaller copy and attach it again." };
      }
      if (!opts.tenantId) {
        return { ok: false, error: "Reading images requires an active business account context." };
      }
      const reader = opts.readImage ?? readImageWithAi;
      const res: MultimodalReadResult = await reader({
        tenantId: opts.tenantId,
        bytes: fs.readFileSync(file),
        mime: mime || (isImageExt(ext) ? mimeTypeForLibraryFile(ext) : "image/jpeg"),
        name,
      });
      if (!res.ok) return res;
      return { ok: true, name, kind: "image", sheets: null, text: res.text, truncated: res.truncated };
    }

    // Plain text: read only as much as could fit under the cap (4 bytes per
    // character at most), so a huge text file is never pulled into memory.
    const fd = fs.openSync(file, "r");
    let raw: string;
    try {
      const want = Math.min(size, MAX_TEXT_CHARS * 4 + 4);
      const buf = Buffer.alloc(want);
      const got = fs.readSync(fd, buf, 0, want, 0);
      raw = buf.subarray(0, got).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
    const truncated = raw.length > MAX_TEXT_CHARS || size > MAX_TEXT_CHARS * 4 + 4;
    return { ok: true, name, kind: "text", sheets: null, text: raw.slice(0, MAX_TEXT_CHARS), truncated };
  } catch (err) {
    if (err instanceof SheetReadError || err instanceof OfficeReadError) return { ok: false, error: err.message };
    throw err;
  }
}

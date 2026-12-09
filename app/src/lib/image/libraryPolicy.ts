/**
 * Canonical Media Library allow-list, MIME classification, and Content-Disposition policy.
 *
 * Pure module (zero filesystem or database dependencies). Every Media Library write path
 * (browser upload, chunked video upload, AI image generation/editing, sandbox export) and
 * every Media Library serve path derives its extension allow-list, asset kind, Content-Type,
 * and Content-Disposition from here so upload and serve policies cannot drift apart.
 *
 * Explicitly blocked: .html, .htm, .svg, .svgz (sandbox exports keep .html/.svg as
 * chat-download-only artifacts via downloadStore, never stored in Media Library).
 */

export type LibraryCategory = "image" | "video" | "document" | "archive";
export type LibraryAssetKind = "image" | "video" | "file";
export type LibraryDisposition = "inline" | "attachment";

export interface LibraryExtensionSpec {
  ext: string;
  category: LibraryCategory;
  kind: LibraryAssetKind;
  mimeType: string;
  disposition: LibraryDisposition;
  prefix: "img" | "vid" | "doc";
}

const IMAGE_SPECS: readonly LibraryExtensionSpec[] = [
  { ext: ".jpg", category: "image", kind: "image", mimeType: "image/jpeg", disposition: "inline", prefix: "img" },
  { ext: ".jpeg", category: "image", kind: "image", mimeType: "image/jpeg", disposition: "inline", prefix: "img" },
  { ext: ".png", category: "image", kind: "image", mimeType: "image/png", disposition: "inline", prefix: "img" },
  { ext: ".webp", category: "image", kind: "image", mimeType: "image/webp", disposition: "inline", prefix: "img" },
  { ext: ".gif", category: "image", kind: "image", mimeType: "image/gif", disposition: "inline", prefix: "img" },
];

const VIDEO_SPECS: readonly LibraryExtensionSpec[] = [
  { ext: ".mp4", category: "video", kind: "video", mimeType: "video/mp4", disposition: "inline", prefix: "vid" },
  { ext: ".mov", category: "video", kind: "video", mimeType: "video/quicktime", disposition: "inline", prefix: "vid" },
  { ext: ".webm", category: "video", kind: "video", mimeType: "video/webm", disposition: "inline", prefix: "vid" },
  { ext: ".m4v", category: "video", kind: "video", mimeType: "video/x-m4v", disposition: "inline", prefix: "vid" },
  { ext: ".mkv", category: "video", kind: "video", mimeType: "video/x-matroska", disposition: "inline", prefix: "vid" },
];

const DOCUMENT_SPECS: readonly LibraryExtensionSpec[] = [
  { ext: ".pdf", category: "document", kind: "file", mimeType: "application/pdf", disposition: "attachment", prefix: "doc" },
  { ext: ".txt", category: "document", kind: "file", mimeType: "text/plain", disposition: "attachment", prefix: "doc" },
  { ext: ".csv", category: "document", kind: "file", mimeType: "text/csv", disposition: "attachment", prefix: "doc" },
  { ext: ".md", category: "document", kind: "file", mimeType: "text/markdown", disposition: "attachment", prefix: "doc" },
  { ext: ".json", category: "document", kind: "file", mimeType: "application/json", disposition: "attachment", prefix: "doc" },
  {
    ext: ".docx",
    category: "document",
    kind: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    disposition: "attachment",
    prefix: "doc",
  },
  {
    ext: ".xlsx",
    category: "document",
    kind: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    disposition: "attachment",
    prefix: "doc",
  },
  {
    ext: ".pptx",
    category: "document",
    kind: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    disposition: "attachment",
    prefix: "doc",
  },
];

const ARCHIVE_SPECS: readonly LibraryExtensionSpec[] = [
  { ext: ".zip", category: "archive", kind: "file", mimeType: "application/zip", disposition: "attachment", prefix: "doc" },
];

const ALL_SPECS: readonly LibraryExtensionSpec[] = [
  ...IMAGE_SPECS,
  ...VIDEO_SPECS,
  ...DOCUMENT_SPECS,
  ...ARCHIVE_SPECS,
];

const SPEC_BY_EXT: Readonly<Record<string, LibraryExtensionSpec>> = Object.fromEntries(
  ALL_SPECS.map((s) => [s.ext, s]),
);

/**
 * Explicitly blocked active/scriptable extensions. They are already absent from
 * SPEC_BY_EXT, and checking them explicitly prevents a spoofed MIME type (such as
 * text/plain paired with an .html filename) from sneaking them into the library.
 */
const BLOCKED_LIBRARY_EXTENSIONS: ReadonlySet<string> = new Set([
  ".html",
  ".htm",
  ".svg",
  ".svgz",
]);

/** Canonical MIME -> stored extension allow-list for uploads. */
const CANONICAL_EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-m4v": ".m4v",
  "video/x-matroska": ".mkv",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "text/markdown": ".md",
  "text/x-markdown": ".md",
  "application/json": ".json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
};

export const ALLOWED_LIBRARY_EXTENSIONS: readonly string[] = ALL_SPECS.map((s) => s.ext);

export const SUPPORTED_LIBRARY_TYPES_MESSAGE =
  "Images (JPEG, PNG, WebP, GIF), video (MP4, MOV, WebM, M4V, MKV), documents (PDF, TXT, CSV, MD, JSON, DOCX, XLSX, PPTX) and ZIP archives.";

/**
 * Extract a normalized lowercase extension (including the leading dot) from
 * either a bare extension (".JPG") or a filename/path ("/a/b/clip.MP4").
 * Returns "" when no extension is present.
 */
export function normalizeLibraryExtension(input: string): string {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) return "";
  if (/^\.[a-z0-9]+$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const base = trimmed.split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot).toLowerCase();
}

export function classifyLibraryExtension(extOrFilename: string): LibraryCategory | null {
  const ext = normalizeLibraryExtension(extOrFilename);
  if (!ext || BLOCKED_LIBRARY_EXTENSIONS.has(ext)) return null;
  return SPEC_BY_EXT[ext]?.category ?? null;
}

export function isAllowedLibraryExtension(extOrFilename: string): boolean {
  return classifyLibraryExtension(extOrFilename) !== null;
}

export function isImageExt(extOrFilename: string): boolean {
  return classifyLibraryExtension(extOrFilename) === "image";
}

export function isVideoExt(extOrFilename: string): boolean {
  return classifyLibraryExtension(extOrFilename) === "video";
}

export function isDocumentExt(extOrFilename: string): boolean {
  return classifyLibraryExtension(extOrFilename) === "document";
}

export function isArchiveExt(extOrFilename: string): boolean {
  return classifyLibraryExtension(extOrFilename) === "archive";
}

export function libraryKindForExtension(extOrFilename: string): LibraryAssetKind | null {
  const ext = normalizeLibraryExtension(extOrFilename);
  if (!ext || BLOCKED_LIBRARY_EXTENSIONS.has(ext)) return null;
  return SPEC_BY_EXT[ext]?.kind ?? null;
}

/**
 * Canonical Content-Type for serving a library file from disk.
 * Unknown or disallowed extensions (such as legacy files already on disk)
 * always downgrade to "application/octet-stream".
 */
export function mimeTypeForLibraryFile(filenameOrExt: string): string {
  const ext = normalizeLibraryExtension(filenameOrExt);
  if (!ext || BLOCKED_LIBRARY_EXTENSIONS.has(ext)) {
    return "application/octet-stream";
  }
  return SPEC_BY_EXT[ext]?.mimeType ?? "application/octet-stream";
}

function safeHeaderFilename(filename: string): string {
  const base = String(filename ?? "").split(/[/\\]/).pop() ?? "";
  const cleaned = base.replace(/["\\\r\n\x00-\x1f\x7f]/g, "").trim();
  if (!cleaned) return "download";
  if (cleaned.startsWith(".")) return `download${cleaned}`;
  return cleaned;
}

/**
 * Canonical Content-Disposition header value for serving a library file:
 * - Allowed images (including .gif) and videos -> "inline"
 * - Allowed documents, archives (.zip), and ANY unknown/disallowed legacy
 *   extensions -> 'attachment; filename="<safe-basename>"'
 */
export function contentDispositionForLibraryFile(filename: string): string {
  const ext = normalizeLibraryExtension(filename);
  const spec = ext && !BLOCKED_LIBRARY_EXTENSIONS.has(ext) ? SPEC_BY_EXT[ext] : undefined;
  if (spec && spec.disposition === "inline") {
    return "inline";
  }
  return `attachment; filename="${safeHeaderFilename(filename)}"`;
}

/**
 * Resolve the canonical write policy for an incoming upload/ingestion.
 *
 * Rules:
 * 1. If the original filename carries an explicitly blocked extension (.html,
 *    .htm, .svg, .svgz), reject immediately regardless of claimed MIME.
 * 2. If a concrete MIME type (not empty and not application/octet-stream) is
 *    provided, it must appear in CANONICAL_EXT_BY_MIME; the stored extension is
 *    taken strictly from the allow-list table, never from the caller's filename.
 * 3. If MIME is omitted or application/octet-stream, resolve strictly from the
 *    filename's allow-listed extension.
 */
export function resolveLibraryUploadPolicy(input: {
  filename?: string | null;
  mimeType?: string | null;
}): LibraryExtensionSpec | null {
  const fileExt = normalizeLibraryExtension(input.filename ?? "");
  if (fileExt && BLOCKED_LIBRARY_EXTENSIONS.has(fileExt)) {
    return null;
  }

  const rawMime = String(input.mimeType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (rawMime && rawMime !== "application/octet-stream") {
    const canonicalExt = CANONICAL_EXT_BY_MIME[rawMime];
    if (!canonicalExt) return null;
    return SPEC_BY_EXT[canonicalExt] ?? null;
  }

  if (!fileExt) return null;
  return SPEC_BY_EXT[fileExt] ?? null;
}

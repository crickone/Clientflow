import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { AiCapError } from "@/lib/ai/usage";

/**
 * Metered Claude Haiku 4.5 extraction for attached PDFs and images.
 *
 * Keeps the main chat turn light by converting binary PDFs and images into
 * faithful structured text (headings, tables, numbers, visible labels, visual
 * details) inside the `read_attached_file` read tool, strictly metered under
 * `agentKey: "files"`.
 */

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMAGE_RAW_BYTES = 15 * 1024 * 1024; // 15 MB before resize
const RESIZE_THRESHOLD_BYTES = 3_500_000; // keep base64 safely under Anthropic's 5 MB image cap

type SupportedImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

const SUPPORTED_IMAGE_MIMES = new Set<SupportedImageMime>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export type MultimodalReadResult =
  | { ok: true; text: string; truncated: boolean }
  | { ok: false; error: string };

const PDF_PROMPT =
  "Extract the full readable contents of this PDF faithfully for a gym/clinic owner's AI assistant. " +
  "Preserve headings, bullet lists, tables (as clean pipe-separated rows), prices, dates, names, and numbers accurately. " +
  "Do not invent text that is not in the document. If a page contains a chart or scan, summarise the exact visible figures and labels. " +
  "Output plain text only, with no preamble.";

const IMAGE_PROMPT =
  "Read and describe this image faithfully for a gym/clinic owner's AI assistant. " +
  "First transcribe any visible text, numbers, prices, tables, dates, or screenshot metrics accurately. " +
  "Then briefly describe the visual subject, layout, and notable details relevant to running or marketing a gym/clinic. " +
  "Do not invent text or numbers that are not clearly visible. Output plain text only, with no preamble.";

function extractText(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function handleAiError(err: unknown, label: string): MultimodalReadResult {
  if (err instanceof AiCapError) {
    return {
      ok: false,
      error: `Your monthly AI allowance is reached, so I could not read that ${label} right now.`,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/ANTHROPIC_API_KEY/.test(msg)) {
    return {
      ok: false,
      error: `Reading ${label}s requires the AI service to be configured first.`,
    };
  }
  console.error(`[multimodalReader] ${label} read failed:`, err);
  return {
    ok: false,
    error: `I could not read that ${label}. Make sure it is not corrupted or password-protected and try again.`,
  };
}

export async function readPdfWithAi(input: {
  tenantId: number;
  bytes: Buffer;
  name: string;
}): Promise<MultimodalReadResult> {
  if (input.bytes.length === 0) {
    return { ok: true, text: "(The PDF file is empty.)", truncated: false };
  }
  if (input.bytes.length > MAX_PDF_BYTES) {
    return {
      ok: false,
      error: "That PDF is larger than 10 MB. Split it into a smaller file and attach it again.",
    };
  }

  try {
    const message = await meteredCreate(
      { tenantId: input.tenantId, agentKey: "files" },
      () => ({
        model: MODELS.haiku,
        max_tokens: 4096,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "document",
                source: {
                  type: "base64",
                  media_type: "application/pdf",
                  data: input.bytes.toString("base64"),
                },
                title: input.name.slice(0, 120),
              },
              { type: "text", text: PDF_PROMPT },
            ],
          },
        ],
      }),
    );

    const text = extractText(message);
    return {
      ok: true,
      text: text || "(No readable text was found in this PDF.)",
      truncated: message.stop_reason === "max_tokens",
    };
  } catch (err) {
    return handleAiError(err, "PDF");
  }
}

async function normalizeImageForVision(
  bytes: Buffer,
  mime: string,
): Promise<{ data: Buffer; mediaType: SupportedImageMime }> {
  const cleanMime = mime.toLowerCase().split(";")[0].trim() as SupportedImageMime;
  const supported = SUPPORTED_IMAGE_MIMES.has(cleanMime);

  if (supported && bytes.length <= RESIZE_THRESHOLD_BYTES) {
    return { data: bytes, mediaType: cleanMime };
  }

  // Convert unsupported raster types or shrink oversized photos cleanly with sharp.
  const resized = await sharp(bytes)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();

  return { data: resized, mediaType: "image/jpeg" };
}

export async function readImageWithAi(input: {
  tenantId: number;
  bytes: Buffer;
  mime: string;
  name: string;
}): Promise<MultimodalReadResult> {
  if (input.bytes.length === 0) {
    return { ok: false, error: `The image "${input.name}" is empty.` };
  }
  if (input.bytes.length > MAX_IMAGE_RAW_BYTES) {
    return {
      ok: false,
      error: "That image is larger than 15 MB. Upload a smaller copy and attach it again.",
    };
  }

  let prepared: { data: Buffer; mediaType: SupportedImageMime };
  try {
    prepared = await normalizeImageForVision(input.bytes, input.mime);
  } catch {
    return {
      ok: false,
      error: `I could not decode the image "${input.name}". Try attaching it as a JPG or PNG.`,
    };
  }

  try {
    const message = await meteredCreate(
      { tenantId: input.tenantId, agentKey: "files" },
      () => ({
        model: MODELS.haiku,
        max_tokens: 2048,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: prepared.mediaType,
                  data: prepared.data.toString("base64"),
                },
              },
              { type: "text", text: IMAGE_PROMPT },
            ],
          },
        ],
      }),
    );

    const text = extractText(message);
    return {
      ok: true,
      text: text || "(No readable details were found in this image.)",
      truncated: message.stop_reason === "max_tokens",
    };
  } catch (err) {
    return handleAiError(err, "image");
  }
}

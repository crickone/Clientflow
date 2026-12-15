import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/auth";
import { MAX_IMPORT_ROWS } from "@/lib/memberImport";
import { parseUploadedSpreadsheet, tabularToCsv } from "@/lib/spreadsheet";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB

export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ ok: false, error: "Admin access required." }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected a file upload." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "No file uploaded." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ ok: false, error: "That file is empty." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "That file is too large (max 15 MB)." }, { status: 413 });
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = parseUploadedSpreadsheet(bytes, file.name);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      return NextResponse.json({ ok: false, error: "Couldn't read any rows from that file." }, { status: 400 });
    }
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      return NextResponse.json(
        { ok: false, error: `That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).` },
        { status: 400 },
      );
    }
    const csvText = tabularToCsv(parsed);
    return NextResponse.json({
      ok: true,
      headers: parsed.headers,
      rows: parsed.rows,
      delimiter: parsed.delimiter,
      csvText,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not read that spreadsheet.";
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}

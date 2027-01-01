import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { createWorkflowFolder, ensureStarterWorkflowFolders, listWorkflowFolders } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  ensureStarterWorkflowFolders();
  const folders = listWorkflowFolders();
  return NextResponse.json({ ok: true, folders }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const denied = await guard("admin");
  if (denied) return denied;

  let body: { name?: string; color?: string | null } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json({ ok: false, error: "Folder name is required." }, { status: 400 });
  }

  const folder = createWorkflowFolder({
    name,
    color: typeof body.color === "string" ? body.color : null,
  });
  return NextResponse.json({ ok: true, folder }, { status: 201 });
}

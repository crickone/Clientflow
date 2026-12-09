import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  canTranscribeProject,
  getProject,
  runTranscription,
} from "@/lib/video/projects";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  const project = getProject(id);
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }
  const check = canTranscribeProject(project);
  if (!check.ok) {
    return NextResponse.json(
      { ok: false, error: check.error },
      { status: check.status },
    );
  }
  runTranscription(id);
  return NextResponse.json({ ok: true });
}

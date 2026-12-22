import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import {
  deleteVideoIdea,
  listVideoIdeas,
  markVideoIdeaUsed,
  saveVideoIdea,
} from "@/lib/content-studio/videoIdeaLibrary";
import {
  clampVideoTargetSeconds,
  normalizeVideoStyle,
} from "@/lib/ai/video/videoIdeas.model";

export const dynamic = "force-dynamic";

export async function GET() {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  return NextResponse.json({ ok: true, ideas: listVideoIdeas() });
}

export async function POST(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid body" }, { status: 400 });
  }

  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const hook = str(body.hook).trim();
  if (!hook) {
    return NextResponse.json(
      { ok: false, error: "A video idea needs a hook." },
      { status: 400 },
    );
  }

  const style = normalizeVideoStyle(body.style);
  const idea = saveVideoIdea({
    pillar: str(body.pillar),
    hook,
    teaches: str(body.teaches),
    visualPlan: str(body.visualPlan),
    basis: str(body.basis),
    style,
    targetSeconds: clampVideoTargetSeconds(
      body.targetSeconds,
      style === "voiceover" ? 30 : 20,
    ),
    needsSource: str(body.needsSource) || undefined,
  });
  return NextResponse.json({ ok: true, idea });
}

export async function PATCH(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  try {
    const { hook } = (await req.json()) as { hook?: string };
    if (typeof hook === "string" && hook.trim()) markVideoIdeaUsed(hook.trim());
  } catch {
    // Best-effort bookkeeping
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid id" }, { status: 400 });
  }
  deleteVideoIdea(id);
  return NextResponse.json({ ok: true });
}

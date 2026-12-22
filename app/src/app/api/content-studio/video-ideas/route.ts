import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import { getCurrentTenant } from "@/lib/db/tenant";
import {
  generateVideoIdeas,
  summariseCurrentLibraryInventory,
} from "@/lib/ai/video/videoIdeas";
import {
  deleteVideoIdeaBatch,
  listUsedVideoHooks,
  listVideoIdeaBatches,
  recordSuggestedVideoHooks,
  recordVideoIdeaBatch,
  videoHooksToAvoid,
} from "@/lib/content-studio/videoIdeaLibrary";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  return NextResponse.json({
    ok: true,
    batches: listVideoIdeaBatches(),
    usedHooks: listUsedVideoHooks(),
    inventory: summariseCurrentLibraryInventory(),
  });
}

export async function POST(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;

  let count = 6;
  try {
    const body = (await req.json()) as { count?: unknown };
    const n = Number(body?.count);
    if (Number.isInteger(n) && n > 0) count = Math.min(10, n);
  } catch {
    // default 6
  }

  const tenantId = getCurrentTenant().id;
  try {
    assertAiAllowed(tenantId);
  } catch (err) {
    if (err instanceof AiCapError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 429 });
    }
    throw err;
  }

  const ideas = await generateVideoIdeas(tenantId, count, {
    avoid: videoHooksToAvoid(),
  });
  let batch = null;
  try {
    batch = recordVideoIdeaBatch(ideas);
  } catch (err) {
    console.error("[video-ideas] could not persist batch:", err);
    try {
      recordSuggestedVideoHooks(ideas.map((i) => i.hook));
    } catch {
      // best effort
    }
  }
  return NextResponse.json({ ok: true, ideas, batch });
}

export async function DELETE(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json(
      { ok: false, error: "Invalid batch id" },
      { status: 400 },
    );
  }
  deleteVideoIdeaBatch(id);
  return NextResponse.json({ ok: true });
}

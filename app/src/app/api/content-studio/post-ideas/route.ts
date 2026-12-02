import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import { getCurrentTenant } from "@/lib/db/tenant";
import { generatePostIdeas } from "@/lib/ai/image/postIdeas";
import {
  deleteIdeaBatch,
  hooksToAvoid,
  listIdeaBatches,
  listUsedHooks,
  recordIdeaBatch,
  recordSuggested,
} from "@/lib/content-studio/ideaLibrary";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Read persisted generated idea batches (newest first) + used hooks for this
 * tenant so ideas never vanish when leaving `/content-studio/images/new`.
 * Plain database read — zero AI spend.
 */
export async function GET() {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  return NextResponse.json({
    ok: true,
    batches: listIdeaBatches(),
    usedHooks: listUsedHooks(),
  });
}

/**
 * In-depth post ideas across the account's content pillars. A metered AI call,
 * so it's admin-gated like the other paid surfaces. Every successful run is
 * persisted into `post_idea_batches` so the operator can leave the page and
 * return to pick another idea or browse earlier batches.
 */
export async function POST(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;

  let count = 6;
  try {
    const body = (await req.json()) as { count?: unknown };
    const n = Number(body?.count);
    if (Number.isInteger(n) && n > 0) count = Math.min(10, n);
  } catch {
    // no body is fine — use the default
  }

  const tenantId = getCurrentTenant().id;
  const ideas = await generatePostIdeas(tenantId, count, { avoid: hooksToAvoid() });
  let batch = null;
  try {
    batch = recordIdeaBatch(ideas);
  } catch (err) {
    console.error("[post-ideas] could not persist idea batch:", err);
    try {
      recordSuggested(ideas.map((i) => i.hook));
    } catch {
      // Best-effort fallback
    }
  }
  return NextResponse.json({ ok: true, ideas, batch });
}

/** Remove one historical batch of generated ideas. */
export async function DELETE(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid batch id" }, { status: 400 });
  }
  deleteIdeaBatch(id);
  return NextResponse.json({ ok: true });
}

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getStudioMemory, saveStudioMemory } from "@/lib/adonis/studioMemory";
import { STUDIO_MEMORY_MAX_CHARS } from "@/lib/adonis/studioMemoryModel";

export const dynamic = "force-dynamic";

/** Read this workspace's plain-Markdown Studio Memory (staff-readable, admin-editable). */
export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });
  try {
    return Response.json({
      ok: true,
      memory: getStudioMemory(),
      canEdit: membership.role === "admin",
      maxChars: STUDIO_MEMORY_MAX_CHARS,
    });
  } catch (err) {
    console.error("[adonis/memory GET]", err);
    return Response.json({ ok: false, error: "Could not read Studio Memory." }, { status: 500 });
  }
}

/** Persist this workspace's plain-Markdown Studio Memory (admin-only). */
export async function PUT(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: { content?: unknown };
  try {
    body = (await req.json()) as { content?: unknown };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof body.content !== "string") {
    return Response.json({ ok: false, error: "Expected content string" }, { status: 400 });
  }

  try {
    const editor = membership.user.name?.trim() || membership.user.email;
    const memory = saveStudioMemory(body.content, editor);
    return Response.json({ ok: true, memory });
  } catch (err) {
    console.error("[adonis/memory PUT]", err);
    return Response.json({ ok: false, error: "Could not save Studio Memory." }, { status: 500 });
  }
}

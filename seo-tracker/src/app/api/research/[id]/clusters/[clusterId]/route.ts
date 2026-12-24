import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { updateClusterBuildStatus } from "@/lib/research/store";

const patchSchema = z.object({
  buildStatus: z.enum(["planned", "in_progress", "published"]).optional(),
  publishedUrl: z.string().trim().max(300).nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; clusterId: string }> },
) {
  const { id: rawId, clusterId: rawClusterId } = await context.params;
  const sessionId = Number(rawId);
  const clusterId = Number(rawClusterId);
  if (!Number.isInteger(sessionId) || !Number.isInteger(clusterId)) {
    return NextResponse.json({ error: "Invalid ID." }, { status: 400 });
  }

  try {
    const json = await request.json();
    const parsed = patchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const updated = updateClusterBuildStatus(db, sessionId, clusterId, parsed.data);
    if (!updated) {
      return NextResponse.json({ error: "Page cluster not found." }, { status: 404 });
    }
    return NextResponse.json({ cluster: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update cluster." },
      { status: 400 },
    );
  }
}

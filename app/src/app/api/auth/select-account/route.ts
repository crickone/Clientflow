import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { setActiveTenant } from "@/lib/auth";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  tenantId: z.coerce.number().int().positive(),
});

/**
 * Switch the signed-in session's active business.
 *
 * Lives on a stable REST endpoint rather than a build-hashed Next.js Server
 * Action so tabs left open across a Railway deploy can switch accounts
 * cleanly on the first click instead of crashing into `global-error.tsx` with
 * "Failed to find Server Action".
 */
export async function POST(req: NextRequest) {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid account" }, { status: 400 });
  }

  const res = await setActiveTenant(parsed.data.tenantId);
  if (!res.ok) {
    const status = res.error === "Not signed in" || res.error === "Session expired" ? 401 : 403;
    return NextResponse.json(res, { status });
  }

  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true });
}

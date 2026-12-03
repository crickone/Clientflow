import { guard } from "@/lib/api/guard";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import { resolveEntityContext } from "@/lib/adonis/entityContext";

export const dynamic = "force-dynamic";

/**
 * Resolves live entity context for the active staff screen (`CopilotDrawer`).
 * Returns `{ ok: true, entity: null }` on non-entity list/overview routes.
 */
export async function GET(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;

  try {
    const url = new URL(req.url);
    const pathname = url.searchParams.get("path") || "";
    const tenantId = getCurrentTenant().id;
    const vocab = getVocab(getVenueType());
    const entity = resolveEntityContext(tenantId, pathname, vocab);
    return Response.json({ ok: true, entity });
  } catch (err) {
    console.error("[adonis/context GET]", err);
    return Response.json({ ok: false, error: "Could not resolve page context." }, { status: 500 });
  }
}

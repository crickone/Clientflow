import { NextRequest, NextResponse } from "next/server";

import { getCurrentMembership } from "@/lib/auth";
import { getCurrentClient } from "@/lib/clientAuth";
import { runWithTenant } from "@/lib/db/tenant";
import { getClientPublishedTeamSheet, getTeamSheet } from "@/lib/gaa/store";
import { renderTeamSheetPng } from "@/lib/gaa/teamSheetImage";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const sheetId = Number(id);
  if (!Number.isInteger(sheetId) || sheetId <= 0) {
    return NextResponse.json({ error: "Invalid team sheet ID" }, { status: 400 });
  }

  const membership = getCurrentMembership();
  const clientSession = !membership ? getCurrentClient() : null;
  if (!membership && !clientSession) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }

  const tenantId = membership ? membership.tenant.id : clientSession!.tenantId;

  const sheet = runWithTenant(tenantId, () => {
    const found = getTeamSheet(sheetId);
    if (!found) return null;
    if (membership) return found;
    // Player access: only published sheets for a fixture belonging to their squad
    if (found.status !== "published" || !found.eventId) return null;
    return getClientPublishedTeamSheet(clientSession!.clientId, found.eventId);
  });

  if (!sheet) {
    return NextResponse.json({ error: "Team sheet not found" }, { status: 404 });
  }

  const png = await runWithTenant(tenantId, () => renderTeamSheetPng(sheet));
  const download = request.nextUrl.searchParams.get("download") === "1";
  const slug = `${sheet.squadName}-${sheet.event?.opponent ?? sheet.title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

  return new NextResponse(new Uint8Array(png), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      ...(download ? { "Content-Disposition": `attachment; filename="${slug || "team-sheet"}.png"` } : {}),
    },
  });
}

import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { suggestChatActions } from "@/lib/chatActions/extract";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;

  const membership = getCurrentMembership();
  if (!membership) {
    return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  }

  let body: { kind?: string; contactId?: number; force?: boolean };
  try {
    body = (await req.json()) as { kind?: string; contactId?: number; force?: boolean };
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const kind = body.kind === "lead" ? "lead" : body.kind === "client" ? "client" : null;
  const contactId = Number(body.contactId);
  if (!kind || !Number.isInteger(contactId) || contactId <= 0) {
    return NextResponse.json({ ok: false, error: "Valid kind and contactId are required." }, { status: 400 });
  }

  const payload = await suggestChatActions(membership.tenant.id, kind, contactId, {
    force: Boolean(body.force),
  });

  return NextResponse.json({ ok: true, ...payload });
}

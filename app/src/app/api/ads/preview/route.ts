import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { adPreviewData } from "@/lib/ads/pageData";

export const dynamic = "force-dynamic";

const idsOf = (v: string | null) =>
  (v ?? "")
    .split(",")
    .map((s) => Number(s))
    .filter((n) => Number.isInteger(n) && n > 0);

/** Images, videos and Page details for the ads Adonis proposes, so the approval card can show the ad itself. Staff only, current business. */
export async function GET(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  const q = new URL(req.url).searchParams;
  return NextResponse.json(adPreviewData(idsOf(q.get("designs")), q.get("account"), idsOf(q.get("photos")), idsOf(q.get("videos"))));
}

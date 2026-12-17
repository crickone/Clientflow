import { NextResponse, type NextRequest } from "next/server";

import { ADMIN_COOKIE, api, ApiError } from "@/lib/api";
import type { SearchHit } from "@/lib/types";

/** The palette fetches this; it forwards to the platform API with the staff session. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const session = req.cookies.get(ADMIN_COOKIE)?.value ?? null;
  try {
    const res = await api<{ hits: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`, { session });
    return NextResponse.json(res);
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500;
    const error = err instanceof ApiError ? err.message : "Search failed";
    return NextResponse.json({ hits: [], error }, { status });
  }
}

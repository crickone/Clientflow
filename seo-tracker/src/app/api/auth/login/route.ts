import { NextResponse } from "next/server";
import { z } from "zod";
import {
  SESSION_COOKIE_NAME,
  isAuthEnabled,
  signSessionToken,
  verifyAdminPassword,
} from "@/lib/auth/session";

const bodySchema = z.object({
  password: z.string().min(1, "Password is required."),
});

export async function POST(request: Request) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ ok: true, authEnabled: false });
  }

  let parsedBody: z.infer<typeof bodySchema>;
  try {
    const json = await request.json();
    const res = bodySchema.safeParse(json);
    if (!res.success) {
      return NextResponse.json(
        { error: res.error.issues[0]?.message || "Invalid request." },
        { status: 400 },
      );
    }
    parsedBody = res.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const ok = await verifyAdminPassword(parsedBody.password);
  if (!ok) {
    return NextResponse.json({ error: "Invalid password." }, { status: 401 });
  }

  const token = await signSessionToken();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 14 * 24 * 60 * 60,
  });
  return response;
}

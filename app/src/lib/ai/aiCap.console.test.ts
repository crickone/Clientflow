// Run: npm test -- src/lib/ai/aiCap.console.test.ts
//
// The monthly free AI allowance is set from the platform console only
// (2026-11-29):
//   1. the console endpoint's "ai-cap" action saves it, within €1-€1000;
//   2. out-of-range amounts are refused and leave it unchanged;
//   3. the business-side Agents actions no longer offer a way to change it.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

const consoleEmail = "ai-cap-console-owner@test.local";
let consoleUserId = 0;

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  if (request === "@/lib/platform/auth") {
    // A signed-in console owner; the real session check is tested elsewhere.
    return { guardPlatform: () => ({ userId: consoleUserId, email: consoleEmail, name: null, role: "owner" }) };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantCapCents, MONTHLY_CAP_CENTS } = requireLocal("./usage") as typeof import("./usage");
  const route = requireLocal("../../app/api/platform/tenants/[id]/[action]/route") as typeof import("../../app/api/platform/tenants/[id]/[action]/route");
  const agentActions = requireLocal("../../app/(app)/agents/actions") as Record<string, unknown>;

  const slug = "ai-cap-console-test";
  const cleanup = () => {
    const row = controlSqlite.prepare("SELECT id FROM tenants WHERE slug = ?").get(slug) as { id: number } | undefined;
    if (row) {
      controlSqlite.prepare("DELETE FROM tenant_ai_cap WHERE tenant_id = ?").run(row.id);
      controlSqlite.prepare("DELETE FROM platform_audit WHERE tenant_id = ?").run(row.id);
      controlSqlite.prepare("DELETE FROM billing_events WHERE tenant_id = ?").run(row.id);
      controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(row.id);
    }
    controlSqlite.prepare("DELETE FROM users WHERE email = ?").run(consoleEmail);
  };
  cleanup();
  consoleUserId = (
    controlSqlite
      .prepare("INSERT INTO users (email, name, password_hash, role, platform_role, is_platform_admin, is_active) VALUES (?, ?, 'x', 'staff', 'owner', 1, 1) RETURNING id")
      .get(consoleEmail, consoleEmail) as { id: number }
  ).id;
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  let passed = 0;
  const ok = (name: string, cond: boolean) => {
    assert.ok(cond, name);
    passed++;
  };

  const post = async (body: unknown) => {
    const { NextRequest } = requireLocal("next/server") as typeof import("next/server");
    const req = new NextRequest(`http://localhost/api/platform/tenants/${tid}/ai-cap`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
    const res = await route.POST(req, { params: Promise.resolve({ id: String(tid), action: "ai-cap" }) });
    return { status: res.status, json: (await res.json()) as { ok: boolean; error?: string } };
  };

  try {
    ok("starts at the default", getTenantCapCents(tid) === MONTHLY_CAP_CENTS);

    const saved = await post({ capCents: 10_000 });
    ok("console: saved", saved.status === 200 && saved.json.ok === true);
    ok("console: allowance is now €100", getTenantCapCents(tid) === 10_000);

    const low = await post({ capCents: 50 });
    ok("under €1 refused", low.status === 400 && low.json.ok === false);
    const high = await post({ capCents: 100_001 });
    ok("over €1000 refused", high.status === 400 && high.json.ok === false);
    const odd = await post({ capCents: "lots" });
    ok("not a number refused", odd.status === 400);
    ok("refusals left it unchanged", getTenantCapCents(tid) === 10_000);

    ok("a business cannot set its own allowance", !("saveCapEur" in agentActions));
  } finally {
    cleanup();
  }
  console.log(`aiCap.console.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

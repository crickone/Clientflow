import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { getTodayCounts } from "@/lib/adonis/today";
import { getBusinessProfile } from "@/lib/businessProfile";
import { db } from "@/lib/db";
import { controlSqlite } from "@/lib/db/control";
import { therapies } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import {
  dispatchMcpRequest,
  extractBearerToken,
  hashMcpToken,
  parseMcpRequest,
} from "@/lib/ecosystem/mcpProtocol";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";

export const dynamic = "force-dynamic";

let keysBooted = false;
function ensureMcpKeysTable(): void {
  if (keysBooted) return;
  controlSqlite.exec(`
    CREATE TABLE IF NOT EXISTS mcp_api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT 'Default',
      token_hash TEXT NOT NULL UNIQUE,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mcp_keys_tenant ON mcp_api_keys(tenant_id);
  `);
  keysBooted = true;
}

function resolveTenantByMcpToken(rawToken: string): number | null {
  ensureMcpKeysTable();
  const hash = hashMcpToken(rawToken);
  const row = controlSqlite
    .prepare("SELECT tenant_id FROM mcp_api_keys WHERE token_hash = ? AND revoked_at IS NULL LIMIT 1")
    .get(hash) as { tenant_id: number } | undefined;
  return row ? Number(row.tenant_id) : null;
}

/**
 * Tenant-scoped read-only Model Context Protocol (MCP) JSON-RPC 2.0 endpoint.
 * Fail-closed: requires a valid hashed `adn_mcp_...` bearer token bound to one
 * specific tenant in `mcp_api_keys`.
 */
export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or malformed MCP bearer token" } },
      { status: 401 },
    );
  }

  const tenantId = resolveTenantByMcpToken(token);
  if (!tenantId) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Invalid or revoked MCP token" } },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = parseMcpRequest(body);
  if (!parsed.ok) {
    return NextResponse.json(parsed.response, { status: 400 });
  }

  const response = await runWithTenant(tenantId, () =>
    dispatchMcpRequest(parsed.req, async (name, args) => {
      if (name === "get_business_summary") {
        const business = getBusinessProfile();
        const counts = getTodayCounts({ tenantId, withSales: true });
        return { businessName: business.businessName, counts };
      }

      if (name === "list_services") {
        const rows = db
          .select({
            id: therapies.id,
            name: therapies.name,
            durationMinutes: therapies.defaultDurationMinutes,
            priceEur: therapies.defaultPriceEur,
            capacity: therapies.capacity,
          })
          .from(therapies)
          .where(eq(therapies.isActive, true))
          .all();
        return { services: rows };
      }

      if (name === "check_free_slots") {
        const date = String(args.date ?? "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          throw new Error("date must be YYYY-MM-DD");
        }
        const durationMinutes = Math.max(15, Math.min(240, Math.round(Number(args.durationMinutes ?? 60))));
        const therapyIds = Array.isArray(args.therapyIds)
          ? args.therapyIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : [];
        const plan = dayPlan(date);
        const day = offer(plan, { therapyIds, durationMinutes });
        return {
          date,
          closed: day.closed,
          freeSlots: day.times.filter((t) => t.free).map((t) => t.time),
        };
      }

      throw new Error(`Unsupported tool: ${name}`);
    }),
  );

  return NextResponse.json(response, { status: 200 });
}

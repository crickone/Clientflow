import crypto from "node:crypto";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export interface McpToolSpec {
  name: "get_business_summary" | "check_free_slots" | "list_services";
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_READ_TOOLS: readonly McpToolSpec[] = [
  {
    name: "get_business_summary",
    description: "Return live business overview: unread leads, drafts waiting for approval, and weekly Stripe sales.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_services",
    description: "List active bookable treatments or classes with duration and standard price.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_free_slots",
    description: "Return open appointment start times for a specific YYYY-MM-DD date and duration.",
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format" },
        durationMinutes: { type: "number", description: "Session duration in minutes (default 60)" },
        therapyIds: { type: "array", items: { type: "number" } },
      },
      required: ["date"],
      additionalProperties: false,
    },
  },
] as const;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

/** SHA-256 hash of a raw bearer token for safe at-rest lookup. */
export function hashMcpToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

/** Generate a fresh `adn_mcp_<32-byte-hex>` bearer token and its SHA-256 hash. */
export function generateMcpToken(): { token: string; tokenHash: string } {
  const token = `adn_mcp_${crypto.randomBytes(24).toString("hex")}`;
  return { token, tokenHash: hashMcpToken(token) };
}

/** Extract bearer token from Authorization header (`Bearer adn_mcp_...`). */
export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const m = header.trim().match(/^Bearer\s+(adn_mcp_[a-f0-9]{48})$/i);
  return m ? m[1]! : null;
}

/** Parse and validate a JSON-RPC 2.0 MCP request body. */
export function parseMcpRequest(raw: unknown): { ok: true; req: JsonRpcRequest } | { ok: false; response: JsonRpcResponse } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      response: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
    };
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" || typeof r.id === "number" ? r.id : null;
  if (r.jsonrpc !== "2.0" || typeof r.method !== "string" || !r.method.trim()) {
    return {
      ok: false,
      response: { jsonrpc: "2.0", id, error: { code: -32600, message: "Expected jsonrpc 2.0 with method" } },
    };
  }
  const params = r.params && typeof r.params === "object" && !Array.isArray(r.params)
    ? (r.params as Record<string, unknown>)
    : {};
  return {
    ok: true,
    req: { jsonrpc: "2.0", id, method: r.method.trim(), params },
  };
}

/** Pure MCP JSON-RPC dispatcher delegating `tools/call` to a tenant-scoped executor. */
export async function dispatchMcpRequest(
  req: JsonRpcRequest,
  executeTool: (name: string, args: Record<string, unknown>) => Promise<unknown>,
): Promise<JsonRpcResponse> {
  const id = req.id ?? null;

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "adonis-tenant-mcp", version: "1.0.0" },
      },
    };
  }

  if (req.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_READ_TOOLS },
    };
  }

  if (req.method === "tools/call") {
    const name = String(req.params?.name ?? "").trim();
    const args =
      req.params?.arguments && typeof req.params.arguments === "object" && !Array.isArray(req.params.arguments)
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    if (!MCP_READ_TOOLS.some((t) => t.name === name)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${name}` },
      };
    }
    try {
      const data = await executeTool(name, args);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : "Tool execution failed" },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

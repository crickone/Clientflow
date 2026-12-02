// Run: npm test -- src/lib/ecosystem/mcpProtocol.test.ts
import assert from "node:assert/strict";

import {
  dispatchMcpRequest,
  extractBearerToken,
  generateMcpToken,
  hashMcpToken,
  MCP_PROTOCOL_VERSION,
  parseMcpRequest,
} from "./mcpProtocol";

(async () => {
  // 1. Token generation, extraction, and hashing
  const { token, tokenHash } = generateMcpToken();
  assert.match(token, /^adn_mcp_[a-f0-9]{48}$/);
  assert.equal(hashMcpToken(token), tokenHash);
  assert.equal(extractBearerToken(`Bearer ${token}`), token);
  assert.equal(extractBearerToken("Bearer invalid_token"), null);

  // 2. initialize handshake
  const initParsed = parseMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.equal(initParsed.ok, true);
  if (initParsed.ok) {
    const res = await dispatchMcpRequest(initParsed.req, async () => ({}));
    assert.equal((res.result as { protocolVersion: string }).protocolVersion, MCP_PROTOCOL_VERSION);
  }

  // 3. tools/list enumerates read-only tenant tools
  const listRes = await dispatchMcpRequest(
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    async () => ({}),
  );
  const tools = (listRes.result as { tools: Array<{ name: string }> }).tools;
  assert.equal(tools.length, 3);
  assert.ok(tools.some((t) => t.name === "check_free_slots"));

  // 4. tools/call dispatches valid tool and rejects unknown tool
  const callRes = await dispatchMcpRequest(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "check_free_slots", arguments: { date: "2026-12-03" } },
    },
    async (name, args) => ({ tool: name, date: args.date, freeSlots: ["09:00", "11:00"] }),
  );
  assert.ok(!callRes.error);
  const content = (callRes.result as { content: Array<{ text: string }> }).content[0]!.text;
  assert.ok(content.includes("09:00"));

  const unknownTool = await dispatchMcpRequest(
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "delete_everything" } },
    async () => ({}),
  );
  assert.equal(unknownTool.error?.code, -32602);

  console.log("mcpProtocol.test.ts: all checks passed.");
})();

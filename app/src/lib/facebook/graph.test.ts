// Run: npm test -- src/lib/facebook/graph.test.ts
//
// The Meta Graph client, through its interface, against the fake Meta
// adapter: params, the one error type (refused / timeout / network, with
// Meta's codes kept), the one time limit, paging on the Graph host only, and
// a refused connection marking the grant or Page for reconnect. Then the
// HTTP adapter's wire format against a stand-in fetch (never the real Meta).
import Module from "node:module";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

process.env.SOCIAL_TOKEN_SECRET = process.env.SOCIAL_TOKEN_SECRET || "test-social-token-secret-0123456789";

let passed = 0;
function ok(cond: boolean, name: string) {
  assert.ok(cond, name);
  passed++;
}

(async () => {
  const { graph, MetaApiError, GRAPH_BASE, isConnectionRefused } = requireLocal("./graph") as typeof import("./graph");
  const { installFakeGraph, fakeReply, metaError } = requireLocal("./fakeGraph") as typeof import("./fakeGraph");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("the fake Meta must answer, not the network");
  }) as typeof fetch;

  const catchErr = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as InstanceType<typeof MetaApiError>;
    }
    throw new Error("expected a failure");
  };

  // ── Calls and params ──
  let meta = installFakeGraph();
  meta.on("GET", "act_1/campaigns", { data: [{ id: "c1" }] });
  meta.on("POST", "601", (c) => ({ success: true, got: c.params.status }));
  const listed = await graph.get<{ data: Array<{ id: string }> }>("act_1/campaigns", "tok-1", { fields: "id,name", filtering: [{ field: "x" }], skip: undefined });
  ok(listed.data[0].id === "c1", "get: Meta's body comes back");
  const c0 = meta.calls[0];
  ok(c0.method === "GET" && c0.path === "act_1/campaigns" && c0.token === "tok-1", "get: method, path and token recorded");
  ok(c0.params.fields === "id,name" && c0.params.filtering === '[{"field":"x"}]' && !("skip" in c0.params), "params: strings kept, others as JSON, undefined dropped");
  ok(!("access_token" in c0.params), "params never carry the token");
  ok(c0.timeoutMs === 30_000, "one default time limit: 30 s");
  await graph.get("act_1/campaigns", "tok-1", {}, { timeoutMs: 120_000 });
  ok(meta.calls[1].timeoutMs === 120_000, "overridable per call");
  meta.calls.length = 0;
  const posted = await graph.post<{ got: string }>("601", "tok-1", { status: "PAUSED" });
  ok(posted.got === "PAUSED", "post: form params reach Meta");
  meta.on("POST", "px/events", (c) => ({ events_received: (c.json as { data: unknown[] }).data.length }));
  ok((await graph.postJson<{ events_received: number }>("px/events", "tok-2", { data: [1, 2] })).events_received === 2, "postJson: the JSON body reaches Meta");
  meta.on("DELETE", "c9", { success: true });
  ok((await graph.del<{ success: boolean }>("c9", "tok-1")).success === true, "del");
  meta.on("POST", "act_1/advideos", (c) => ({ host: c.host, phase: c.params.upload_phase, bytes: c.file?.size }));
  const form = new FormData();
  form.set("upload_phase", "transfer");
  form.set("video_file_chunk", new Blob([new Uint8Array(5)]), "x.part");
  form.set("access_token", "from-the-form");
  const up = await graph.upload<{ host: string; phase: string; bytes: number }>("act_1/advideos", "tok-1", form, { host: "video" });
  ok(up.host === "video" && up.phase === "transfer" && up.bytes === 5, "upload: host, text fields and the file part");
  ok(!("access_token" in meta.calls.at(-1)!.params) && meta.calls.at(-1)!.token === "tok-1", "upload: a token in the caller's form is dropped; only the token argument is sent");
  meta.on("POST", "pg/messages", (c) => (c.json && (c.json as { ok?: boolean }).ok ? { message_id: "m1" } : { recipient_id: "r" }));
  ok((await graph.postJson<{ message_id: string }>("pg/messages", "t", { ok: true }, { requireField: "message_id" })).message_id === "m1", "requireField: present, the answer comes back");
  const noId = await catchErr(graph.postJson("pg/messages", "t", {}, { requireField: "message_id", fallback: (s) => `Send failed (${s}).` }));
  ok(noId.kind === "refused" && noId.status === 200 && noId.message === "Send failed (200).", "requireField: missing on a 2xx is a refusal with the real status");
  meta.restore();

  // ── The one error type ──
  meta = installFakeGraph();
  meta.on("GET", "refused", metaError(100, "Invalid parameter", { subcode: 1885183, userTitle: "Ad set issue", userMessage: "Pick a placement.", errorData: { blame_field_specs: [["targeting"]] }, fbtraceId: "TR1" }));
  const r = await catchErr(graph.get("refused", "t"));
  ok(r instanceof MetaApiError && r.kind === "refused", "refusal: a MetaApiError of kind refused");
  ok(r.message === "Pick a placement." && r.metaMessage === "Invalid parameter" && r.userTitle === "Ad set issue", "refusal: the user message first, Meta's message kept");
  ok(r.code === 100 && r.subcode === 1885183 && r.status === 400 && r.fbtraceId === "TR1", "refusal: codes, status and trace kept");
  ok(JSON.stringify(r.errorData) === '{"blame_field_specs":[["targeting"]]}', "refusal: error_data kept");
  meta.on("GET", "on-a-200", fakeReply(200, { error: { message: "Rides on a 200", code: 2 } }));
  ok((await catchErr(graph.get("on-a-200", "t"))).message === "Rides on a 200", "an error body on a 200 is a refusal");
  meta.on("GET", "bare-500", fakeReply(500, "upstream down"));
  const bare = await catchErr(graph.get("bare-500", "t"));
  ok(bare.message === "Meta bare-500 failed (500)." && bare.body === "upstream down" && bare.code === null, "no reason: the default message, the raw body kept");
  ok((await catchErr(graph.get("bare-500", "t", {}, { fallback: (s) => `Lead fetch failed (${s})` }))).message === "Lead fetch failed (500)", "no reason: the caller's fallback");
  meta.on("GET", "plain-text-200", "not json");
  ok(JSON.stringify(await graph.get("plain-text-200", "t")) === "{}", "a 200 that is not JSON reads as {}");
  meta.on("GET", "down", () => {
    throw new TypeError("fetch failed");
  });
  const down = await catchErr(graph.get("down", "t"));
  ok(down.kind === "network" && down.message === "fetch failed" && down.status === 0, "network: kind network, the reason kept");
  meta.on("GET", "hangs", () => new Promise(() => undefined));
  // AbortSignal.timeout's timer does not hold the process open; the server's does not need it to.
  const keepAlive = setInterval(() => undefined, 1000);
  const t0 = Date.now();
  const hung = await catchErr(graph.get("hangs", "t", {}, { timeoutMs: 30 }));
  clearInterval(keepAlive);
  ok(hung.kind === "timeout" && Date.now() - t0 < 2000, "timeout: given up at the call's limit");
  ok(!isConnectionRefused(hung) && !isConnectionRefused(down), "a timeout or network failure is not a refused connection");
  meta.restore();

  // ── Paging ──
  meta = installFakeGraph();
  meta.on("GET", "act_1/ads", (c) => {
    if (!c.params.after) return { data: [{ id: "a1" }], paging: { next: `${GRAPH_BASE}/act_1/ads?limit=2&after=P2&access_token=leaked` } };
    if (c.params.after === "P2") return { data: [{ id: "a2" }], paging: { next: "https://elsewhere.example/act_1/ads?after=P3" } };
    return { data: [{ id: "never" }] };
  });
  const realWarn = console.warn;
  const warned: string[] = [];
  console.warn = (...args: unknown[]) => void warned.push(args.map(String).join(" "));
  const all = await graph.pages<{ id: string }>("act_1/ads", "tok-p", { limit: "2" });
  console.warn = realWarn;
  ok(all.map((a) => a.id).join(",") === "a1,a2", "pages: next links followed on the Graph host only");
  ok(warned.length === 1 && warned[0].includes("act_1/ads") && !warned[0].includes("elsewhere") && !warned[0].includes("tok-p"), "pages: a dropped next link is warned by path only");
  ok(meta.calls[1].params.after === "P2" && meta.calls[1].token === "tok-p" && !("access_token" in meta.calls[1].params), "pages: the next link's params, with the caller's token");
  meta.on("GET", "loop", { data: [{ id: "x" }], paging: { next: `${GRAPH_BASE}/loop?after=again` } });
  ok((await graph.pages("loop", "t", {}, { maxPages: 3 })).length === 3, "pages: bounded by maxPages");
  meta.restore();

  // ── A refused connection marks the grant or Page ──
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const grants = requireLocal("./grants") as typeof import("./grants");
  const pages = requireLocal("./pages") as typeof import("./pages");
  const health = requireLocal("./health") as typeof import("./health");
  const slug = "graph-client-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite.prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id").get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const PAGE = "880000000000077";
  try {
    grants.saveGrant(tid, "EAAtokgraph0000000000000000000000", "system_user", null, 1);
    controlSqlite.prepare("INSERT INTO facebook_pages (tenant_id, page_id, page_name, page_access_token) VALUES (?, ?, ?, ?)").run(tid, PAGE, "Test Page", pages.sealPageToken("EAAtokpage00000000000000000000000"));
    meta = installFakeGraph();
    meta.on("*", "bad-param", metaError(100, "Invalid parameter"));
    meta.on("*", "revoked", metaError(190, "Error validating access token", { subcode: 460 }));
    await catchErr(graph.get("bad-param", "t", {}, { connection: { grantOf: tid } }));
    ok(health.connectionProblems(tid).length === 0, "a refusal about one call marks nothing");
    await catchErr(graph.get("revoked", "t"));
    ok(health.connectionProblems(tid).length === 0, "no connection named: nothing marked");
    const revoked = await catchErr(graph.post("revoked", "t", {}, { connection: { grantOf: tid } }));
    ok(isConnectionRefused(revoked) && revoked.subcode === 460, "the refusal still reaches the caller");
    ok(health.connectionProblems(tid).some((p) => p.kind === "ads"), "grant: marked for reconnect");
    await catchErr(graph.get("revoked", "t", {}, { connection: { pageId: PAGE } }));
    ok(health.connectionProblems(tid).some((p) => p.kind === "page"), "Page: marked for reconnect");
    meta.restore();
  } finally {
    controlSqlite.prepare("DELETE FROM facebook_pages WHERE page_id = ?").run(PAGE);
    controlSqlite.prepare("DELETE FROM meta_grants WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenant_alerts WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
  }

  // ── The HTTP adapter's wire format (a stand-in fetch, never Meta) ──
  const seen: Array<{ url: URL; init: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: new URL(String(input)), init: init ?? {} });
    return new Response(JSON.stringify({ id: "1" }), { status: 200 });
  }) as typeof fetch;
  await graph.get("me/accounts", "tok-g", { fields: "id" });
  await graph.post("601", "tok-p", { status: "PAUSED" });
  await graph.postJson("px/events", "tok-j", { data: [] });
  await graph.del("c9", "tok-d");
  const f = new FormData();
  f.set("upload_phase", "start");
  await graph.upload("act_1/advideos", "tok-u", f, { host: "video" });
  await graph.get("oauth/access_token", null, { client_id: "app" });
  const mf = new FormData();
  mf.set("recipient", '{"id":"1"}');
  await graph.upload("pg/messages", "tok-m", mf);
  const [g, p, j, d, u, o, m] = seen;
  ok(m.url.searchParams.get("access_token") === "tok-m" && !(m.init.body as FormData).has("access_token") && (m.init.body as FormData).get("recipient") === '{"id":"1"}', "http upload on the Graph host: token in the query, as Messenger files always went");
  ok(g.url.href.startsWith(`${GRAPH_BASE}/me/accounts?`) && g.url.searchParams.get("access_token") === "tok-g" && g.url.searchParams.get("fields") === "id" && g.init.method === "GET", "http GET: token and params in the query");
  ok(!p.url.search && p.init.method === "POST" && new URLSearchParams(String(p.init.body)).get("access_token") === "tok-p" && new URLSearchParams(String(p.init.body)).get("status") === "PAUSED", "http POST: token and params in the form body");
  ok(j.url.searchParams.get("access_token") === "tok-j" && (j.init.headers as Record<string, string>)["Content-Type"] === "application/json" && String(j.init.body) === '{"data":[]}', "http postJson: token in the query, JSON body");
  ok(d.init.method === "DELETE" && d.url.searchParams.get("access_token") === "tok-d", "http DELETE: token in the query");
  ok(u.url.host === "graph-video.facebook.com" && u.init.body instanceof FormData && [...(u.init.body as FormData).keys()][0] === "access_token", "http upload: the video host, the token as the first form field");
  ok(!o.url.searchParams.has("access_token"), "http: a null token is not sent");
  ok(seen.every((s) => s.init.signal instanceof AbortSignal), "http: every call has a time limit");

  globalThis.fetch = realFetch;

  // ── The seam is closed in production ──
  const env = process.env as Record<string, string | undefined>;
  const prevEnv = env.NODE_ENV;
  env.NODE_ENV = "production";
  let refusedSwap = false;
  try {
    installFakeGraph();
  } catch {
    refusedSwap = true;
  }
  env.NODE_ENV = prevEnv;
  if (prevEnv === undefined) delete env.NODE_ENV;
  ok(refusedSwap, "the transport cannot be swapped in production");

  console.log(`graph client: ${passed} checks passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * The fake Meta adapter for the Graph client's transport seam (graph.ts).
 * Tests only: it records every call and replays scripted answers by method
 * and path, so no test reaches the real Meta.
 *
 *   const meta = installFakeGraph();
 *   meta.on("GET", "act_77/ads", { data: [...] });
 *   meta.on("POST", /\/adsets$/, (call) => ({ id: "601" }));
 *   meta.on("GET", "me", metaError(190, "Error validating access token"));
 *   ...
 *   meta.restore();
 *
 * A reply is the JSON body of a 200 answer, `fakeReply(status, body)` for
 * any other status (a string body is sent as is), or a function of the call
 * returning either. A function that throws is a network failure; one that
 * never resolves is a call Meta never answers (the client's time limit ends
 * it). The latest matching route wins; with none, `handler` (if given)
 * answers; otherwise a 404 Graph error.
 */
import { setGraphTransport, type GraphRequest, type GraphReply } from "./graph";

export interface FakeGraphCall {
  method: GraphRequest["method"];
  host: GraphRequest["host"];
  path: string;
  /** How the params travelled: the query (GET, DELETE), a form body (post), JSON (postJson) or multipart (upload). */
  body: "query" | "form" | "json" | "multipart";
  /** Query or form fields (multipart text fields included), never the token. */
  params: Record<string, string>;
  /** postJson's body. */
  json?: unknown;
  /** upload's file part, if any. */
  file?: { field: string; name: string; type: string; size: number };
  token: string | null;
  /** The call's time limit. */
  timeoutMs: number;
}

const STATUS = Symbol("fakeGraphStatus");
type StatusReply = { [STATUS]: true; status: number; body: unknown };

export type FakeReply = unknown;
type Route = { method: string; path: string | RegExp; reply: FakeReply | ((call: FakeGraphCall) => FakeReply | Promise<FakeReply>) };

/** An answer with this status and body (a string body is sent as is). */
export function fakeReply(status: number, body: unknown): StatusReply {
  return { [STATUS]: true, status, body };
}

/** Meta's error answer. */
export function metaError(code: number | null, message: string, opts: { status?: number; subcode?: number; userTitle?: string; userMessage?: string; errorData?: unknown; fbtraceId?: string } = {}): StatusReply {
  return fakeReply(opts.status ?? 400, {
    error: {
      message,
      ...(code !== null ? { code } : {}),
      ...(opts.subcode !== undefined ? { error_subcode: opts.subcode } : {}),
      ...(opts.userTitle ? { error_user_title: opts.userTitle } : {}),
      ...(opts.userMessage ? { error_user_msg: opts.userMessage } : {}),
      ...(opts.errorData !== undefined ? { error_data: opts.errorData } : {}),
      fbtrace_id: opts.fbtraceId ?? "fake-trace",
    },
  });
}

export interface FakeGraph {
  /** Every call the client made, in order. */
  calls: FakeGraphCall[];
  /** Script an answer for a method ("*" for any) and a path (exact, or a pattern). */
  on(method: GraphRequest["method"] | "*", path: string | RegExp, reply: (call: FakeGraphCall) => unknown): FakeGraph;
  on(method: GraphRequest["method"] | "*", path: string | RegExp, reply: FakeReply): FakeGraph;
  /** Put the real transport back. */
  restore(): void;
}

function recordOf(req: GraphRequest): FakeGraphCall {
  const body = req.form ? "multipart" : req.json !== undefined ? "json" : req.method === "POST" ? "form" : "query";
  const rec: FakeGraphCall = { method: req.method, host: req.host, path: req.path, body, params: { ...req.params }, token: req.token, timeoutMs: req.timeoutMs };
  if (req.json !== undefined) rec.json = req.json;
  if (req.form) {
    for (const [k, v] of req.form.entries()) {
      if (typeof v === "string") rec.params[k] = v;
      else rec.file = { field: k, name: (v as File).name ?? "", type: v.type, size: v.size };
    }
  }
  return rec;
}

function toReply(r: unknown): GraphReply {
  const s = r && typeof r === "object" && STATUS in (r as object) ? (r as StatusReply) : null;
  const status = s ? s.status : 200;
  const body = s ? s.body : r;
  return { status, text: typeof body === "string" ? body : JSON.stringify(body ?? {}) };
}

/** Swap the Graph transport for a fake Meta. `handler` answers what no route does. */
export function installFakeGraph(handler?: (call: FakeGraphCall) => FakeReply | Promise<FakeReply>): FakeGraph {
  const routes: Route[] = [];
  const calls: FakeGraphCall[] = [];
  const restore = setGraphTransport(async (req) => {
    const rec = recordOf(req);
    calls.push(rec);
    const route = [...routes].reverse().find((r) => (r.method === "*" || r.method === req.method) && (typeof r.path === "string" ? r.path === req.path : r.path.test(req.path)));
    const answer = route ? route.reply : handler ?? metaError(100, `No fake answer for ${req.method} ${req.path}`, { status: 404 });
    const out = typeof answer === "function" ? await (answer as (c: FakeGraphCall) => unknown)(rec) : answer;
    return toReply(out);
  });
  const fake: FakeGraph = {
    calls,
    on(method: GraphRequest["method"] | "*", path: string | RegExp, reply: Route["reply"]) {
      routes.push({ method, path, reply });
      return fake;
    },
    restore,
  };
  return fake;
}

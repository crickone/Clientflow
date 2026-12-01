/**
 * The Meta Graph client: the one module that talks to Meta's Graph API.
 *
 * Interface (what a caller must know):
 *   graph.get / post / postJson / del / pages / upload, each with the path
 *   under the versioned base ("act_1/ads", "123/messages"), the access token
 *   the caller already resolved, the params, and options.
 *   - Params: undefined values are dropped, non-strings are sent as JSON.
 *     GET and DELETE send them in the query; post sends them form-encoded;
 *     postJson sends a JSON body (token in the query); upload sends a
 *     multipart form (token as its first field).
 *   - A call succeeds when Meta answers 2xx with no `error` in the body, and
 *     resolves to the parsed body ({} when it was not JSON).
 *   - Every failure is ONE error type, MetaApiError: `kind` "refused" (Meta
 *     answered with an error: code, subcode, user title/message, fbtrace_id,
 *     error_data kept), "timeout" (no answer within the time limit) or
 *     "network" (Meta could not be reached).
 *   - ONE time limit: DEFAULT_GRAPH_TIMEOUT_MS, overridable per call.
 *   - `connection`: whose connection the token is. When Meta refuses the
 *     connection itself (isConnectionRefused), the grant or Page is marked
 *     for reconnect (health.ts) before the error is thrown.
 *   - pages() follows Meta's `paging.next` links, only on the Graph host,
 *     up to `maxPages` (default 20), and returns every page's `data`.
 *   - Tokens are never logged and never put in an error message.
 *
 * Seam: the transport. In production the HTTP adapter (fetch); in tests the
 * fake Meta adapter (fakeGraph.ts) installed with setGraphTransport.
 *
 * No `server-only`: tests import it.
 */

/**
 * The one Graph API version every Meta call in the app uses. Meta retires a
 * version about two years after release (v21.0 dies 2027-01-21), so bump it
 * here, not per call site.
 */
export const GRAPH_VERSION = "v26.0";
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
/** Meta's host for video uploads in pieces. */
const GRAPH_VIDEO_BASE = `https://graph-video.facebook.com/${GRAPH_VERSION}`;

/** How long one Graph call may take unless the caller says otherwise. */
export const DEFAULT_GRAPH_TIMEOUT_MS = 30_000;

// ── The one error type ──────────────────────────────────────────────────────

export type MetaErrorKind = "refused" | "timeout" | "network";

export interface MetaErrorDetail {
  kind?: MetaErrorKind;
  /** Meta's `error.message` (developer text). */
  metaMessage?: string | null;
  /** Meta's `error_user_title` / `error_user_msg` (text meant for people). */
  userTitle?: string | null;
  userMessage?: string | null;
  fbtraceId?: string | null;
  /** Meta's `error_data` (names the offending field), as sent. */
  errorData?: unknown;
  /** The raw body (first 500 characters) when Meta's answer was not a Graph error. */
  body?: string | null;
}

/**
 * An error from a Graph call, with Meta's codes kept, so callers can tell
 * "Meta refused this connection" from a one-off failure.
 */
export class MetaApiError extends Error {
  readonly kind: MetaErrorKind;
  readonly metaMessage: string | null;
  readonly userTitle: string | null;
  readonly userMessage: string | null;
  readonly fbtraceId: string | null;
  readonly errorData: unknown;
  readonly body: string | null;
  constructor(
    message: string,
    readonly code: number | null,
    readonly subcode: number | null,
    readonly status: number,
    detail: MetaErrorDetail = {},
  ) {
    super(message);
    this.name = "MetaApiError";
    this.kind = detail.kind ?? "refused";
    this.metaMessage = detail.metaMessage ?? null;
    this.userTitle = detail.userTitle ?? null;
    this.userMessage = detail.userMessage ?? null;
    this.fbtraceId = detail.fbtraceId ?? null;
    this.errorData = detail.errorData;
    this.body = detail.body ?? null;
  }
}

/**
 * Whether Meta refused the CONNECTION itself, which only a reconnect fixes:
 * the token is invalid or expired (190, 102: the person removed the app,
 * changed their password, or lost admin on the Page), or the app lacks a
 * permission the call needs (10, 200-299). Anything else (a bad image, a
 * rate limit, a closed messaging window) is about that one call.
 */
export function isConnectionRefused(err: unknown): boolean {
  if (!(err instanceof MetaApiError) || err.code === null) return false;
  return err.code === 190 || err.code === 102 || err.code === 10 || (err.code >= 200 && err.code <= 299);
}

type GraphErrorBody = {
  message?: string;
  error_user_msg?: string;
  error_user_title?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
  error_data?: unknown;
};

/** Meta's refusal as a MetaApiError: its user message, else its message, else `fallback`. */
function refusalOf(json: unknown, text: string, status: number, fallback: string): MetaApiError {
  const e = (json as { error?: GraphErrorBody } | null)?.error;
  const graphError = e && typeof e === "object" ? e : undefined;
  return new MetaApiError(graphError?.error_user_msg || graphError?.message || fallback, graphError?.code ?? null, graphError?.error_subcode ?? null, status, {
    kind: "refused",
    metaMessage: graphError?.message ?? null,
    userTitle: graphError?.error_user_title ?? null,
    userMessage: graphError?.error_user_msg ?? null,
    fbtraceId: graphError?.fbtrace_id ?? null,
    errorData: graphError?.error_data,
    body: graphError ? null : text.slice(0, 500),
  });
}

// ── The seam: transport ─────────────────────────────────────────────────────

export interface GraphRequest {
  method: "GET" | "POST" | "DELETE";
  /** "video" is graph-video.facebook.com (resumable video uploads). */
  host: "graph" | "video";
  /** Under the versioned base, no leading slash: "act_1/ads". */
  path: string;
  /** Null only for the OAuth code exchange, which authenticates with the app secret. */
  token: string | null;
  /** Query for GET/DELETE and postJson; the form body for post. Never holds the token. */
  params: Record<string, string>;
  /** postJson: the JSON body. */
  json?: unknown;
  /** upload: the multipart form (without the token). */
  form?: FormData;
  /** The call's time limit, and the signal that aborts when it passes. */
  timeoutMs: number;
  signal: AbortSignal;
}

/** Meta's raw answer: the status and the body text. */
export interface GraphReply {
  status: number;
  text: string;
}

export type GraphTransport = (req: GraphRequest) => Promise<GraphReply>;

/** The production adapter: one fetch per request. */
const httpTransport: GraphTransport = async (req) => {
  const base = req.host === "video" ? GRAPH_VIDEO_BASE : GRAPH_BASE;
  const withToken = (p: Record<string, string>) => (req.token === null ? p : { ...p, access_token: req.token });
  let url = `${base}/${req.path}`;
  const init: RequestInit = { method: req.method, signal: req.signal };
  if (req.form) {
    // As each upload has always sent it: on the video host the token is the
    // first form field (Meta's resumable upload); on the Graph host (a
    // Messenger file) it is in the query string.
    const form = new FormData();
    if (req.host === "video" && req.token !== null) form.set("access_token", req.token);
    for (const [k, v] of req.form.entries()) form.append(k, v);
    if (req.host !== "video") url += `?${new URLSearchParams(withToken(req.params))}`;
    init.body = form;
  } else if (req.json !== undefined) {
    url += `?${new URLSearchParams(withToken(req.params))}`;
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(req.json);
  } else if (req.method === "POST") {
    init.body = new URLSearchParams(withToken(req.params));
  } else {
    url += `?${new URLSearchParams(withToken(req.params))}`;
  }
  const res = await fetch(url, init);
  return { status: res.status, text: await res.text().catch(() => "") };
};

let transport: GraphTransport = httpTransport;

/** Swap the transport (the fake Meta adapter in tests). Returns a function that puts the previous one back. Refused in production. */
export function setGraphTransport(next: GraphTransport): () => void {
  if (process.env.NODE_ENV === "production") throw new Error("The Graph transport cannot be swapped in production.");
  const prev = transport;
  transport = next;
  return () => {
    transport = prev;
  };
}

// ── The interface ───────────────────────────────────────────────────────────

export type GraphParams = Record<string, unknown>;

export interface GraphOptions {
  /** Time limit for this call. Default DEFAULT_GRAPH_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Whose connection the token is: a refused connection marks it for reconnect. */
  connection?: { grantOf: number } | { pageId: string };
  /** The message when Meta refuses without giving a reason. Default "Meta <path> failed (<status>)." */
  fallback?: (status: number) => string;
  /** A field the answer must carry: a 2xx without it is a refusal too (with the `fallback` message and the real status). */
  requireField?: string;
}

function flatten(params: GraphParams | undefined): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || k === "access_token") continue;
    flat[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  return flat;
}

async function noteRefusal(connection: GraphOptions["connection"], err: MetaApiError): Promise<void> {
  if (!connection || !isConnectionRefused(err)) return;
  try {
    // Loaded on a refusal only: health.ts reads the control database.
    const health = await import("./health");
    if ("grantOf" in connection) await health.noteGrantRefusal(connection.grantOf, err);
    else await health.notePageRefusal(connection.pageId, err);
  } catch {
    // Marking the connection is best-effort; the caller still gets Meta's refusal.
  }
}

async function call<T>(base: Omit<GraphRequest, "signal" | "timeoutMs">, opts: GraphOptions = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_GRAPH_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const req: GraphRequest = { ...base, timeoutMs, signal };
  let reply: GraphReply;
  try {
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      reply = await Promise.race([transport(req), aborted]);
    } finally {
      signal.removeEventListener("abort", onAbort);
      aborted.catch(() => undefined);
    }
  } catch (e) {
    const timedOut = signal.aborted || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"));
    const message = e instanceof Error ? e.message : String(e);
    const err = new MetaApiError(message, null, null, 0, { kind: timedOut ? "timeout" : "network" });
    if (e instanceof Error) err.cause = e;
    throw err;
  }
  let json: unknown = {};
  try {
    json = reply.text ? JSON.parse(reply.text) : {};
  } catch {
    json = {};
  }
  if (json === null || typeof json !== "object") json = {};
  const ok = reply.status >= 200 && reply.status < 300;
  const missing = opts.requireField !== undefined && !(json as Record<string, unknown>)[opts.requireField];
  if (!ok || (json as { error?: unknown }).error || missing) {
    const fallback = opts.fallback ? opts.fallback(reply.status) : `Meta ${req.path} failed (${reply.status}).`;
    const err = refusalOf(json, reply.text, reply.status, fallback);
    await noteRefusal(opts.connection, err);
    throw err;
  }
  return json as T;
}

/** The page after this one, when Meta's next link is on the Graph host: its path and params (token removed). */
function nextPage(next: unknown): { path: string; params: Record<string, string> } | null {
  if (typeof next !== "string" || !next.startsWith(`${GRAPH_BASE}/`)) return null;
  let url: URL;
  try {
    url = new URL(next);
  } catch {
    return null;
  }
  const params = Object.fromEntries(url.searchParams.entries());
  delete params.access_token;
  return { path: url.pathname.replace(/^\/[^/]+\//, ""), params };
}

export const graph = {
  get<T = Record<string, unknown>>(path: string, token: string | null, params?: GraphParams, opts?: GraphOptions): Promise<T> {
    return call<T>({ method: "GET", host: "graph", path, token, params: flatten(params) }, opts);
  },

  /** POST, form-encoded (token in the body). */
  post<T = Record<string, unknown>>(path: string, token: string, params?: GraphParams, opts?: GraphOptions): Promise<T> {
    return call<T>({ method: "POST", host: "graph", path, token, params: flatten(params) }, opts);
  },

  /** POST a JSON body (token in the query). */
  postJson<T = Record<string, unknown>>(path: string, token: string, body: unknown, opts?: GraphOptions): Promise<T> {
    return call<T>({ method: "POST", host: "graph", path, token, params: {}, json: body }, opts);
  },

  del<T = Record<string, unknown>>(path: string, token: string, params?: GraphParams, opts?: GraphOptions): Promise<T> {
    return call<T>({ method: "DELETE", host: "graph", path, token, params: flatten(params) }, opts);
  },

  /** POST a multipart form (a file, or a piece of a video upload). */
  upload<T = Record<string, unknown>>(path: string, token: string, form: FormData, opts: GraphOptions & { host?: "graph" | "video" } = {}): Promise<T> {
    // The token travels only as the `token` argument, as with params.
    const clean = new FormData();
    for (const [k, v] of form.entries()) if (k !== "access_token") clean.append(k, v);
    return call<T>({ method: "POST", host: opts.host ?? "graph", path, token, params: {}, form: clean }, opts);
  },

  /** Every page of a list edge: each page's `data`, following Meta's next links on the Graph host. */
  async pages<T>(path: string, token: string, params?: GraphParams, opts: GraphOptions & { maxPages?: number } = {}): Promise<T[]> {
    const out: T[] = [];
    let at: { path: string; params: Record<string, string> } | null = { path, params: flatten(params) };
    for (let i = 0; at && i < (opts.maxPages ?? 20); i++) {
      const page: { data?: T[]; paging?: { next?: unknown } } = await call({ method: "GET", host: "graph", path: at.path, token, params: at.params }, opts);
      out.push(...(page.data ?? []));
      const next = page.paging?.next;
      at = nextPage(next);
      // Named by path only: a next link carries the token.
      if (!at && typeof next === "string") console.warn(`[graph] ${path}: Meta's next page is not on the Graph host; stopped paging.`);
    }
    return out;
  },
};

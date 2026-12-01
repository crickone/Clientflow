# Deepening #4: Meta Graph client

Status: DONE.
Branch: worktree-agent-a438c84b6acfa664b (base 027b37f5).

## The module

`app/src/lib/facebook/graph.ts` is now the deep module (the Meta Graph client
in CONTEXT.md). Interface:

- `graph.get / post / postJson / del / upload / pages`, each with the path
  under the versioned base, the access token the caller already resolved,
  params and options. Params: undefined dropped, non-strings sent as JSON.
- One time limit: `DEFAULT_GRAPH_TIMEOUT_MS` = 30 s, `opts.timeoutMs`
  overrides per call. The limit holds even if the transport ignores the
  abort signal (the client races it).
- One error type: `MetaApiError` with `kind` "refused" | "timeout" |
  "network", `code`, `subcode`, `status`, `userTitle`, `userMessage`,
  `metaMessage`, `fbtraceId`, `errorData`, and the raw `body` when Meta's
  answer was not a Graph error. A 2xx with an `error` body is a refusal.
- `opts.connection: { grantOf } | { pageId }`: a refused connection
  (`isConnectionRefused`) marks the grant or Page for reconnect (health.ts,
  loaded only on a refusal) before the error is thrown.
- `opts.fallback(status)`: the message when Meta gives no reason.
- `pages()` follows `paging.next` only on the Graph host, token stripped
  from the link and re-added from the caller, up to `maxPages` (20).
- Tokens never logged and never in an error message.

Seam: the transport (`setGraphTransport`). Two adapters: the HTTP adapter
(private to graph.ts, fetch) and the fake Meta adapter
`app/src/lib/facebook/fakeGraph.ts` (`installFakeGraph`, `fakeReply`,
`metaError`): records every call (method, host, path, how params travelled,
params, JSON body, file part, token, time limit) and replays scripted answers
by method + path; a throwing reply is a network failure, a never-resolving
one a timeout.

## Callers migrated (no direct Graph fetch left in src)

| Caller | Old limit | New limit |
|---|---|---|
| lib/ads/service.ts (all ads calls, video upload) | 120 s | 120 s (META_TIMEOUT, unchanged) |
| lib/facebook/capi.ts events send + Pixel stats | 15 s | 15 s |
| lib/campaigns/metaSpend.ts | 10 s | 10 s |
| lib/social/dm.ts file sends | 60 s | 60 s |
| lib/social/dm.ts text sends | undici default 300 s | 60 s (same as files, same plain timeout message) |
| lib/social/dm.ts profile + conversation reads | undici default 300 s | 30 s |
| lib/ads/accountInsights.ts (4 reads per account) | undici default 300 s | 60 s |
| lib/facebook/pages.ts subscribe, unsubscribe, lead fetch | undici default 300 s | 30 s |
| lib/facebook/grants.ts discovery reads | undici default 300 s | 30 s |
| lib/facebook/oauth.ts token exchange, debug_token | undici default 300 s | 30 s |
| lib/social/publisher.ts posts | undici default 300 s | 120 s (explicit: a post Meta finishes after the limit would invite a duplicate) |
| lib/social/metrics.ts | undici default 300 s | 30 s |
| lib/research/adLibrary.ts | undici default 300 s | 60 s |

("undici default 300 s": these calls set no signal, so only Node's fetch
header/body timeouts of 300 s applied.)

Each caller keeps what it returns or throws to its callers: service.ts still
throws AdsError with the same messages and log lines; capi records the same
statuses and messages; metaSpend keeps its fail-soft result; grants/oauth
still throw plain Errors (network failures as the underlying error);
adLibrary keeps its `{ok:false,error}` strings; publisher keeps its
"Facebook: ..." / "Instagram: ..." errors; dm keeps the HUMAN_AGENT,
reconnect and one-minute messages.

Refusal noting: service.ts, accountInsights.ts (grant) and publisher.ts
(Page) use the client's `connection`. dm.ts keeps its own notePageRefusal
(a HUMAN_AGENT window refusal carries code 10 and must not mark the Page),
leadQueue.ts keeps its own (it marks the Page only when the Page row
resolved). metaSpend never marked the grant and still does not.

## Deleted

- `metaApiError` (no caller builds a Graph error itself).
- service.ts: private `graph` fetch body, `metaFetch`, `readGraph`,
  `VIDEO_GRAPH_BASE`, its own refusal parsing and grant marking.
- accountInsights.ts `get`/`getAll` fetch and cursor loop; metaSpend
  `readAll` loop; grants `getJson`/`listAll` fetch loops; capi stats loop;
  adLibrary `readBody` and hand-built query string; publisher `graph` fetch.
- oauth.ts re-export of `GRAPH_BASE` (unused).
- Hand-built fetch fakes in 11 test files (below).

## Tests

New, through the interface: `graph.test.ts` (params, every error kind,
default and per-call limit, paging, connection marking, the HTTP adapter's
wire format against a stand-in fetch), `publisher.test.ts` (photo,
multi-photo, carousel, 120 s limit, refusals, Page marked).

Moved to the fake adapter (hand-built fetch fakes deleted):
accountInsights, metaCampaignLink, leadQueue, pageOwnership, postingPage,
capi, dmSend, adLibrary, controls, optimisation, libraryVideoAds.
Assertions that reached past the interface (the raw URL, the token in the
query string, "a signal exists") now assert path, params, token and the
call's time limit instead; capi.test and dmSend.test now check the exact
limits (15 s; 60 s files, 30 s text).

Kept on raw fetch: refresh.test (one fetch stub also stands in for Google
Places; its two ads_archive matchers now decode the query, since the client
form-encodes it), and the blanket "every fetch fails" guards in
conversionDefault, crmStage, view-content route, salesFunnel, noDuplicates,
fillLead (they cover non-Graph hosts too).

## Test and build summary

- `npm run typecheck`: clean after every step.
- `npm test`: 578/579 files pass. The one failure is
  src/lib/programs/memberPrograms.test.ts ("last time's weight is found
  under the library key too"), a file this work did not touch (the known
  worktree seed-data failure).
- `npx next build`: succeeds.
- Commits (oldest first): 6fb690c6, 62e06ceb, 1c969144, 02d08927, 6a0eedb9,
  6c3e0450, 5e7b178b, 5e2f3d90, 372cc9ed, 0a5b26bb, 9446c37e, plus this
  report.

## Concerns (behaviour not kept byte-identical)

1. Ads DELETE (service.ts, removing a half-made campaign after a failed
   launch): the token and params now go in the query string; before they
   were sent in a form body. Graph's DELETE takes them in the query.
   (Multipart uploads keep each old placement: the token in the query on
   the Graph host, Messenger files; the first form field on the video host,
   the ads resumable upload.)
2. Callers that only checked `res.ok` (grants, pages lead fetch and
   subscribe, publisher, metrics, dm profile reads, oauth) now treat a 2xx
   carrying an `error` body as a refusal.
3. Paging: accountInsights follows `paging.next` instead of re-sending with
   `cursors.after` (same pages, still at most 10); metaSpend and grants now
   follow next links only on the Graph host (capi already did).
4. Ad Library query encoding is form encoding (space as "+") instead of
   encodeURIComponent; same meaning to Meta. An empty non-JSON error body
   now falls back to "HTTP <status>" instead of the response's status text.
5. accountInsights marks a refused grant per read (including the fail-soft
   ads read) instead of once per account; alertTenantAdmins claims its slot
   atomically, so still one email.
6. Time limits shorter than Node's 300 s default where a call set none
   (table above). A dm text send that times out says "Messenger took more
   than a minute to take the message. Check the conversation before you
   send it again." (the file wording).
7. Network failures in pages.ts subscribe and fetchLeadAsInput, capi,
   publisher and metaSpend now surface as MetaApiError of kind network with
   the same message as the underlying error (all are caught and logged or
   stored by message).

## Review follow-ups (applied)

- upload(): token in the query on the Graph host, first form field on the
  video host; an access_token entry in the caller's form is dropped.
- dm: text sends take 60 s with the plain timeout message; a 2xx with no
  message_id is a refusal with Meta's real status (client option
  `requireField`), not a hard-coded 200.
- adLibrary and accountInsights reads: 60 s.
- pages(): a non-null next link off the Graph host is dropped with a
  console.warn naming the path only.
- setGraphTransport throws when NODE_ENV is "production" (the test runner
  leaves NODE_ENV unset).
- graph.test covers each of these (42 checks); dmSend, adLibrary and
  accountInsights tests check the new limits.

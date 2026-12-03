# Gemini 4 Live AI Phone Agent Implementation Plan

> **For agentic workers:** Follow task-by-task with TDD, exact file paths, and zero placeholders.

**Goal:** Replace ElevenLabs with Google Gemini 4 Live (`gemini-4-live`) + Twilio Media Streams inside our existing Railway app for outbound follow-up calls, inbound clinic reception, live human transfer, live calendar booking, and full call transcripts/metering.

**Architecture:** A thin Node entrypoint (`app/voice-gateway.mjs`) binds port 3000, proxies HTTP/SSE cleanly to Next.js standalone on `127.0.0.1:3001`, and handles `/api/voice/stream` WebSocket upgrades directly via pure-JS audio transcoding (`8 kHz mu-law <-> 8 kHz/24 kHz PCM16`) bridged to Gemini 4 Live `v1beta` `BidiGenerateContent`. All DB access, tenant resolution, live tools, and idempotent billing stay inside compiled TypeScript Next.js routes authenticated by a boot-generated internal secret.

**Tech Stack:** Node 22, Next.js 15 standalone, `ws`, Google Gemini Live API (`v1beta` `BidiGenerateContent`, `gemini-4-live`), Twilio Voice REST API & Media Streams, Drizzle ORM + better-sqlite3.

## Global Constraints

- Zero emojis anywhere (code, UI, logs, comments, docs, commits).
- Fail-closed multi-tenancy: never fall back to a default tenant on any webhook, inbound call, or WebSocket stream.
- All Twilio HTTP webhooks must verify `X-Twilio-Signature` with `crypto.timingSafeEqual`.
- All internal bridge routes must verify `x-voice-bridge-secret` with `crypto.timingSafeEqual`.
- Every async `<Button>` must pass `loading={...}` (`dohertyFeedback`); at most 1 primary `<Button>` per component (`emphasisBudget`).
- Keep `app/src/lib/voice/elevenlabs.ts` removed or unused and ensure every existing voice test remains green.

---

### Task 1: Pure Audio Codec & Gemini 4 Live Wire Protocol (TDD)
- **Create:** `app/voice-bridge/audioCodec.mjs`, `app/voice-bridge/geminiProtocol.mjs`, `app/src/lib/voice/audioCodec.test.ts`, `app/src/lib/voice/geminiProtocol.test.ts`
- **Verify:** `cd app && npm test -- src/lib/voice/audioCodec.test.ts && npm test -- src/lib/voice/geminiProtocol.test.ts`

### Task 2: Twilio Client, Stream Tokens & Control-Plane Phone Routing (TDD)
- **Create:** `app/src/lib/voice/twilio.ts`, `app/src/lib/voice/streamToken.ts`, `app/src/lib/voice/phoneRoutes.ts`, `app/src/lib/voice/twilio.test.ts`, `app/src/lib/voice/streamToken.test.ts`
- **Modify:** `app/src/lib/db/control.ts` (add `voice_phone_routes` table)
- **Verify:** `cd app && npm test -- src/lib/voice/twilio.test.ts && npm test -- src/lib/voice/streamToken.test.ts`

### Task 3: Voice Config, Live Tools, Post-Call Finalizer & Outbound Dialler
- **Create:** `app/src/lib/voice/completeCall.ts`
- **Modify:** `app/src/lib/voice/config.ts`, `app/src/lib/voice/dial.ts`, `app/src/lib/voice/liveBooking.ts`, `app/src/lib/voice/liveBookingModel.ts`
- **Verify:** `cd app && npm test -- src/lib/voice/calls.test.ts && npm test -- src/lib/voice/liveBookingModel.test.ts && npm test -- src/lib/voice/usage.test.ts && npm test -- src/lib/voice/flow.test.ts`

### Task 4: Twilio & Internal Bridge API Routes + Middleware
- **Create:** `app/src/app/api/voice/twiml/route.ts`, `app/src/app/api/voice/inbound/route.ts`, `app/src/app/api/voice/status/route.ts`, `app/src/app/api/voice/internal/session/route.ts`, `app/src/app/api/voice/internal/tool/route.ts`, `app/src/app/api/voice/internal/complete/route.ts`
- **Modify:** `app/src/middleware.ts` (allow `/api/voice/` public prefix for signature/secret-verified routes)
- **Remove legacy ElevenLabs files:** `app/src/lib/voice/elevenlabs.ts`, `app/src/app/api/voice/webhook/route.ts` (keep `/api/voice/tools/route.ts` removed or redirected if unused)

### Task 5: WebSocket Bridge Session & Single-Container Node Gateway + Dockerfile
- **Install:** `ws` (and `@types/ws` devDependency) in `app/package.json`
- **Create:** `app/voice-bridge/session.mjs`, `app/voice-gateway.mjs`
- **Modify:** `app/Dockerfile` (copy `voice-gateway.mjs`, `voice-bridge/`, and `node_modules/ws`, set `CMD ["node", "voice-gateway.mjs"]`)

### Task 6: Simplified Voice Settings UI + One-Click Test Call
- **Modify:** `app/src/app/settings/voice/actions.ts`, `app/src/app/settings/voice/page.tsx`, `app/src/components/settings/VoiceSettingsView.tsx`
- **Verify:** `emphasisBudget.app.test.ts`, `dohertyFeedback.test.ts`, `meteredGuard.test.ts`, `bundledSites.test.ts`, zero-emoji check, `npx tsc --noEmit`, `npx next build`.

### Task 7: Commit, Push, Deploy & Live Health Verification
- Commit cleanly on `main`, push to `origin main`, deploy via `cd app && railway up --detach`, wait via `schedule`, verify `SUCCESS` and live `200` on `/api/health` and `/login` (confirming HTTP proxying through `voice-gateway.mjs`).

# Gemini 4 Live AI Phone Agent Design

**Date:** 2026-12-03
**Status:** Approved
**Scope:** Replace ElevenLabs Conversational AI with Google's **Gemini 4 Live** (`gemini-4-live`, overridable via `GEMINI_LIVE_MODEL`) bridged directly to **Twilio Media Streams** inside our single Railway deployment — covering outbound lead follow-up calls, inbound clinic reception calls, live transfer to reception, real-time calendar booking, EU AI Act disclosure, transcripts/summaries, and minute-based metering.

---

## 1. Goals & Constraints

- **Single provider:** Cleanly replace ElevenLabs (`ELEVENLABS_API_KEY` / agent provisioning) with **Google Gemini Live + Twilio** (`GEMINI_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`).
- **Default model:** `gemini-4-live` (overridable via `GEMINI_LIVE_MODEL`, e.g. `gemini-3.8-live`) over `v1beta` `BidiGenerateContent` WebSocket.
- **Native 8 kHz telephony VAD:** Feed decoded Twilio 8 kHz PCM16 (`audio/pcm;rate=8000`) directly into Gemini 4 Live to take advantage of Google's upgraded telephony VAD for noisy phone lines, short answers, and instant barge-in. Downsample Gemini's 24 kHz PCM16 output 3:1 to 8 kHz G.711 mu-law back to Twilio.
- **Voice & accent picker:** Support Google's curated HD voices (`Aoede`, `Kore`, `Puck`, `Charon`, `Fenrir`, `Leda`, `Orus`, `Zephyr`) plus optional live `GET /v1beta/voices?type=prebuilt` lookup and valid BCP-47 `speechConfig.languageCode` (`en-GB`, `en-US`, `en-AU`).
- **Call flows supported:**
  1. Outbound manual calls (Lead "Call" button) and automated follow-up calls (`runner.ts`).
  2. Inbound clinic calls mapped per tenant by Twilio number (`voice_phone_routes`).
  3. Live transfer to reception (`transfer_to_human`) via Twilio REST Call Update (`<Dial>`), plus automatic fallback forwarding when a tenant's voice add-on is paused or out of credits.
  4. One-click **Send test call** in `Settings -> Voice` so owners can test their live AI agent on their own phone.
- **House rules:** Zero emojis anywhere; strict multi-tenant fail-closed isolation (no default-tenant fallback on webhooks or streams); idempotent call completion & billing; non-negotiable EU AI Act disclosure and clinic guardrails; `meteredGuard`, `emphasisBudget`, and `dohertyFeedback` compliance.

---

## 2. Architecture & Component Boundaries

### 2.1 Single-Container Runtime (`app/voice-gateway.mjs`)
- Runs as the Docker `CMD ["node", "voice-gateway.mjs"]` on `PORT` (default `3000`, `HOSTNAME=0.0.0.0`).
- Spawns Next.js standalone (`server.js`) as a child process on `127.0.0.1:3001` with a boot-generated random `INTERNAL_VOICE_BRIDGE_SECRET` (256-bit hex).
- Streams all normal HTTP / SSE / upload requests straight to `127.0.0.1:3001` via Node's native `http.request` piping (`req.pipe(proxyReq)` / `proxyRes.pipe(res)`), preserving all headers, cookies, redirects, and Next.js 15 standalone behavior.
- Intercepts WebSocket upgrades on `/api/voice/stream` via `ws.WebSocketServer({ noServer: true })` and runs `handleTwilioMediaStream(...)` from `app/voice-bridge/session.mjs`.
- Never opens SQLite directly — calls Next.js internal endpoints on `127.0.0.1:3001` authenticated with `x-voice-bridge-secret`.

### 2.2 Pure Audio & Protocol Modules (`app/voice-bridge/` + `app/src/lib/voice/`)
- `app/voice-bridge/audioCodec.mjs` (re-exported / typed for TS tests):
  - Pure-JS G.711 mu-law (ITU-T G.711) decode (`muLawToPcm16`) and encode (`pcm16ToMuLaw`).
  - Clean 3:1 low-pass-averaged downsampler (`pcm24kToMuLaw8k`) from Gemini's 24 kHz mono PCM16 to Twilio's 8 kHz mu-law.
  - Direct `muLaw8kToPcm8k` decoder for Gemini 4 Live's native `audio/pcm;rate=8000` telephony VAD.
- `app/voice-bridge/geminiProtocol.mjs`:
  - Pure builders & parsers for `v1beta` `BidiGenerateContent` WebSocket messages:
    - `buildSetupMessage(...)`: `model: "models/gemini-4-live"`, `generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } }, languageCode } }`, `systemInstruction`, `tools`, `inputAudioTranscription: {}`, `outputAudioTranscription: {}`, `sessionResumption: {}`, `contextWindowCompression: { slidingWindow: {} }`.
    - `buildAudioInputMessage(base64Pcm8k)`: `{ realtimeInput: { audio: { mimeType: "audio/pcm;rate=8000", data } } }`.
    - `buildOpeningTurnMessage(firstMessage)`: `{ clientContent: { turns: [{ role: "user", parts: [{ text: ... }] }], turnComplete: true } }` to trigger the mandatory EU AI opening line as soon as the caller picks up.
    - `buildToolResponseMessage(responses)`: `{ toolResponse: { functionResponses } }`.
    - `parseServerMessage(raw)`: extracts `setupComplete`, all `audioChunks` (base64 24 kHz PCM), `interrupted`, `inputTranscript`, `outputTranscript`, `toolCalls`, `goAway`, `sessionResumptionHandle`, and `turnComplete`.
- `app/voice-bridge/session.mjs`:
  - Bridges one Twilio Media Stream WebSocket <-> one Gemini Live WebSocket.
  - Verifies the stream token by calling `POST http://127.0.0.1:3001/api/voice/internal/session` on Twilio's `start` event.
  - Handles instant barge-in (`interrupted: true` -> sends `{ event: "clear", streamSid }` to Twilio).
  - Accumulates ordered dual-channel transcripts (`Caller:` / `Agent:`).
  - Executes non-blocking tool calls against `POST http://127.0.0.1:3001/api/voice/internal/tool`.
  - Handles graceful transfer (`transfer_to_human` waits briefly for the goodbye audio to flush, then triggers Twilio live `<Dial>` redirect) and clean hangup (`end_call`).
  - Handles `goAway` / `sessionResumptionHandle` reconnect seamlessly for longer calls.
  - Guarantees `POST http://127.0.0.1:3001/api/voice/internal/complete` fires once on call end.

### 2.3 Twilio & Voice Backend (`app/src/lib/voice/`)
- `app/src/lib/voice/twilio.ts`:
  - Raw `fetch` client (fail-soft, never throws — mirrors `elevenlabs.ts` contract).
  - `voiceConfigured()`: requires `GEMINI_API_KEY`, `TWILIO_ACCOUNT_SID`, and `TWILIO_AUTH_TOKEN`.
  - `verifyTwilioSignature(url, params, signature, authToken)`: official HMAC-SHA1 Twilio webhook verification with `crypto.timingSafeEqual`.
  - `placeOutboundCall(...)`: `POST /2010-04-01/Accounts/{SID}/Calls.json` with `From`, `To`, `Url`, `StatusCallback`, `StatusCallbackEvent` (`completed`, `busy`, `no-answer`, `failed`, `canceled`), `Record`, `TimeLimit`.
  - `transferLiveCall(callSid, transferTo, callerId)`: updates an active call with `<Response><Say>Putting you through now.</Say><Dial callerId="...">{transferTo}</Dial></Response>`.
  - `hangupLiveCall(callSid)`: updates active call to `Status=completed`.
  - `buildStreamTwiml(streamWsUrl, token)` and `buildDialTwiml(transferTo, callerId, message)` and `buildSayHangupTwiml(message)`: XML-escaped TwiML builders.
- `app/src/lib/voice/streamToken.ts`:
  - HMAC-SHA256 signed short-lived tokens (`ttl` 20 minutes) binding `{ callSid, tenantId, callId, direction, exp }` using `TWILIO_AUTH_TOKEN` / `SESSION_SECRET`.
- `app/src/lib/voice/phoneRoutes.ts` + control-plane `voice_phone_routes` table in `app/src/lib/db/control.ts`:
  - Maps normalized E.164 `phone_number` -> `tenant_id` (updated when a tenant saves `fromNumber` in `Settings -> Voice`), enabling fail-closed multi-tenant inbound routing.
- `app/src/lib/voice/config.ts`:
  - Updates `VoiceAgentConfig`: `fromNumber`, `voiceName` (default `"Aoede"`), `languageCode` (default `"en-GB"`), `inboundEnabled` (boolean), `transferNumber` (E.164 reception number), `recordCalls` (boolean, default `true`), `persona`, `inboundGreetingExtra` (optional).
  - Removes ElevenLabs `agentId` / `phoneNumberId` requirements: `isVoiceProvisioned()` is simply valid E.164 `fromNumber`!
  - Separate mandatory EU AI Act opening builders: `buildFirstMessage("outbound")` and `buildFirstMessage("inbound")`.
  - Updated `buildSystemPrompt(opts)` with lead/caller context, direction-aware instructions, and strict hard rules (including live `transfer_to_human` and `mark_do_not_call` behavior).
- `app/src/lib/voice/liveBooking.ts`:
  - Extends real-time tools to support `check_availability`, `book_appointment` (resolving `therapyName` to `therapyIds` cleanly when spoken by name!), `transfer_to_human`, `mark_do_not_call`, and `end_call`.
- `app/src/lib/voice/completeCall.ts`:
  - Shared idempotent post-call processor used by BOTH `/api/voice/internal/complete` (WebSocket close) AND `/api/voice/status` (Twilio StatusCallback fallback for `no-answer`/`busy`/`failed`):
    - Guarded `completeCall` update (`status = 'dialling'`).
    - Meters billable minutes via `meterVoiceCall`.
    - Saves transcript + summary onto the lead's timeline (`addMessage`), removes answered leads from retry queue, advances `onAnsweredStageRole` when configured.

### 2.4 HTTP Routes (`app/src/app/api/voice/`)
- `POST /api/voice/twiml` (public, `X-Twilio-Signature` verified + signed call token): returns `<Connect><Stream>` TwiML for outbound calls.
- `POST /api/voice/inbound` (public, `X-Twilio-Signature` verified): routes inbound calls by `To` -> `voice_phone_routes` -> tenant; matches/creates lead; checks `assertVoiceAllowed` (forwarding to `transferNumber` on unavailable/out-of-credits); returns `<Connect><Stream>` TwiML.
- `POST /api/voice/status` (public, `X-Twilio-Signature` verified): handles Twilio `StatusCallback` for `no-answer`, `busy`, `failed`, `canceled`, and `completed` (including recording URL if attached) via idempotent `finalizeVoiceCall`.
- `POST /api/voice/internal/session` (localhost bridge secret verified): verifies stream token, returns model, voice, language, system prompt, opening line, tool declarations, and `maxDurationSeconds`.
- `POST /api/voice/internal/tool` (localhost bridge secret verified): runs live tool calls inside `runWithTenant` (`check_availability`, `book_appointment`, `transfer_to_human`, `mark_do_not_call`, `end_call`).
- `POST /api/voice/internal/complete` (localhost bridge secret verified): idempotently saves transcript, outcome, duration, and meters minutes via `finalizeVoiceCall`.
- Keep `/api/voice/tools` updated or cleanly retired; update `PUBLIC_API_PREFIXES` in `app/src/middleware.ts` to `/api/voice/`.

### 2.5 Settings UI (`app/src/components/settings/VoiceSettingsView.tsx` + `app/src/app/settings/voice/`)
- Removes ElevenLabs "Phone number ID" and "Create/Update agent" button completely.
- Displays live connection status (`Gemini 4 Live + Twilio ready` / missing env hints), **Voice selector** (8 curated HD voices with character labels), **Accent / language selector** (`en-GB`, `en-US`, `en-AU`), **Twilio phone number**, **Inbound AI Reception toggle** + copyable inbound webhook URL (`https://app.adonisagent.ie/api/voice/inbound`), **Reception transfer number**, **Call recording toggle**, locked EU outbound/inbound opening lines, autosaved persona instructions, and a **Test call** card (`Send test call` to any E.164 phone number, using `<Button loading={...}>`).

---

## 3. Verification & Testing Plan

1. `app/src/lib/voice/audioCodec.test.ts` — G.711 mu-law round-trip accuracy, silence encoding, 24 kHz -> 8 kHz downsampling frame lengths and sine-wave preservation.
2. `app/src/lib/voice/twilio.test.ts` — `X-Twilio-Signature` verification (valid/invalid/query params), XML-safe TwiML builders, mocked REST `placeOutboundCall` and `transferLiveCall`.
3. `app/src/lib/voice/geminiProtocol.test.ts` — `BidiGenerateContent` setup JSON (`models/gemini-4-live`, `prebuiltVoiceConfig`, `languageCode`, `audio/pcm;rate=8000`, `NON_BLOCKING` tools), audio input payload, multi-part server response parsing, barge-in interruption, tool call/response round-trip.
4. `app/src/lib/voice/streamToken.test.ts` — HMAC sign/verify, tamper rejection, expiry rejection.
5. Existing `calls.test.ts`, `usage.test.ts`, `flow.test.ts`, `liveBookingModel.test.ts` + guard tests (`meteredGuard`, `emphasisBudget`, `dohertyFeedback`, `bundledSites`) + `npx tsc --noEmit` + `npx next build`.
6. Deploy to Railway, verify `SUCCESS`, verify `https://app.adonisagent.ie/api/health` returns `200`, and verify HTTP proxying through `voice-gateway.mjs` works identically on live production.

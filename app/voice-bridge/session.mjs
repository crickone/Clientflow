/**
 * Live Twilio Media Streams <-> Google Gemini 4 Live WebSocket session bridge.
 *
 * Pure Node + `ws`: zero SQLite imports. Calls Next.js localhost internal
 * endpoints authenticated with `x-voice-bridge-secret` for session config,
 * live calendar/transfer/opt-out tools, and idempotent post-call completion.
 */
import WebSocket from "ws";

import { createPcm24kToMuLaw8kConverter, muLaw8kBase64ToPcm8kBase64 } from "./audioCodec.mjs";
import {
  buildAudioInputMessage,
  buildGeminiWsUrl,
  buildOpeningTurnMessage,
  buildSetupMessage,
  buildToolResponseMessage,
  parseServerMessage,
} from "./geminiProtocol.mjs";

const BRIDGE_FETCH_TIMEOUT_MS = 15_000;

async function postInternal(baseUrl, secret, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRIDGE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-voice-bridge-secret": secret,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Append streamed incremental transcription chunks into clean speaker-labelled lines.
 */
function createTranscriptCollector() {
  const turns = [];
  let currentSpeaker = null;
  let currentText = "";

  function flush() {
    const clean = currentText.replace(/\s+/g, " ").trim();
    if (currentSpeaker && clean) {
      turns.push(`${currentSpeaker}: ${clean}`);
    }
    currentSpeaker = null;
    currentText = "";
  }

  return {
    push(speaker, chunk) {
      if (!chunk || !String(chunk).trim()) return;
      if (currentSpeaker && currentSpeaker !== speaker) {
        flush();
      }
      currentSpeaker = speaker;
      currentText += String(chunk);
    },
    endTurn() {
      flush();
    },
    toText() {
      flush();
      return turns.join("\n");
    },
  };
}

/**
 * Bridge one Twilio Media Stream WebSocket to Google Gemini 4 Live.
 */
export function handleTwilioMediaStream(twilioWs, opts) {
  const { internalBaseUrl, internalSecret, geminiApiKey, onClose } = opts;

  let streamSid = null;
  let callSid = "";
  let sessionMeta = null;
  let geminiWs = null;
  let geminiReady = false;
  let greetingSent = false;
  let closed = false;
  let completedSent = false;
  let resumeHandle = null;
  let reconnecting = false;
  let startedAtMs = Date.now();
  let finalOutcome = null;

  let pendingBridgeAction = null;
  let actionTimer = null;
  let maxDurationTimer = null;

  const converter = createPcm24kToMuLaw8kConverter();
  const transcript = createTranscriptCollector();

  function sendTwilio(obj) {
    if (twilioWs.readyState === WebSocket.OPEN) {
      twilioWs.send(JSON.stringify(obj));
    }
  }

  function sendGemini(obj) {
    if (geminiWs && geminiWs.readyState === WebSocket.OPEN) {
      geminiWs.send(JSON.stringify(obj));
    }
  }

  async function executePendingActionNow() {
    if (!pendingBridgeAction || !sessionMeta) return;
    const act = pendingBridgeAction;
    pendingBridgeAction = null;
    if (actionTimer) {
      clearTimeout(actionTimer);
      actionTimer = null;
    }
    await postInternal(internalBaseUrl, internalSecret, "/api/voice/internal/tool", {
      executeBridgeAction: {
        kind: act.kind,
        callSid: callSid || sessionMeta.callSid,
        transferTo: act.transferTo,
        callerId: act.callerId,
      },
    });
  }

  function schedulePendingAction(delayMs) {
    if (!pendingBridgeAction) return;
    if (actionTimer) clearTimeout(actionTimer);
    actionTimer = setTimeout(() => {
      void executePendingActionNow();
    }, delayMs);
  }

  async function finalizeOnce() {
    if (completedSent) return;
    completedSent = true;
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (actionTimer) {
      clearTimeout(actionTimer);
      actionTimer = null;
    }
    if (!sessionMeta) return;

    const durationSeconds = Math.max(0, Math.round((Date.now() - startedAtMs) / 1000));
    const transcriptText = transcript.toText();
    await postInternal(internalBaseUrl, internalSecret, "/api/voice/internal/complete", {
      tenantId: sessionMeta.tenantId,
      callId: sessionMeta.callId,
      callSid: callSid || sessionMeta.callSid,
      durationSeconds,
      transcript: transcriptText || null,
      outcome: finalOutcome,
    });
  }

  function closeAll() {
    if (closed) return;
    closed = true;
    if (geminiWs && (geminiWs.readyState === WebSocket.OPEN || geminiWs.readyState === WebSocket.CONNECTING)) {
      try {
        geminiWs.close();
      } catch {
        // ignore close errors
      }
    }
    if (twilioWs.readyState === WebSocket.OPEN || twilioWs.readyState === WebSocket.CONNECTING) {
      try {
        twilioWs.close();
      } catch {
        // ignore close errors
      }
    }
    void finalizeOnce().finally(() => {
      if (typeof onClose === "function") onClose();
    });
  }

  function connectGemini(isResume = false) {
    if (closed || !sessionMeta) return;
    const key = (geminiApiKey || process.env.GEMINI_API_KEY || "").trim();
    if (!key) {
      console.error("[voice-bridge] GEMINI_API_KEY missing; closing voice stream.");
      closeAll();
      return;
    }

    geminiReady = false;
    const ws = new WebSocket(buildGeminiWsUrl(key));
    geminiWs = ws;

    ws.on("open", () => {
      if (closed) {
        ws.close();
        return;
      }
      const setup = buildSetupMessage({
        model: sessionMeta.model,
        voiceName: sessionMeta.voiceName,
        languageCode: sessionMeta.languageCode,
        systemInstruction: sessionMeta.systemInstruction,
        tools: sessionMeta.tools,
        resumeHandle: isResume ? resumeHandle : null,
      });
      ws.send(JSON.stringify(setup));
    });

    ws.on("message", async (rawData) => {
      if (closed) return;
      const text = Buffer.isBuffer(rawData) ? rawData.toString("utf8") : String(rawData);
      const evt = parseServerMessage(text);

      if (evt.resumptionHandle) {
        resumeHandle = evt.resumptionHandle;
      }

      if (evt.setupComplete) {
        geminiReady = true;
        reconnecting = false;
        if (!greetingSent && sessionMeta.firstMessage) {
          greetingSent = true;
          sendGemini(buildOpeningTurnMessage(sessionMeta.firstMessage));
        }
      }

      if (evt.interrupted) {
        converter.reset();
        if (streamSid) {
          sendTwilio({ event: "clear", streamSid });
        }
      }

      if (evt.audioChunks.length > 0 && streamSid) {
        for (const chunkB64 of evt.audioChunks) {
          const muLaw = converter.push(Buffer.from(chunkB64, "base64"));
          if (muLaw.length > 0) {
            sendTwilio({
              event: "media",
              streamSid,
              media: { payload: muLaw.toString("base64") },
            });
          }
        }
      }

      if (evt.inputTranscript) {
        transcript.push("Caller", evt.inputTranscript);
      }
      if (evt.outputTranscript) {
        transcript.push("Agent", evt.outputTranscript);
      }

      if (evt.toolCalls.length > 0) {
        const responses = [];
        for (const call of evt.toolCalls) {
          const res = await postInternal(internalBaseUrl, internalSecret, "/api/voice/internal/tool", {
            tenantId: sessionMeta.tenantId,
            callId: sessionMeta.callId,
            callSid: callSid || sessionMeta.callSid,
            leadId: sessionMeta.leadId,
            callerPhone: sessionMeta.callerPhone,
            name: call.name,
            args: call.args,
          });
          const payload = res.ok && res.json ? res.json : { ok: false, spoken: "Sorry, I had trouble checking that right now." };
          if (typeof payload.outcome === "string" && payload.outcome.trim()) {
            finalOutcome = payload.outcome.trim();
          }
          if (payload.bridgeAction === "transfer" && payload.transferTo) {
            pendingBridgeAction = {
              kind: "transfer",
              transferTo: payload.transferTo,
              callerId: payload.callerId,
            };
            // Failsafe timer in case turnComplete is delayed.
            schedulePendingAction(6500);
          } else if (payload.bridgeAction === "hangup") {
            pendingBridgeAction = { kind: "hangup" };
            schedulePendingAction(6500);
          }
          responses.push({
            id: call.id,
            name: call.name,
            response: {
              ok: Boolean(payload.ok),
              spoken: String(payload.spoken || ""),
              ...(payload.data ? { data: payload.data } : {}),
            },
          });
        }
        sendGemini(buildToolResponseMessage(responses));
      }

      if (evt.turnComplete) {
        transcript.endTurn();
        if (pendingBridgeAction) {
          // Give Twilio's playback buffer ~1.8s to finish speaking the farewell/handoff line.
          schedulePendingAction(1800);
        }
      }

      if (evt.goAwayTimeLeft && resumeHandle && !reconnecting) {
        reconnecting = true;
        console.log(`[voice-bridge] Gemini GoAway (${evt.goAwayTimeLeft}); resuming session seamlessly.`);
        try {
          ws.close();
        } catch {
          // ignore
        }
        connectGemini(true);
      }
    });

    ws.on("error", (err) => {
      console.error("[voice-bridge] Gemini WebSocket error:", err.message || err);
    });

    ws.on("close", (code, reason) => {
      if (closed || reconnecting) return;
      const why = Buffer.isBuffer(reason) ? reason.toString("utf8") : String(reason || "");
      console.warn(`[voice-bridge] Gemini WebSocket closed (${code}${why ? `: ${why}` : ""})`);
      // If Gemini dropped unexpectedly while we hold a resumption handle, try once to recover.
      if (resumeHandle && code !== 1000) {
        reconnecting = true;
        connectGemini(true);
        return;
      }
      // Otherwise transfer to reception if configured, or end cleanly.
      if (sessionMeta?.transferNumber && (callSid || sessionMeta.callSid)) {
        void postInternal(internalBaseUrl, internalSecret, "/api/voice/internal/tool", {
          executeBridgeAction: {
            kind: "transfer",
            callSid: callSid || sessionMeta.callSid,
            transferTo: sessionMeta.transferNumber,
            callerId: sessionMeta.fromNumber || undefined,
          },
        }).finally(() => closeAll());
      } else {
        closeAll();
      }
    });
  }

  twilioWs.on("message", async (rawData) => {
    if (closed) return;
    let msg;
    try {
      msg = JSON.parse(Buffer.isBuffer(rawData) ? rawData.toString("utf8") : String(rawData));
    } catch {
      return;
    }

    if (msg.event === "start") {
      streamSid = msg.start?.streamSid ?? null;
      callSid = msg.start?.callSid ?? "";
      startedAtMs = Date.now();
      const token = msg.start?.customParameters?.token ?? "";
      if (!token) {
        console.warn("[voice-bridge] Twilio start missing stream token; closing.");
        closeAll();
        return;
      }

      const res = await postInternal(internalBaseUrl, internalSecret, "/api/voice/internal/session", {
        token,
        callSid,
      });
      if (!res.ok || !res.json?.ok || !res.json.session) {
        console.warn(`[voice-bridge] Session bootstrap rejected (${res.status}).`);
        closeAll();
        return;
      }

      sessionMeta = res.json.session;
      const maxMs = Math.max(60_000, Number(sessionMeta.maxDurationSeconds || 600) * 1000);
      maxDurationTimer = setTimeout(() => {
        console.log("[voice-bridge] Reached max call duration; ending call.");
        closeAll();
      }, maxMs);

      connectGemini(false);
      return;
    }

    if (msg.event === "media") {
      if (!geminiReady) return;
      const track = msg.media?.track;
      if (track && track !== "inbound") return;
      const payload = msg.media?.payload;
      if (!payload) return;
      const pcm8kB64 = muLaw8kBase64ToPcm8kBase64(payload);
      if (pcm8kB64) {
        sendGemini(buildAudioInputMessage(pcm8kB64));
      }
      return;
    }

    if (msg.event === "stop") {
      closeAll();
    }
  });

  twilioWs.on("close", () => {
    closeAll();
  });

  twilioWs.on("error", (err) => {
    console.error("[voice-bridge] Twilio WebSocket error:", err.message || err);
    closeAll();
  });

  return {
    shutdown() {
      closeAll();
    },
  };
}

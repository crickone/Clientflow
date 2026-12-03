// Run: npm test -- src/lib/voice/twilio.test.ts
import assert from "node:assert/strict";

import {
  buildDialTwiml,
  buildSayHangupTwiml,
  buildStreamTwiml,
  computeTwilioSignature,
  placeOutboundCall,
  toWebSocketBaseUrl,
  transferLiveCall,
  verifyTwilioSignature,
} from "./twilio";

(async () => {
  // 1. Official Twilio X-Twilio-Signature HMAC-SHA1 verification.
  const url = "https://app.adonisagent.ie/api/voice/inbound";
  const params = {
    CallSid: "CA1234567890abcdef",
    From: "+353871234567",
    To: "+35312345678",
  };
  const secret = "twilio-test-auth-token-999";
  const sig = computeTwilioSignature(url, params, secret);
  assert.equal(verifyTwilioSignature(url, params, sig, secret), true);
  assert.equal(verifyTwilioSignature(url, { ...params, From: "+353870000000" }, sig, secret), false);
  assert.equal(verifyTwilioSignature(url, params, "bad-sig", secret), false);
  assert.equal(verifyTwilioSignature(url, params, sig, ""), false);

  // 2. TwiML builders escape XML safely.
  const streamXml = buildStreamTwiml("wss://app.adonisagent.ie/api/voice/stream", "tok&<1>");
  assert.match(streamXml, /<Connect><Stream url="wss:\/\/app\.adonisagent\.ie\/api\/voice\/stream">/);
  assert.match(streamXml, /value="tok&amp;&lt;1&gt;"/);

  const dialXml = buildDialTwiml("+353871112222", "+35319998888", "Putting you through & holding.");
  assert.match(dialXml, /callerId="\+35319998888"/);
  assert.match(dialXml, /Putting you through &amp; holding\./);
  assert.match(dialXml, /<Dial[^>]*>\+353871112222<\/Dial>/);

  const sayXml = buildSayHangupTwiml("Sorry, we're closed.");
  assert.match(sayXml, /<Hangup \/>/);

  // 3. WebSocket base URL conversion.
  assert.equal(toWebSocketBaseUrl("https://app.adonisagent.ie/"), "wss://app.adonisagent.ie");
  assert.equal(toWebSocketBaseUrl("http://localhost:3000"), "ws://localhost:3000");

  // 4. Outbound call REST request & live transfer request (mocked fetch).
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevSid = process.env.TWILIO_ACCOUNT_SID;
  const prevTok = process.env.TWILIO_AUTH_TOKEN;
  process.env.GEMINI_API_KEY = "AIza-test";
  process.env.TWILIO_ACCOUNT_SID = "AC00000000000000000000000000000001";
  process.env.TWILIO_AUTH_TOKEN = "auth-token-test";
  try {
    const requests: Array<{ url: string; body: string; auth: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({
        url: String(input),
        body: String(init?.body ?? ""),
        auth: headers.Authorization ?? "",
      });
      return new Response(JSON.stringify({ sid: "CA9999", status: "queued" }), { status: 201 });
    };

    const dialed = await placeOutboundCall(
      {
        fromNumber: "+35315550100",
        toNumber: "+353871234567",
        twimlUrl: "https://app.adonisagent.ie/api/voice/twiml?token=abc",
        statusCallbackUrl: "https://app.adonisagent.ie/api/voice/status",
        recordCalls: true,
        maxDurationSeconds: 600,
      },
      fakeFetch,
    );
    assert.equal(dialed.ok, true);
    if (dialed.ok) assert.equal(dialed.data.sid, "CA9999");
    assert.match(requests[0].url, /\/Accounts\/AC00000000000000000000000000000001\/Calls\.json$/);
    assert.match(requests[0].body, /From=%2B35315550100/);
    assert.match(requests[0].body, /TimeLimit=600/);

    const xfer = await transferLiveCall("CA9999", "+353879998888", "+35315550100", fakeFetch);
    assert.equal(xfer.ok, true);
    assert.match(requests[1].url, /\/Calls\/CA9999\.json$/);
    assert.match(requests[1].body, /Twiml=/);
  } finally {
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevSid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = prevSid;
    if (prevTok === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTok;
  }

  console.log("twilio.test.ts: all checks passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

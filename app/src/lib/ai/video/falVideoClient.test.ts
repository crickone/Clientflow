// Run: npm test -- src/lib/ai/video/falVideoClient.test.ts
//
// AI b-roll & V2V clips are a REAL per-clip charge, so the cost functions and
// payloads are money-critical: they drive both meterAndChargeFlat and what the
// editor dialogs quote before you commit. Also exercises Kling v2.6 Pro
// `tail_image_url` + `generate_audio` and Kling O1 V2V `falEditVideo` payloads
// and queue polling using an injected fake fetch.
import assert from "node:assert/strict";

import {
  falEditVideo,
  falGenerateVideo,
  FAL_MODEL,
  FAL_V2V_MODEL,
  FAL_V2V_MODEL_ID,
  isFalVideoConfigured,
  isVideoGenConfigured,
  v2vCostCents,
  V2V_COST_CENTS_PER_5S,
  videoCostCents,
  VIDEO_COST_CENTS_PER_5S,
  VIDEO_MODEL_ID,
} from "./falVideoClient";

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const noWait = async () => undefined;

(async () => {
  // ── Kling v2.6 Pro I2V pricing & identifiers ─────────────────────────────
  assert.strictEqual(videoCostCents(5), 35, "a 5s clip costs 35c");
  passed++;
  assert.strictEqual(videoCostCents(10), 70, "a 10s clip costs 70c (double)");
  passed++;
  assert.strictEqual(
    videoCostCents(5, true),
    70,
    "a 5s clip with native audio costs 70c",
  );
  passed++;
  assert.strictEqual(
    videoCostCents(10, true),
    140,
    "a 10s clip with native audio costs 140c",
  );
  passed++;
  assert.strictEqual(
    videoCostCents(5),
    VIDEO_COST_CENTS_PER_5S,
    "the 5s cost is the exported base unit",
  );
  passed++;
  ok("a 10s clip is exactly twice a 5s clip", videoCostCents(10) === videoCostCents(5) * 2);

  const MAX_PICKS = 6;
  assert.strictEqual(
    MAX_PICKS * videoCostCents(5),
    210,
    "6 five-second clips quote as EUR 2.10",
  );
  passed++;
  assert.strictEqual(
    MAX_PICKS * videoCostCents(10),
    420,
    "6 ten-second clips quote as EUR 4.20",
  );
  passed++;

  ok("I2V model id is upgraded to Kling 2.6 Pro", VIDEO_MODEL_ID === "fal:kling-2.6-pro-i2v");
  ok("I2V model id is namespaced to the provider", VIDEO_MODEL_ID.startsWith("fal:"));
  ok(
    "I2V endpoint targets Kling v2.6 Pro",
    FAL_MODEL === "fal-ai/kling-video/v2.6/pro/image-to-video",
  );

  // ── Kling O1 V2V pricing & identifiers ───────────────────────────────────
  assert.strictEqual(V2V_COST_CENTS_PER_5S, 55, "V2V base unit is 55c");
  passed++;
  assert.strictEqual(v2vCostCents(3), 55, "<=5s V2V clip costs 55c");
  passed++;
  assert.strictEqual(v2vCostCents(5), 55, "5s V2V clip costs 55c");
  passed++;
  assert.strictEqual(v2vCostCents(5.1), 110, ">5s V2V clip costs 110c");
  passed++;
  assert.strictEqual(v2vCostCents(10), 110, "10s V2V clip costs 110c");
  passed++;
  ok("V2V model id is Kling O1", FAL_V2V_MODEL_ID === "fal:kling-o1-v2v-edit");
  ok("V2V model id is namespaced to fal", FAL_V2V_MODEL_ID.startsWith("fal:"));
  ok(
    "V2V endpoint targets Kling O1 video-to-video edit",
    FAL_V2V_MODEL === "fal-ai/kling-video/o1/video-to-video/edit",
  );

  // ── isFalVideoConfigured alias ───────────────────────────────────────────
  process.env.FAL_KEY = "test-key";
  ok(
    "isFalVideoConfigured matches isVideoGenConfigured",
    isFalVideoConfigured() === isVideoGenConfigured() && isFalVideoConfigured(),
  );

  // ── Kling v2.6 Pro tail_image_url + generate_audio payload ───────────────
  {
    const STATUS_URL = "https://queue.fal.run/fal-ai/kling-video/requests/r26/status";
    const RESULT_URL = "https://queue.fal.run/fal-ai/kling-video/requests/r26";
    const VIDEO_URL = "https://storage.example/kling26.mp4";
    let submitUrl = "";
    let submitBody: Record<string, unknown> = {};

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/v2.6/pro/image-to-video")) {
        submitUrl = url;
        submitBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return json({
          request_id: "r26",
          status_url: STATUS_URL,
          response_url: RESULT_URL,
        });
      }
      if (url === STATUS_URL) return json({ status: "COMPLETED" });
      if (url === RESULT_URL) return json({ video: { url: VIDEO_URL } });
      if (url === VIDEO_URL) return new Response(new Uint8Array([9, 8, 7, 6]));
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const out = await falGenerateVideo(
      {
        imageBytes: Buffer.from([1, 2]),
        imageMime: "image/jpeg",
        tailImageBytes: Buffer.from([3, 4]),
        tailImageMime: "image/png",
        generateAudio: true,
        prompt: "smooth transition from lobby to studio",
        durationSec: 5,
      },
      fetchImpl,
      noWait,
    );

    ok("Kling 2.6 Pro submits to v2.6 pro endpoint", submitUrl.endsWith("/fal-ai/kling-video/v2.6/pro/image-to-video"));
    ok("Kling 2.6 Pro sends start image_url data URI", String(submitBody.image_url).startsWith("data:image/jpeg;base64,"));
    ok("Kling 2.6 Pro sends tail_image_url data URI", String(submitBody.tail_image_url).startsWith("data:image/png;base64,"));
    ok("Kling 2.6 Pro sends generate_audio: true", submitBody.generate_audio === true);
    ok("Kling 2.6 Pro downloads resulting MP4 bytes", out.length === 4);
  }

  // ── Kling O1 V2V edit payload + resilient polling ────────────────────────
  {
    const STATUS_URL = "https://queue.fal.run/fal-ai/kling-video/requests/v2v-1/status";
    const RESULT_URL = "https://queue.fal.run/fal-ai/kling-video/requests/v2v-1";
    const VIDEO_URL = "https://storage.example/kling-o1-out.mp4";
    let submitUrl = "";
    let submitBody: Record<string, unknown> = {};
    let polls = 0;

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/o1/video-to-video/edit")) {
        submitUrl = url;
        submitBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return json({
          request_id: "v2v-1",
          status_url: STATUS_URL,
          response_url: RESULT_URL,
        });
      }
      if (url === STATUS_URL) {
        polls++;
        return json({ status: polls >= 2 ? "COMPLETED" : "IN_PROGRESS" });
      }
      if (url === RESULT_URL) return json({ video: { url: VIDEO_URL } });
      if (url === VIDEO_URL) return new Response(new Uint8Array([5, 4, 3, 2, 1]));
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const out = await falEditVideo(
      {
        videoUrl: "https://app.adonisagent.ie/api/social/video/signed-tok",
        prompt: "relight with golden hour sun matching @Image1",
        imageDataUris: [
          "data:image/jpeg;base64,AA==",
          "data:image/jpeg;base64,BB==",
          "data:image/jpeg;base64,CC==",
          "data:image/jpeg;base64,DD==",
          "data:image/jpeg;base64,EE==",
        ],
        keepAudio: false,
      },
      fetchImpl,
      noWait,
    );

    ok("Kling O1 submits to o1/video-to-video/edit", submitUrl.endsWith("/fal-ai/kling-video/o1/video-to-video/edit"));
    ok("Kling O1 passes signed video_url", submitBody.video_url === "https://app.adonisagent.ie/api/social/video/signed-tok");
    ok("Kling O1 passes keep_audio false", submitBody.keep_audio === false);
    ok("Kling O1 caps image_urls at 4", Array.isArray(submitBody.image_urls) && submitBody.image_urls.length === 4);
    ok("Kling O1 polls status_url until COMPLETED", polls === 2);
    ok("Kling O1 returns downloaded MP4 bytes", out.length === 5);
  }

  // ── Kling O1 defaults keep_audio to true and omits image_urls when empty ─
  {
    const STATUS_URL = "https://queue.fal.run/fal-ai/kling-video/requests/v2v-2/status";
    const RESULT_URL = "https://queue.fal.run/fal-ai/kling-video/requests/v2v-2";
    const VIDEO_URL = "https://storage.example/kling-o1-out2.mp4";
    let submitBody: Record<string, unknown> = {};

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/o1/video-to-video/edit")) {
        submitBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return json({
          request_id: "v2v-2",
          status_url: STATUS_URL,
          response_url: RESULT_URL,
        });
      }
      if (url === STATUS_URL) return json({ status: "COMPLETED" });
      if (url === RESULT_URL) return json({ video: { url: VIDEO_URL } });
      if (url === VIDEO_URL) return new Response(new Uint8Array([1]));
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    await falEditVideo(
      {
        videoUrl: "https://app.adonisagent.ie/api/social/video/tok2",
        prompt: "clean up background clutter",
      },
      fetchImpl,
      noWait,
    );

    ok("Kling O1 defaults keep_audio to true", submitBody.keep_audio === true);
    ok("Kling O1 omits image_urls when no refs supplied", !("image_urls" in submitBody));
  }

  console.log(`falVideoClient.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

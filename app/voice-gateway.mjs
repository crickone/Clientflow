/**
 * Production single-container HTTP + WebSocket entrypoint for Railway.
 *
 * - Spawns Next.js standalone (`server.js`) on 127.0.0.1:(PORT+1) with a
 *   boot-random `INTERNAL_VOICE_BRIDGE_SECRET` so SQLite stays strictly single-process.
 * - Streams all HTTP / SSE / upload requests straight through to Next.js.
 * - Handles Twilio Media Streams WebSocket upgrades on `/api/voice/stream`
 *   directly in Node and bridges them to Google Gemini 4 Live.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

import { handleTwilioMediaStream } from "./voice-bridge/session.mjs";
import { handleCallSocket } from "./voice-bridge/callsHub.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_PORT = parseInt(process.env.PORT || "3000", 10) || 3000;
const PUBLIC_HOST = process.env.HOSTNAME || "0.0.0.0";
const INTERNAL_PORT = parseInt(process.env.NEXT_INTERNAL_PORT || String(PUBLIC_PORT + 1), 10);
// Must be "0.0.0.0" (not "127.0.0.1") so Next.js formatHostname() normalizes
// initURL to "localhost" matching middleware's req.nextUrl — otherwise internal
// NextResponse.rewrite() on custom domains gets misclassified as an external
// HTTPS proxy to localhost and fails with EPROTO.
const INTERNAL_HOST = "0.0.0.0";
const INTERNAL_BASE_URL = `http://127.0.0.1:${INTERNAL_PORT}`;
const INTERNAL_SECRET =
  process.env.INTERNAL_VOICE_BRIDGE_SECRET?.trim() || crypto.randomBytes(32).toString("hex");

// Spawn the untouched Next.js standalone server on loopback.
const nextChild = spawn(process.execPath, [path.join(__dirname, "server.js")], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(INTERNAL_PORT),
    HOSTNAME: INTERNAL_HOST,
    INTERNAL_VOICE_BRIDGE_SECRET: INTERNAL_SECRET,
  },
  stdio: "inherit",
});

let shuttingDown = false;

nextChild.on("exit", (code, signal) => {
  if (!shuttingDown) {
    console.error(`[voice-gateway] Next.js server exited unexpectedly (code=${code}, signal=${signal})`);
    process.exit(code ?? 1);
  }
});

// Track active live voice sessions for graceful shutdown.
const activeSessions = new Set();

const wss = new WebSocketServer({ noServer: true });

const server = http.createServer((req, res) => {
  // Strip hop-by-hop Connection header so upstream `Connection: close` never
  // disables Node's loopback keep-alive connection pool to Next.js.
  const fwdHeaders = { ...req.headers };
  delete fwdHeaders.connection;

  const proxyReq = http.request(
    {
      hostname: "127.0.0.1",
      port: INTERNAL_PORT,
      path: req.url,
      method: req.method,
      headers: fwdHeaders,
    },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers };
      const publicCacheSignal = outHeaders["x-adonis-public-cache"];
      delete outHeaders["x-adonis-public-cache"];

      // Upgrade cache headers ONLY for verified HTTP 200 public CMS HTML pages
      // that carry no Set-Cookie. Middleware already excludes /book, /vouchers,
      // /c/*, /v/*, previews, Studio edit mode, cookies, and RSC fetches.
      const ct = String(outHeaders["content-type"] || "").toLowerCase();
      if (
        publicCacheSignal === "1" &&
        proxyRes.statusCode === 200 &&
        (req.method === "GET" || req.method === "HEAD") &&
        ct.includes("text/html") &&
        !outHeaders["set-cookie"]
      ) {
        outHeaders["cache-control"] = "public, max-age=0, must-revalidate";
        outHeaders["cdn-cache-control"] = "public, s-maxage=60, stale-while-revalidate=300";
        outHeaders["cloudflare-cdn-cache-control"] = "public, s-maxage=60, stale-while-revalidate=300";
      }

      res.writeHead(proxyRes.statusCode ?? 502, outHeaders);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      const starting = err && "code" in err && err.code === "ECONNREFUSED";
      res.writeHead(starting ? 503 : 502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(starting ? "Starting server..." : "Upstream unavailable");
    } else {
      res.end();
    }
  });

  req.on("aborted", () => {
    proxyReq.destroy();
  });
  // For GET SSE streams, `req` ends immediately on headers so client disconnects
  // surface on `res` close (before writableEnded) rather than `req` aborted.
  res.on("close", () => {
    if (!res.writableEnded) proxyReq.destroy();
  });

  req.pipe(proxyReq);
});

server.on("upgrade", (req, socket, head) => {
  let pathname = "";
  try {
    pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
  } catch {
    socket.destroy();
    return;
  }

  if (pathname === "/api/voice/stream") {
    wss.handleUpgrade(req, socket, head, (ws) => {
      const handle = handleTwilioMediaStream(ws, {
        internalBaseUrl: INTERNAL_BASE_URL,
        internalSecret: INTERNAL_SECRET,
        geminiApiKey: process.env.GEMINI_API_KEY,
        onClose: () => {
          activeSessions.delete(handle);
        },
      });
      activeSessions.add(handle);
    });
    return;
  }

  if (pathname === "/api/calls/ws") {
    let roomCode = "";
    try {
      roomCode = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).searchParams.get("room") || "";
    } catch {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const handle = handleCallSocket(ws, roomCode, {
        onClose: () => {
          activeSessions.delete(handle);
        },
      });
      activeSessions.add(handle);
    });
    return;
  }

  socket.destroy();
});

server.listen(PUBLIC_PORT, PUBLIC_HOST, () => {
  console.log(
    `[voice-gateway] listening on http://${PUBLIC_HOST}:${PUBLIC_PORT} -> Next.js on ${INTERNAL_BASE_URL} (WS /api/voice/stream & /api/calls/ws ready)`,
  );
});

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[voice-gateway] received ${signal}; shutting down cleanly (${activeSessions.size} active voice call(s))`);

  for (const s of activeSessions) {
    try {
      s.shutdown();
    } catch {
      // ignore
    }
  }

  server.close(() => {
    try {
      nextChild.kill(signal);
    } catch {
      // ignore
    }
    setTimeout(() => process.exit(0), 1500).unref();
  });

  setTimeout(() => {
    try {
      nextChild.kill("SIGKILL");
    } catch {
      // ignore
    }
    process.exit(0);
  }, 8000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

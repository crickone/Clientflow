/**
 * Lightweight in-process WebRTC room signaling hub mounted at `/api/calls/ws`
 * inside `voice-gateway.mjs`.
 *
 * Protocol (JSON frames):
 *   Client -> Server:
 *     { type: "peek" }                       // Lobby presence watcher (before joining)
 *     { type: "join", name, email?, role?, audio?, video?, screen? }
 *     { type: "ping" }                       // Application-level keepalive (proxy-safe)
 *     { type: "signal", to, data }           // SDP offer/answer or ICE candidate
 *     { type: "state", audio?, video?, screen? }
 *     { type: "chat", text }
 *     { type: "end-call" }
 *
 *   Server -> Client:
 *     { type: "presence", room, peers: PeerInfo[] } // Sent to lobby watchers
 *     { type: "welcome", peerId, room, peers: PeerInfo[] }
 *     { type: "peer-joined", peer: PeerInfo }
 *     { type: "peer-left", peerId }
 *     { type: "signal", from, data }
 *     { type: "peer-state", peerId, audio, video, screen }
 *     { type: "chat", id, peerId, name, text, at }
 *     { type: "pong" }
 *     { type: "call-ended", by }
 *     { type: "error", message }
 *
 * Negotiation rule (glare-free): existing peers create WebRTC offers to newly
 * joined peers upon receiving `peer-joined`.
 */
import crypto from "node:crypto";

const MAX_ROOM_PEERS = 12;
const MAX_CHAT_LEN = 1200;
const HEARTBEAT_MS = 30_000;
const MAX_MISSED_HEARTBEATS = 2;
const ROOM_CODE_RE = /^[a-z0-9][a-z0-9-]{3,40}$/;

/** @type {Map<string, Map<string, { id: string, ws: import("ws").WebSocket, name: string, email: string, role: string, audio: boolean, video: boolean, screen: boolean, missed: number }>>} */
const rooms = new Map();

/** @type {Map<string, Set<{ ws: import("ws").WebSocket, missed: number }>>} */
const watchers = new Map();

function safeSend(ws, payload) {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // socket closing
  }
}

function publicPeer(p) {
  return {
    id: p.id,
    name: p.name,
    email: p.email,
    role: p.role,
    audio: p.audio,
    video: p.video,
    screen: p.screen,
  };
}

function roomPeerList(code) {
  const roomMap = rooms.get(code);
  return roomMap ? Array.from(roomMap.values()).map(publicPeer) : [];
}

function broadcast(roomMap, payload, excludeId = null) {
  for (const [id, peer] of roomMap) {
    if (id === excludeId) continue;
    safeSend(peer.ws, payload);
  }
}

function notifyWatchers(code) {
  const set = watchers.get(code);
  if (!set || set.size === 0) return;
  const peers = roomPeerList(code);
  for (const w of set) {
    safeSend(w.ws, { type: "presence", room: code, peers });
  }
}

// Reap dead sockets only after 2 consecutive missed 30s cycles (60s true silence).
// Clients also send JSON `{ type: "ping" }` every 15s, which resets `missed`
// AND keeps Cloudflare / Railway proxies from closing idle WebSockets.
const heartbeatTimer = setInterval(() => {
  for (const [code, roomMap] of rooms) {
    let changed = false;
    for (const [id, peer] of roomMap) {
      if (peer.missed >= MAX_MISSED_HEARTBEATS) {
        try {
          peer.ws.terminate();
        } catch {
          // ignore
        }
        roomMap.delete(id);
        broadcast(roomMap, { type: "peer-left", peerId: id });
        changed = true;
        continue;
      }
      peer.missed += 1;
      try {
        peer.ws.ping();
      } catch {
        // ignore
      }
    }
    if (roomMap.size === 0) rooms.delete(code);
    if (changed) notifyWatchers(code);
  }

  for (const [code, set] of watchers) {
    for (const w of set) {
      if (w.missed >= MAX_MISSED_HEARTBEATS) {
        try {
          w.ws.terminate();
        } catch {
          // ignore
        }
        set.delete(w);
        continue;
      }
      w.missed += 1;
      try {
        w.ws.ping();
      } catch {
        // ignore
      }
    }
    if (set.size === 0) watchers.delete(code);
  }
}, HEARTBEAT_MS);
heartbeatTimer.unref?.();

/**
 * Handle a single upgraded WebSocket on `/api/calls/ws?room=<code>`.
 * @param {import("ws").WebSocket} ws
 * @param {string} roomCode
 * @param {{ onClose?: () => void }} [opts]
 */
export function handleCallSocket(ws, roomCode, opts = {}) {
  const code = String(roomCode || "").trim().toLowerCase();
  if (!ROOM_CODE_RE.test(code)) {
    safeSend(ws, { type: "error", message: "Invalid room code." });
    try {
      ws.close(1008, "Invalid room code");
    } catch {}
    opts.onClose?.();
    return { shutdown() {} };
  }

  let joinedPeer = null;
  let watcherEntry = null;
  let closed = false;

  const removeWatcher = () => {
    if (!watcherEntry) return;
    const set = watchers.get(code);
    if (set) {
      set.delete(watcherEntry);
      if (set.size === 0) watchers.delete(code);
    }
    watcherEntry = null;
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    removeWatcher();
    if (joinedPeer) {
      const roomMap = rooms.get(code);
      if (roomMap) {
        roomMap.delete(joinedPeer.id);
        broadcast(roomMap, { type: "peer-left", peerId: joinedPeer.id });
        if (roomMap.size === 0) rooms.delete(code);
      }
      joinedPeer = null;
      notifyWatchers(code);
    }
    opts.onClose?.();
  };

  ws.on("pong", () => {
    if (joinedPeer) joinedPeer.missed = 0;
    if (watcherEntry) watcherEntry.missed = 0;
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "ping") {
      if (joinedPeer) joinedPeer.missed = 0;
      if (watcherEntry) watcherEntry.missed = 0;
      safeSend(ws, { type: "pong" });
      return;
    }

    if (msg.type === "peek") {
      if (joinedPeer) return;
      if (!watcherEntry) {
        let set = watchers.get(code);
        if (!set) {
          set = new Set();
          watchers.set(code, set);
        }
        watcherEntry = { ws, missed: 0 };
        set.add(watcherEntry);
      }
      watcherEntry.missed = 0;
      safeSend(ws, { type: "presence", room: code, peers: roomPeerList(code) });
      return;
    }

    if (msg.type === "join") {
      if (joinedPeer) return;
      removeWatcher();
      let roomMap = rooms.get(code);
      if (!roomMap) {
        roomMap = new Map();
        rooms.set(code, roomMap);
      }
      if (roomMap.size >= MAX_ROOM_PEERS) {
        safeSend(ws, { type: "error", message: "This call room is full." });
        try {
          ws.close(1008, "Room full");
        } catch {}
        return;
      }

      const id = crypto.randomBytes(8).toString("hex");
      const name = String(msg.name || "Guest").trim().slice(0, 80) || "Guest";
      const email = String(msg.email || "").trim().slice(0, 120);
      const role = msg.role === "host" || msg.role === "teammate" ? msg.role : "guest";
      const peer = {
        id,
        ws,
        name,
        email,
        role,
        audio: msg.audio !== false,
        video: Boolean(msg.video),
        screen: false,
        missed: 0,
      };
      joinedPeer = peer;

      const existingPeers = Array.from(roomMap.values()).map(publicPeer);
      roomMap.set(id, peer);

      safeSend(ws, {
        type: "welcome",
        peerId: id,
        room: code,
        peers: existingPeers,
      });
      broadcast(roomMap, { type: "peer-joined", peer: publicPeer(peer) }, id);
      notifyWatchers(code);
      return;
    }

    if (!joinedPeer) return;
    joinedPeer.missed = 0;
    const roomMap = rooms.get(code);
    if (!roomMap) return;

    if (msg.type === "signal") {
      const to = typeof msg.to === "string" ? msg.to : "";
      const target = roomMap.get(to);
      if (!target || !msg.data) return;
      safeSend(target.ws, {
        type: "signal",
        from: joinedPeer.id,
        data: msg.data,
      });
      return;
    }

    if (msg.type === "state") {
      if (typeof msg.audio === "boolean") joinedPeer.audio = msg.audio;
      if (typeof msg.video === "boolean") joinedPeer.video = msg.video;
      if (typeof msg.screen === "boolean") joinedPeer.screen = msg.screen;
      broadcast(
        roomMap,
        {
          type: "peer-state",
          peerId: joinedPeer.id,
          audio: joinedPeer.audio,
          video: joinedPeer.video,
          screen: joinedPeer.screen,
        },
        joinedPeer.id,
      );
      return;
    }

    if (msg.type === "chat") {
      const text = String(msg.text || "").trim().slice(0, MAX_CHAT_LEN);
      if (!text) return;
      broadcast(roomMap, {
        type: "chat",
        id: crypto.randomBytes(6).toString("hex"),
        peerId: joinedPeer.id,
        name: joinedPeer.name,
        text,
        at: Date.now(),
      });
      return;
    }

    if (msg.type === "end-call" && joinedPeer.role === "host") {
      broadcast(roomMap, { type: "call-ended", by: joinedPeer.name }, joinedPeer.id);
    }
  });

  ws.on("close", cleanup);
  ws.on("error", cleanup);

  return {
    shutdown() {
      try {
        ws.close(1001, "Server restarting");
      } catch {
        // ignore
      }
      cleanup();
    },
  };
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneCall,
  PhoneOff,
  Pin,
  Send,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Input, Label } from "@/components/ui/Input";
import {
  callInitials,
  formatCallDuration,
  formatScheduledRange,
  type CallTeammateOption,
  type IceServerConfig,
  type VideoCallRecord,
} from "@/lib/calls/model";
import "./calls.css";

interface RemotePeer {
  id: string;
  name: string;
  email: string;
  role: string;
  audio: boolean;
  video: boolean;
  screen: boolean;
  stream: MediaStream | null;
}

interface ChatMessage {
  id: string;
  peerId: string;
  name: string;
  text: string;
  at: number;
}

type BackgroundMode = "none" | "dim" | "blur";

export interface CallStudioProps {
  mode: "staff" | "guest";
  /** True only for the room organiser (only the host can End Call for everyone). */
  isHost?: boolean;
  /** Present when joining/hosting a specific room; null on `/calls/new` before room creation. */
  initialCall: Pick<
    VideoCallRecord,
    "code" | "title" | "description" | "businessName" | "hostName" | "recordEnabled" | "scheduledFor" | "durationMin"
  > | null;
  userName: string;
  userEmail: string;
  businessName: string;
  teammates: CallTeammateOption[];
  iceServers: IceServerConfig[];
  transcribeReady: boolean;
}

function RemoteVideoTile({
  peer,
  speakerId,
  isSpotlight = false,
  isCompact = false,
  isPinned = false,
  onTogglePin,
}: {
  peer: RemotePeer;
  speakerId: string;
  isSpotlight?: boolean;
  isCompact?: boolean;
  isPinned?: boolean;
  onTogglePin?: () => void;
}) {
  const tileRef = React.useRef<HTMLDivElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  React.useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (peer.stream) {
      el.srcObject = peer.stream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [peer.stream, peer.video, peer.screen, isSpotlight, isCompact]);

  React.useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el && speakerId && typeof el.setSinkId === "function") {
      el.setSinkId(speakerId).catch(() => {});
    }
  }, [speakerId]);

  const showVideo = Boolean(peer.stream && (peer.video || peer.screen));

  function toggleFullscreen() {
    const el = tileRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  }

  return (
    <div
      ref={tileRef}
      className={`cs-tile${peer.screen ? " cs-tile--screen" : ""}${isSpotlight ? " cs-tile--spotlight" : ""}${isCompact ? " cs-tile--thumb" : ""}`}
    >
      {peer.stream && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          style={{ opacity: showVideo ? 1 : 0 }}
        />
      )}
      {!showVideo && (
        <div className="cs-avatar-center">
          <div className={`cs-avatar-circle${isCompact ? " cs-avatar-circle--sm" : ""}`}>
            {callInitials(peer.name || peer.email)}
          </div>
          <span className="cs-avatar-sub">{peer.name}</span>
        </div>
      )}

      {isSpotlight && peer.screen && (
        <div className="cs-present-banner">
          <MonitorUp size={13} />
          <span>{peer.name} is sharing their screen</span>
        </div>
      )}

      <div className="cs-tile-actions">
        {onTogglePin && (
          <button
            type="button"
            className={`cs-tile-act-btn${isPinned ? " is-active" : ""}`}
            onClick={onTogglePin}
            title={isPinned ? "Unpin from stage" : "Pin to main stage"}
            aria-label={isPinned ? "Unpin from stage" : "Pin to main stage"}
          >
            {isPinned ? <Minimize2 size={13} /> : <Pin size={13} />}
          </button>
        )}
        {isSpotlight && showVideo && (
          <button
            type="button"
            className="cs-tile-act-btn"
            onClick={toggleFullscreen}
            title="Fullscreen"
            aria-label="Fullscreen"
          >
            <Maximize2 size={13} />
          </button>
        )}
      </div>

      <div className="cs-tile-foot">
        {!peer.audio && <MicOff size={13} style={{ color: "#f87171" }} />}
        {peer.screen && <MonitorUp size={12.5} style={{ color: "var(--accent-ink, #88b4ff)" }} />}
        <span>{peer.name}</span>
      </div>
    </div>
  );
}

export function CallStudio({
  mode,
  isHost: isHostProp,
  initialCall,
  userName,
  userEmail,
  businessName,
  teammates,
  iceServers,
  transcribeReady,
}: CallStudioProps) {
  const router = useRouter();
  const isStaff = mode === "staff";
  const isHost = isHostProp !== undefined ? isHostProp : isStaff;

  // Room metadata
  const [roomCode, setRoomCode] = React.useState<string | null>(initialCall?.code ?? null);
  const [title, setTitle] = React.useState(initialCall?.title ?? "Quick Call");
  const [guestName, setGuestName] = React.useState(userName || "");
  const [recordEnabled, setRecordEnabled] = React.useState(
    initialCall ? initialCall.recordEnabled : transcribeReady,
  );

  // Stage state
  const [phase, setPhase] = React.useState<"lobby" | "live" | "saving" | "ended">("lobby");
  const [starting, setStarting] = React.useState(false);
  const [elapsedSec, setElapsedSec] = React.useState(0);
  const [connectionState, setConnectionState] = React.useState<"connected" | "reconnecting">("connected");
  const [lobbyPeers, setLobbyPeers] = React.useState<Array<{ id: string; name: string; role: string }>>([]);
  const startedAtRef = React.useRef<number | null>(null);
  const phaseRef = React.useRef<"lobby" | "live" | "saving" | "ended">("lobby");
  const intentionalLeaveRef = React.useRef(false);

  // Local media & devices
  const [micOn, setMicOn] = React.useState(true);
  const [camOn, setCamOn] = React.useState(false);
  const [screenOn, setScreenOn] = React.useState(false);
  const [bgMode, setBgMode] = React.useState<BackgroundMode>("none");
  const [micLevel, setMicLevel] = React.useState(0);
  const [mediaNotice, setMediaNotice] = React.useState<string | null>(null);

  const [audioInputs, setAudioInputs] = React.useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = React.useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = React.useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = React.useState("");
  const [selectedSpeaker, setSelectedSpeaker] = React.useState("");
  const [selectedCam, setSelectedCam] = React.useState("");

  // Remote peers, spotlight pin & chat
  const [peers, setPeers] = React.useState<RemotePeer[]>([]);
  const [pinnedId, setPinnedId] = React.useState<string | null>(null);
  const [screenHasAudio, setScreenHasAudio] = React.useState(false);
  const [chatOpen, setChatOpen] = React.useState(false);
  const [chatMessages, setChatMessages] = React.useState<ChatMessage[]>([]);
  const [chatUnread, setChatUnread] = React.useState(false);
  const [chatDraft, setChatDraft] = React.useState("");
  const [seenParticipants, setSeenParticipants] = React.useState<string[]>(() =>
    [userName || userEmail].filter(Boolean),
  );

  // Invite dialog
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [inviteEmails, setInviteEmails] = React.useState<string[]>([]);
  const [customInviteEmail, setCustomInviteEmail] = React.useState("");
  const [sendingInvite, setSendingInvite] = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);

  // Refs for WebRTC, Audio analyser, and mixed recorder
  const localTileRef = React.useRef<HTMLDivElement | null>(null);
  const localVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const localStreamRef = React.useRef<MediaStream | null>(null);
  const screenStreamRef = React.useRef<MediaStream | null>(null);
  const screenAudioSendersRef = React.useRef<Map<string, RTCRtpSender>>(new Map());
  const wsRef = React.useRef<WebSocket | null>(null);
  const peekWsRef = React.useRef<WebSocket | null>(null);
  const pingTimerRef = React.useRef<number | null>(null);
  const reconnectTimerRef = React.useRef<number | null>(null);
  const reconnectAttemptRef = React.useRef(0);
  const pcsRef = React.useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = React.useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const signalChainRef = React.useRef<Map<string, Promise<void>>>(new Map());
  const remoteStreamsRef = React.useRef<Map<string, MediaStream>>(new Map());
  const chatOpenRef = React.useRef(false);
  const micOnRef = React.useRef(true);
  const camOnRef = React.useRef(false);
  const screenOnRef = React.useRef(false);

  React.useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  React.useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);
  React.useEffect(() => {
    camOnRef.current = camOn;
  }, [camOn]);
  React.useEffect(() => {
    screenOnRef.current = screenOn;
  }, [screenOn]);

  const analyserCtxRef = React.useRef<AudioContext | null>(null);
  const meterRafRef = React.useRef<number>(0);

  const recCtxRef = React.useRef<AudioContext | null>(null);
  const recDestRef = React.useRef<MediaStreamAudioDestinationNode | null>(null);
  const recSourcesRef = React.useRef<Map<string, MediaStreamAudioSourceNode>>(new Map());
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const recChunksRef = React.useRef<Blob[]>([]);

  React.useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setChatUnread(false);
  }, [chatOpen]);

  const displayIdentity = isStaff ? userEmail || userName : guestName.trim() || "Guest";
  const displayName = isStaff ? userName || userEmail : guestName.trim() || "Guest";

  const refreshDevices = React.useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === "audioinput");
      const spks = list.filter((d) => d.kind === "audiooutput");
      const cams = list.filter((d) => d.kind === "videoinput");
      setAudioInputs(mics);
      setAudioOutputs(spks);
      setVideoInputs(cams);
      if (!selectedMic && mics[0]?.deviceId) setSelectedMic(mics[0].deviceId);
      if (!selectedSpeaker && spks[0]?.deviceId) setSelectedSpeaker(spks[0].deviceId);
      if (!selectedCam && cams[0]?.deviceId) setSelectedCam(cams[0].deviceId);
    } catch {
      // ignore
    }
  }, [selectedCam, selectedMic, selectedSpeaker]);

  const attachMeter = React.useCallback((stream: MediaStream) => {
    if (meterRafRef.current) cancelAnimationFrame(meterRafRef.current);
    try {
      analyserCtxRef.current?.close();
    } catch {}
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      setMicLevel(0);
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      analyserCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!audioTracks[0] || !audioTracks[0].enabled) {
          setMicLevel(0);
        } else {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setMicLevel(Math.min(1, avg / 62));
        }
        meterRafRef.current = requestAnimationFrame(tick);
      };
      meterRafRef.current = requestAnimationFrame(tick);
    } catch {
      // AudioContext blocked until gesture
    }
  }, []);

  // Initialize microphone preview on mount (camera starts off, matching Macro)
  React.useEffect(() => {
    let active = true;
    async function bootAudio() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setMediaNotice("Camera and microphone access require HTTPS in a modern browser.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        attachMeter(stream);
        await refreshDevices();
      } catch {
        setMicOn(false);
        setMediaNotice("Allow microphone access in your browser to test your mic.");
        await refreshDevices();
      }
    }
    bootAudio();
    return () => {
      active = false;
    };
  }, [attachMeter, refreshDevices]);

  // Sync local video preview element whenever stream or camOn/screenOn/phase changes
  const syncLocalVideo = React.useCallback(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (screenOn && screenStreamRef.current) {
      el.srcObject = screenStreamRef.current;
      el.play().catch(() => {});
      return;
    }
    if (camOn && localStreamRef.current && localStreamRef.current.getVideoTracks().length > 0) {
      el.srcObject = localStreamRef.current;
      el.play().catch(() => {});
      return;
    }
    el.srcObject = null;
  }, [camOn, screenOn]);

  // Compute active presentation spotlight: explicit pin wins, else whoever is sharing screen
  const activePinnedId =
    pinnedId === "self" || (pinnedId && peers.some((p) => p.id === pinnedId)) ? pinnedId : null;
  const autoScreenId = screenOn ? "self" : peers.find((p) => p.screen)?.id ?? null;
  const spotlightId = activePinnedId ?? autoScreenId;

  React.useEffect(() => {
    syncLocalVideo();
  }, [syncLocalVideo, phase, spotlightId]);

  // Elapsed timer while live
  React.useEffect(() => {
    if (phase !== "live") return;
    const id = window.setInterval(() => {
      if (startedAtRef.current) {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // Live lobby presence watcher: shows who is already waiting in the room before clicking Start/Join
  React.useEffect(() => {
    if (phase !== "lobby" || !roomCode) {
      setLobbyPeers([]);
      try {
        peekWsRef.current?.close();
      } catch {}
      peekWsRef.current = null;
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    let peekPingTimer: number | null = null;

    const connectPeek = () => {
      if (cancelled) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/api/calls/ws?room=${encodeURIComponent(roomCode)}`);
      peekWsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        ws.send(JSON.stringify({ type: "peek" }));
        if (peekPingTimer) window.clearInterval(peekPingTimer);
        peekPingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 15_000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            peers?: Array<{ id: string; name: string; role: string }>;
          };
          if (msg.type === "presence" && Array.isArray(msg.peers)) {
            setLobbyPeers(msg.peers);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (peekPingTimer) {
          window.clearInterval(peekPingTimer);
          peekPingTimer = null;
        }
        if (!cancelled) {
          retryTimer = window.setTimeout(connectPeek, 3000);
        }
      };
    };

    connectPeek();

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (peekPingTimer) window.clearInterval(peekPingTimer);
      try {
        peekWsRef.current?.close();
      } catch {}
      peekWsRef.current = null;
    };
  }, [phase, roomCode]);

  // Cleanup everything on unmount
  React.useEffect(() => {
    return () => {
      intentionalLeaveRef.current = true;
      if (meterRafRef.current) cancelAnimationFrame(meterRafRef.current);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      try {
        analyserCtxRef.current?.close();
      } catch {}
      try {
        recCtxRef.current?.close();
      } catch {}
      try {
        peekWsRef.current?.close();
      } catch {}
      try {
        wsRef.current?.close();
      } catch {}
      for (const pc of pcsRef.current.values()) {
        try {
          pc.close();
        } catch {}
      }
      pcsRef.current.clear();
      pendingIceRef.current.clear();
      signalChainRef.current.clear();
      remoteStreamsRef.current.clear();
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function sendWs(payload: Record<string, unknown>) {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function addAudioTrackToMixer(key: string, stream: MediaStream) {
    const ctx = recCtxRef.current;
    const dest = recDestRef.current;
    if (!ctx || !dest) return;
    if (stream.getAudioTracks().length === 0) return;
    const prev = recSourcesRef.current.get(key);
    if (prev) {
      try {
        prev.disconnect();
      } catch {}
    }
    try {
      const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      src.connect(dest);
      recSourcesRef.current.set(key, src);
    } catch {
      // ignore mixer failure
    }
  }

  function startMixedRecording() {
    if (!isHost || !recordEnabled) return;
    if (typeof MediaRecorder === "undefined") return;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const dest = ctx.createMediaStreamDestination();
      recCtxRef.current = ctx;
      recDestRef.current = dest;
      recSourcesRef.current.clear();
      recChunksRef.current = [];

      if (localStreamRef.current) {
        addAudioTrackToMixer("local", localStreamRef.current);
      }

      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = mimeType
        ? new MediaRecorder(dest.stream, { mimeType, audioBitsPerSecond: 64000 })
        : new MediaRecorder(dest.stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      recorder.start(2000);
      recorderRef.current = recorder;
    } catch (err) {
      console.warn("[calls] recording unavailable:", err);
    }
  }

  async function stopMixedRecording(): Promise<Blob | null> {
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (!rec || rec.state === "inactive") {
      try {
        recCtxRef.current?.close();
      } catch {}
      recCtxRef.current = null;
      recDestRef.current = null;
      return null;
    }

    const blob = await new Promise<Blob | null>((resolve) => {
      rec.onstop = () => {
        const type = rec.mimeType || "audio/webm";
        const combined = recChunksRef.current.length > 0 ? new Blob(recChunksRef.current, { type }) : null;
        recChunksRef.current = [];
        resolve(combined);
      };
      try {
        rec.stop();
      } catch {
        resolve(null);
      }
    });

    try {
      recCtxRef.current?.close();
    } catch {}
    recCtxRef.current = null;
    recDestRef.current = null;
    recSourcesRef.current.clear();
    return blob;
  }

  // Toggle microphone
  async function toggleMic() {
    if (!localStreamRef.current || localStreamRef.current.getAudioTracks().length === 0) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: selectedMic ? { deviceId: { exact: selectedMic } } : true,
          video: false,
        });
        const track = s.getAudioTracks()[0];
        if (!localStreamRef.current) localStreamRef.current = new MediaStream();
        if (track) {
          localStreamRef.current.addTrack(track);
          attachMeter(localStreamRef.current);
          addAudioTrackToMixer("local", localStreamRef.current);
          for (const pc of pcsRef.current.values()) {
            const sender = pc.getSenders().find((sd) => sd.track?.kind === "audio");
            if (sender) await sender.replaceTrack(track);
            else pc.addTrack(track, localStreamRef.current);
          }
        }
        setMicOn(true);
        setMediaNotice(null);
        sendWs({ type: "state", audio: true });
        await refreshDevices();
      } catch {
        toast.error("Could not access microphone.");
      }
      return;
    }

    const next = !micOn;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicOn(next);
    sendWs({ type: "state", audio: next });
  }

  // Toggle camera
  async function toggleCam() {
    if (camOn) {
      const tracks = localStreamRef.current?.getVideoTracks() ?? [];
      for (const t of tracks) {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      }
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (sender && !screenOn) {
          await sender.replaceTrack(null).catch(() => {});
        }
      }
      setCamOn(false);
      sendWs({ type: "state", video: false });
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: selectedCam ? { deviceId: { exact: selectedCam }, width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const track = camStream.getVideoTracks()[0];
      if (!track) return;
      if (!localStreamRef.current) localStreamRef.current = new MediaStream();
      localStreamRef.current.addTrack(track);
      setCamOn(true);
      setMediaNotice(null);

      for (const [peerId, pc] of pcsRef.current.entries()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (sender && !screenOn) {
          await sender.replaceTrack(track).catch(() => {});
        } else if (!screenOn) {
          pc.addTrack(track, localStreamRef.current);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
        }
      }
      sendWs({ type: "state", video: true });
      await refreshDevices();
    } catch {
      toast.error("Could not access camera. Check browser permissions.");
    }
  }

  // Switch microphone device
  async function handleMicChange(deviceId: string) {
    setSelectedMic(deviceId);
    if (!deviceId) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
        video: false,
      });
      const nextTrack = s.getAudioTracks()[0];
      if (!nextTrack) return;
      nextTrack.enabled = micOn;
      if (!localStreamRef.current) localStreamRef.current = new MediaStream();
      localStreamRef.current.getAudioTracks().forEach((old) => {
        old.stop();
        localStreamRef.current?.removeTrack(old);
      });
      localStreamRef.current.addTrack(nextTrack);
      attachMeter(localStreamRef.current);
      addAudioTrackToMixer("local", localStreamRef.current);
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "audio");
        if (sender) await sender.replaceTrack(nextTrack).catch(() => {});
      }
    } catch {
      toast.error("Could not switch microphone.");
    }
  }

  // Switch camera device
  async function handleCamChange(deviceId: string) {
    setSelectedCam(deviceId);
    if (!camOn || !deviceId) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const nextTrack = s.getVideoTracks()[0];
      if (!nextTrack) return;
      localStreamRef.current?.getVideoTracks().forEach((old) => {
        old.stop();
        localStreamRef.current?.removeTrack(old);
      });
      localStreamRef.current?.addTrack(nextTrack);
      syncLocalVideo();
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (sender && !screenOn) await sender.replaceTrack(nextTrack).catch(() => {});
      }
    } catch {
      toast.error("Could not switch camera.");
    }
  }

  async function stopScreenShareCleanup() {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    recSourcesRef.current.get("screen-audio")?.disconnect();
    recSourcesRef.current.delete("screen-audio");
    const camTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;

    for (const [peerId, pc] of pcsRef.current.entries()) {
      const videoSender = pc.getSenders().find((sd) => sd.track?.kind === "video");
      if (videoSender) await videoSender.replaceTrack(camTrack).catch(() => {});

      const audioSender = screenAudioSendersRef.current.get(peerId);
      if (audioSender) {
        screenAudioSendersRef.current.delete(peerId);
        try {
          pc.removeTrack(audioSender);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
        } catch {
          // ignore renegotiation error on closing peer
        }
      }
    }

    setScreenOn(false);
    setScreenHasAudio(false);
    sendWs({ type: "state", screen: false });
  }

  // Toggle screen sharing (with optional tab/system audio + auto-spotlight presentation)
  async function toggleScreenShare() {
    if (screenOn) {
      await stopScreenShareCleanup();
      return;
    }

    try {
      let screen: MediaStream;
      try {
        screen = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30 } },
          audio: true,
        });
      } catch {
        screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      }

      const screenTrack = screen.getVideoTracks()[0];
      if (!screenTrack) return;
      const screenAudioTrack = screen.getAudioTracks()[0] ?? null;

      screenStreamRef.current = screen;
      setScreenOn(true);
      setScreenHasAudio(Boolean(screenAudioTrack));
      if (screenAudioTrack) {
        addAudioTrackToMixer("screen-audio", screen);
      }

      for (const [peerId, pc] of pcsRef.current.entries()) {
        let needsOffer = false;
        const videoSender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (videoSender) {
          await videoSender.replaceTrack(screenTrack).catch(() => {});
        } else {
          pc.addTrack(screenTrack, screen);
          needsOffer = true;
        }
        if (screenAudioTrack) {
          const sender = pc.addTrack(screenAudioTrack, screen);
          screenAudioSendersRef.current.set(peerId, sender);
          needsOffer = true;
        }
        if (needsOffer) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
        }
      }
      sendWs({ type: "state", screen: true });

      screenTrack.onended = () => {
        void stopScreenShareCleanup();
      };
    } catch {
      // user cancelled picker
    }
  }

  // Create or get room code on demand (for Invite before Start, or on Start)
  async function ensureRoomExists(): Promise<string | null> {
    if (roomCode) return roomCode;
    if (!isStaff) return null;
    try {
      const res = await fetch("/api/calls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || "Quick Call",
          recordEnabled,
          guestAllowed: true,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; call?: VideoCallRecord; error?: string };
      if (!res.ok || !data.ok || !data.call) {
        toast.error(data.error || "Could not create call room.");
        return null;
      }
      setRoomCode(data.call.code);
      window.history.replaceState(null, "", `/calls/${data.call.code}`);
      return data.call.code;
    } catch {
      toast.error("Could not create call room.");
      return null;
    }
  }

  function cleanupPeer(peerId: string) {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {}
      pcsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    signalChainRef.current.delete(peerId);
    remoteStreamsRef.current.delete(peerId);
    screenAudioSendersRef.current.delete(peerId);
    recSourcesRef.current.get(peerId)?.disconnect();
    recSourcesRef.current.delete(peerId);
  }

  function cleanupAllPeers() {
    for (const id of Array.from(pcsRef.current.keys())) {
      cleanupPeer(id);
    }
    setPeers([]);
  }

  // Build RTCPeerConnection for one peer
  function createPeerConnection(peerId: string, initiator: boolean): RTCPeerConnection {
    const existing = pcsRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[] });
    pcsRef.current.set(peerId, pc);

    // Add local audio/video tracks
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    }
    if (screenStreamRef.current) {
      const st = screenStreamRef.current.getVideoTracks()[0];
      if (st) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) sender.replaceTrack(st).catch(() => {});
        else pc.addTrack(st, screenStreamRef.current);
      }
      const sa = screenStreamRef.current.getAudioTracks()[0];
      if (sa) {
        const sender = pc.addTrack(sa, screenStreamRef.current);
        screenAudioSendersRef.current.set(peerId, sender);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendWs({ type: "signal", to: peerId, data: { candidate: ev.candidate } });
      }
    };

    pc.ontrack = (ev) => {
      let combined = remoteStreamsRef.current.get(peerId);
      if (!combined) {
        combined = new MediaStream();
        remoteStreamsRef.current.set(peerId, combined);
      }
      // Replace stale tracks of the same kind without clobbering the other kind (e.g. keep audio when video/screen starts)
      for (const old of combined.getTracks()) {
        if (old.id === ev.track.id) continue;
        if (old.kind === ev.track.kind && (old.readyState === "ended" || ev.track.kind === "video")) {
          combined.removeTrack(old);
        }
      }
      if (!combined.getTracks().some((t) => t.id === ev.track.id)) {
        combined.addTrack(ev.track);
      }
      // Snapshot into a fresh MediaStream reference so React cleanly re-binds video/audio playback
      const snapshot = new MediaStream(combined.getTracks());
      addAudioTrackToMixer(peerId, snapshot);
      setPeers((prev) =>
        prev.map((p) => (p.id === peerId ? { ...p, stream: snapshot } : p)),
      );
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed" && initiator && wsRef.current?.readyState === WebSocket.OPEN) {
        pc.createOffer({ iceRestart: true })
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (pc.localDescription) {
              sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
            }
          })
          .catch(() => {});
      }
    };

    if (initiator) {
      pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
        .then((offer) => pc.setLocalDescription(offer))
        .then(() => {
          if (pc.localDescription) {
            sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
          }
        })
        .catch(() => {});
    }

    return pc;
  }

  // Serialize incoming WebRTC SDP & ICE messages per peer so early ICE candidates are queued until remoteDescription is set
  function handleIncomingSignal(
    from: string,
    data: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit },
  ) {
    const prev = signalChainRef.current.get(from) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        const pc = createPeerConnection(from, false);
        if (data.sdp) {
          if (data.sdp.type === "offer" && pc.signalingState !== "stable") {
            await Promise.all([
              pc.setLocalDescription({ type: "rollback" }),
              pc.setRemoteDescription(new RTCSessionDescription(data.sdp)),
            ]);
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          }
          // Flush any ICE candidates that arrived while SDP was still negotiating
          const queued = pendingIceRef.current.get(from);
          if (queued && queued.length > 0) {
            pendingIceRef.current.delete(from);
            for (const cand of queued) {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(cand));
              } catch {
                // ignore stale candidate
              }
            }
          }
          if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendWs({ type: "signal", to: from, data: { sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
          } else {
            const list = pendingIceRef.current.get(from) ?? [];
            list.push(data.candidate);
            pendingIceRef.current.set(from, list);
          }
        }
      })
      .catch(() => {
        // ignore out-of-order signaling errors on closed peers
      });
    signalChainRef.current.set(from, next);
  }

  // Open (or reconnect) the live WebSocket signaling connection with 15s JSON keepalive
  function connectLiveSocket(code: string) {
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    try {
      wsRef.current?.close();
    } catch {}

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/api/calls/ws?room=${encodeURIComponent(code)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      const wasReconnect = reconnectAttemptRef.current > 0;
      reconnectAttemptRef.current = 0;
      setConnectionState("connected");
      if (wasReconnect) {
        toast.success("Reconnected to call.");
      }
      ws.send(
        JSON.stringify({
          type: "join",
          name: displayName,
          email: isStaff ? userEmail : "",
          role: isHost ? "host" : isStaff ? "teammate" : "guest",
          audio: micOnRef.current,
          video: camOnRef.current,
          screen: screenOnRef.current,
        }),
      );
      pingTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 15_000);
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }

      if (msg.type === "pong") return;

      if (msg.type === "welcome") {
        const existing = Array.isArray(msg.peers) ? (msg.peers as Array<Omit<RemotePeer, "stream">>) : [];
        setPeers(existing.map((p) => ({ ...p, stream: null })));
        if (existing.length > 0) {
          setSeenParticipants((prev) =>
            Array.from(new Set([...prev, ...existing.map((p) => p.name)])),
          );
        }
        return;
      }

      if (msg.type === "peer-joined" && msg.peer && typeof msg.peer === "object") {
        const p = msg.peer as Omit<RemotePeer, "stream">;
        setPeers((prev) => (prev.some((x) => x.id === p.id) ? prev : [...prev, { ...p, stream: null }]));
        setSeenParticipants((prev) => Array.from(new Set([...prev, p.name])));
        toast.info(`${p.name} joined the call`);
        createPeerConnection(p.id, true);
        return;
      }

      if (msg.type === "peer-left" && typeof msg.peerId === "string") {
        cleanupPeer(msg.peerId);
        setPeers((prev) => prev.filter((p) => p.id !== msg.peerId));
        return;
      }

      if (msg.type === "peer-state" && typeof msg.peerId === "string") {
        setPeers((prev) =>
          prev.map((p) =>
            p.id === msg.peerId
              ? {
                  ...p,
                  audio: typeof msg.audio === "boolean" ? msg.audio : p.audio,
                  video: typeof msg.video === "boolean" ? msg.video : p.video,
                  screen: typeof msg.screen === "boolean" ? msg.screen : p.screen,
                }
              : p,
          ),
        );
        return;
      }

      if (msg.type === "signal" && typeof msg.from === "string" && msg.data && typeof msg.data === "object") {
        handleIncomingSignal(
          msg.from,
          msg.data as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit },
        );
        return;
      }

      if (msg.type === "chat" && typeof msg.text === "string") {
        const item: ChatMessage = {
          id: String(msg.id || Date.now()),
          peerId: String(msg.peerId || ""),
          name: String(msg.name || "Participant"),
          text: msg.text,
          at: typeof msg.at === "number" ? msg.at : Date.now(),
        };
        setChatMessages((prev) => [...prev, item]);
        if (!chatOpenRef.current) setChatUnread(true);
        return;
      }

      if (msg.type === "call-ended") {
        toast.info("The host ended this call.");
        handleLeaveCall(false);
      }
    };

    ws.onclose = () => {
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (intentionalLeaveRef.current || phaseRef.current !== "live") return;
      cleanupAllPeers();
      setConnectionState("reconnecting");
      reconnectAttemptRef.current += 1;
      const delay = Math.min(5000, 1000 * reconnectAttemptRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        if (!intentionalLeaveRef.current && phaseRef.current === "live") {
          connectLiveSocket(code);
        }
      }, delay);
    };
  }

  // Connect WebSocket signaling and enter live call
  async function handleStartCall() {
    if (!isStaff && !guestName.trim()) {
      toast.error("Enter your name before joining.");
      return;
    }
    setStarting(true);
    try {
      const code = await ensureRoomExists();
      if (!code) {
        setStarting(false);
        return;
      }

      // Close lobby presence watcher before upgrading into the live call
      try {
        peekWsRef.current?.close();
      } catch {}
      peekWsRef.current = null;

      intentionalLeaveRef.current = false;
      reconnectAttemptRef.current = 0;
      const now = Date.now();
      startedAtRef.current = now;

      if (isHost) {
        fetch(`/api/calls/${encodeURIComponent(code)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim() || "Quick Call",
            status: "live",
            recordEnabled,
            startedAt: now,
          }),
        }).catch(() => {});
      } else {
        fetch(`/api/calls/public/${encodeURIComponent(code)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: displayName }),
        }).catch(() => {});
      }

      phaseRef.current = "live";
      setPhase("live");
      setConnectionState("connected");
      connectLiveSocket(code);
      if (isHost) {
        startMixedRecording();
      }
    } finally {
      setStarting(false);
    }
  }

  async function handleLeaveCall(endForAll = isHost) {
    intentionalLeaveRef.current = true;
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (endForAll) {
      sendWs({ type: "end-call" });
    }
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    cleanupAllPeers();

    const durationSec = startedAtRef.current
      ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
      : elapsedSec;

    const audioBlob = await stopMixedRecording();

    // Release camera/mic hardware immediately
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setCamOn(false);
    setScreenOn(false);

    if (!isHost) {
      if (isStaff) {
        router.push("/calls");
      } else {
        setPhase("ended");
      }
      return;
    }

    if (roomCode && audioBlob && audioBlob.size >= 1024) {
      setPhase("saving");
      try {
        const fd = new FormData();
        fd.append("audio", audioBlob, `${roomCode}.webm`);
        fd.append("durationSec", String(durationSec));
        fd.append("participants", JSON.stringify(seenParticipants));
        const res = await fetch(`/api/calls/${encodeURIComponent(roomCode)}/recording`, {
          method: "POST",
          body: fd,
        });
        if (!res.ok) {
          toast.error("Call ended, but saving the recording failed.");
        }
      } catch {
        toast.error("Call ended, but uploading the recording failed.");
      }
      router.push(`/calls?open=${encodeURIComponent(roomCode)}`);
      return;
    }

    if (roomCode) {
      await fetch(`/api/calls/${encodeURIComponent(roomCode)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "ended",
          endedAt: Date.now(),
          durationSec,
          participants: seenParticipants,
        }),
      }).catch(() => {});
      router.push(`/calls?open=${encodeURIComponent(roomCode)}`);
      return;
    }

    router.push("/calls");
  }

  async function openInviteDialog() {
    const code = await ensureRoomExists();
    if (!code && isStaff) return;
    setInviteOpen(true);
  }

  async function copyJoinLink() {
    const code = await ensureRoomExists();
    if (!code) return;
    const url = `${window.location.origin}/meet/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      toast.success("Call link copied.");
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.info(url);
    }
  }

  function toggleTeammateInvite(email: string) {
    setInviteEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email],
    );
  }

  async function sendInvites(e: React.FormEvent) {
    e.preventDefault();
    const code = await ensureRoomExists();
    if (!code) return;
    const extra = customInviteEmail
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const all = Array.from(new Set([...inviteEmails, ...extra]));
    if (all.length === 0) {
      toast.error("Pick a teammate or enter an email address.");
      return;
    }
    setSendingInvite(true);
    try {
      const res = await fetch(`/api/calls/${encodeURIComponent(code)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emails: all }),
      });
      const data = (await res.json()) as { ok?: boolean; sent?: number; error?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not send invite email.");
        return;
      }
      toast.success(`Invite sent to ${data.sent} ${data.sent === 1 ? "person" : "people"}.`);
      setInviteEmails([]);
      setCustomInviteEmail("");
      setInviteOpen(false);
    } catch {
      toast.error("Could not send invite email.");
    } finally {
      setSendingInvite(false);
    }
  }

  function sendChat(e: React.FormEvent) {
    e.preventDefault();
    const text = chatDraft.trim();
    if (!text) return;
    sendWs({ type: "chat", text });
    setChatDraft("");
  }

  // Save title rename cleanly if room already exists
  function handleTitleBlur() {
    if (!isStaff || !roomCode) return;
    fetch(`/api/calls/${encodeURIComponent(roomCode)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim() || "Quick Call" }),
    }).catch(() => {});
  }

  // ── Saving recording / AI transcript state ───────────────────────────────
  if (phase === "saving") {
    return (
      <div className="cs-page">
        <div className="cs-lobby-wrap">
          <div style={{ textAlign: "center", maxWidth: 360 }}>
            <h2 className="cs-ready-title">Wrapping up your call</h2>
            <p className="cs-ready-sub" style={{ marginTop: 8 }}>
              Saving audio, transcribing with Whisper, and writing your call summary...
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ── Guest ended state ────────────────────────────────────────────────────
  if (phase === "ended") {
    return (
      <div className="cs-page">
        <div className="cs-lobby-wrap">
          <div style={{ textAlign: "center", maxWidth: 360, display: "grid", gap: 14, justifyItems: "center" }}>
            <div className="cs-avatar-circle">{callInitials(businessName)}</div>
            <h2 className="cs-ready-title">You left the call</h2>
            <p className="cs-ready-sub">
              {title} with {businessName}
            </p>
            <button
              type="button"
              className="cs-ready-btn cs-ready-btn--primary"
              style={{ width: "auto", padding: "0 22px", borderRadius: 999 }}
              onClick={() => window.location.reload()}
            >
              Rejoin call
            </button>
          </div>
        </div>
      </div>
    );
  }

  const litBars = Math.round(micLevel * 22);
  const totalTiles = 1 + peers.length;
  const gridClass =
    totalTiles === 1 ? "cs-room-grid-1" : totalTiles === 2 ? "cs-room-grid-2" : "cs-room-grid-many";

  return (
    <div className="cs-page">
      {/* Top Header */}
      <header className="cs-top">
        <div className="cs-top-left">
          {isStaff && (
            <Link href="/calls" className="cs-back">
              <ArrowLeft size={14} />
              <span>Back to Adonis</span>
            </Link>
          )}
          <div className="cs-brand-block">
            <span className="cs-brand-ic" aria-hidden>
              <PhoneCall size={15} strokeWidth={2} />
            </span>
            <div className="cs-brand-meta">
              <span className="cs-brand-kicker">
                {isStaff ? "Adonis Calls" : `${businessName} · Calls`}
              </span>
              {isHost ? (
                <input
                  className="cs-title-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={handleTitleBlur}
                  aria-label="Call title"
                />
              ) : (
                <span className="cs-title-static">{title}</span>
              )}
            </div>
          </div>
        </div>

        <div className="cs-top-right">
          {phase === "live" && (
            <>
              {connectionState === "reconnecting" && (
                <span className="cs-live-pill cs-live-pill--warn">Reconnecting...</span>
              )}
              {isHost && recordEnabled && (
                <span className="cs-live-pill cs-live-pill--rec">
                  <span className="cs-rec-dot" />
                  REC
                </span>
              )}
              <span className="cs-live-pill">{formatCallDuration(elapsedSec)}</span>
              <span className="cs-live-pill">
                <Users size={12} /> {totalTiles}
              </span>
              <Button variant="outline" size="sm" onClick={copyJoinLink}>
                {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                {copiedLink ? "Copied" : "Copy link"}
              </Button>
            </>
          )}
        </div>
      </header>

      {/* Pre-Call Lobby (Macro exact 2-column layout) */}
      {phase === "lobby" ? (
        <main className="cs-lobby-wrap">
          <div className="cs-lobby-grid">
            {/* Left column: video preview + mic test bar + 4 device pickers */}
            <div className="cs-preview-col">
              <div className={`cs-preview-stage${camOn ? " has-video" : ""}`}>
                <span className="cs-preview-user">{displayIdentity}</span>

                {camOn ? (
                  <>
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className={`cs-preview-video${bgMode === "dim" ? " cs-preview-video--dim" : bgMode === "blur" ? " cs-preview-video--blur" : ""}`}
                    />
                    {bgMode !== "none" && <div className="cs-preview-vignette" />}
                  </>
                ) : (
                  <div className="cs-avatar-center">
                    <div className="cs-avatar-circle">{callInitials(displayName)}</div>
                    <span className="cs-avatar-sub">Camera is off</span>
                  </div>
                )}

                <div className="cs-preview-dock">
                  <button
                    type="button"
                    className={`cs-dock-icon${!micOn ? " is-muted" : ""}`}
                    onClick={toggleMic}
                    aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
                    title={micOn ? "Mute microphone" : "Unmute microphone"}
                  >
                    {micOn ? <Mic size={17} /> : <MicOff size={17} />}
                  </button>
                  <button
                    type="button"
                    className={`cs-dock-icon${!camOn ? " is-off" : ""}`}
                    onClick={toggleCam}
                    aria-label={camOn ? "Turn camera off" : "Turn camera on"}
                    title={camOn ? "Turn camera off" : "Turn camera on"}
                  >
                    {camOn ? <Video size={17} /> : <VideoOff size={17} />}
                  </button>
                  <button
                    type="button"
                    className={`cs-dock-icon${bgMode !== "none" ? " is-active" : ""}`}
                    onClick={() =>
                      setBgMode((m) => (m === "none" ? "dim" : m === "dim" ? "blur" : "none"))
                    }
                    aria-label="Toggle studio vignette"
                    title={`Background: ${bgMode}`}
                  >
                    <ImageIcon size={16} />
                  </button>
                </div>
              </div>

              {/* Live 22-bar mic level meter */}
              <div className="cs-mic-row">
                <Mic size={14} className="cs-mic-ic" />
                <div className="cs-mic-bars" aria-hidden>
                  {Array.from({ length: 22 }).map((_, i) => (
                    <span key={i} className={`cs-mic-seg${i < litBars ? " is-lit" : ""}`} />
                  ))}
                </div>
                <span className="cs-mic-hint">
                  {mediaNotice ? "Mic off" : "Speak to test your mic"}
                </span>
              </div>

              {/* 4 compact device pills */}
              <div className="cs-devices-row">
                <label className="cs-device-pill" title="Microphone">
                  <Mic size={13} />
                  <select
                    className="cs-device-select"
                    value={selectedMic}
                    onChange={(e) => handleMicChange(e.target.value)}
                    aria-label="Microphone"
                  >
                    {audioInputs.length === 0 ? (
                      <option value="">System default</option>
                    ) : (
                      audioInputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Microphone ${i + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="cs-device-pill" title="Speaker">
                  <Volume2 size={13} />
                  <select
                    className="cs-device-select"
                    value={selectedSpeaker}
                    onChange={(e) => setSelectedSpeaker(e.target.value)}
                    aria-label="Speaker"
                  >
                    {audioOutputs.length === 0 ? (
                      <option value="">System default</option>
                    ) : (
                      audioOutputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Speaker ${i + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="cs-device-pill" title="Camera">
                  <Video size={13} />
                  <select
                    className="cs-device-select"
                    value={selectedCam}
                    onChange={(e) => handleCamChange(e.target.value)}
                    aria-label="Camera"
                  >
                    {videoInputs.length === 0 ? (
                      <option value="">System default</option>
                    ) : (
                      videoInputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Camera ${i + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="cs-device-pill" title="Background">
                  <ImageIcon size={13} />
                  <select
                    className="cs-device-select"
                    value={bgMode}
                    onChange={(e) => setBgMode(e.target.value as BackgroundMode)}
                    aria-label="Background"
                  >
                    <option value="none">Backgrounds</option>
                    <option value="dim">Studio dim</option>
                    <option value="blur">Soft vignette</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Right column: Ready to start? */}
            <div className="cs-ready-col">
              <h1 className="cs-ready-title">
                {isHost && lobbyPeers.length === 0 ? "Ready to start?" : "Ready to join?"}
              </h1>

              {initialCall?.scheduledFor && (() => {
                const slot = formatScheduledRange(initialCall.scheduledFor, initialCall.durationMin);
                return (
                  <div className="cs-sched-card">
                    <div className="cs-sched-card-row">
                      <Calendar size={14} style={{ color: "var(--accent, #5b95ff)", flexShrink: 0 }} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="cs-sched-card-date">{slot.dateLabel}</div>
                        <div className="cs-sched-card-time">
                          {slot.timeRange} · {initialCall.durationMin ?? 30} min
                        </div>
                      </div>
                      <a
                        href={`/api/calls/public/${encodeURIComponent(initialCall.code)}/ics`}
                        className="cs-sched-ics-btn"
                        title="Add to calendar (.ics)"
                      >
                        <Download size={13} />
                        <span>.ics</span>
                      </a>
                    </div>
                    {initialCall.description && (
                      <p className="cs-sched-card-desc">{initialCall.description}</p>
                    )}
                  </div>
                );
              })()}

              {lobbyPeers.length > 0 && (
                <div className="cs-presence-pill" role="status">
                  <span className="cs-presence-dot" aria-hidden />
                  <span>
                    {lobbyPeers.length === 1
                      ? `${lobbyPeers[0].name} is in the call`
                      : `${lobbyPeers.length} people in the call: ${lobbyPeers
                          .slice(0, 2)
                          .map((p) => p.name)
                          .join(", ")}${lobbyPeers.length > 2 ? ` +${lobbyPeers.length - 2}` : ""}`}
                  </span>
                </div>
              )}

              {isStaff ? (
                <p className="cs-ready-sub">Joining as {userEmail}</p>
              ) : (
                <div style={{ marginBottom: 4 }}>
                  <Label htmlFor="guest-name">Your name</Label>
                  <Input
                    id="guest-name"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Enter your name"
                    style={{ minHeight: 38, padding: "8px 12px", fontSize: 14.5 }}
                  />
                </div>
              )}

              {isStaff && (
                <button type="button" className="cs-ready-btn" onClick={openInviteDialog}>
                  <UserPlus size={15} />
                  <span>Invite Teammates</span>
                </button>
              )}

              <button
                type="button"
                className="cs-ready-btn cs-ready-btn--primary"
                disabled={starting || (!isStaff && !guestName.trim())}
                onClick={handleStartCall}
              >
                <PhoneCall size={15} />
                <span>
                  {starting
                    ? "Connecting..."
                    : isHost && lobbyPeers.length === 0
                      ? "Start call"
                      : "Join call"}
                </span>
              </button>

              <div>
                <p className="cs-ready-foot">
                  {recordEnabled
                    ? "Calls are recorded and transcribed for the organiser and Adonis participants."
                    : "Recording is off for this call. No audio or transcript will be saved."}
                </p>
                {isHost && (
                  <button
                    type="button"
                    className="cs-rec-toggle"
                    onClick={() => setRecordEnabled((r) => !r)}
                  >
                    <span className={`cs-rec-dot${recordEnabled ? "" : " cs-rec-dot--off"}`} />
                    <span>{recordEnabled ? "Recording & transcript: On" : "Recording & transcript: Off"}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      ) : (
        /* Live In-Call Room */
        <>
          {(() => {
            const renderSelfTile = (isSpotlight: boolean, isCompact: boolean) => {
              const toggleSelfFs = () => {
                const el = localTileRef.current;
                if (!el) return;
                if (document.fullscreenElement === el) {
                  document.exitFullscreen?.().catch(() => {});
                } else {
                  el.requestFullscreen?.().catch(() => {});
                }
              };
              return (
                <div
                  ref={localTileRef}
                  className={`cs-tile${screenOn ? " cs-tile--screen" : " cs-tile--mirror"}${isSpotlight ? " cs-tile--spotlight" : ""}${isCompact ? " cs-tile--thumb" : ""}`}
                >
                  {camOn || screenOn ? (
                    <video ref={localVideoRef} autoPlay muted playsInline />
                  ) : (
                    <div className="cs-avatar-center">
                      <div className={`cs-avatar-circle${isCompact ? " cs-avatar-circle--sm" : ""}`}>
                        {callInitials(displayName)}
                      </div>
                      <span className="cs-avatar-sub">
                        {peers.length === 0
                          ? !isHost && initialCall?.hostName
                            ? `Waiting for ${initialCall.hostName} to join...`
                            : "Waiting for others to join..."
                          : "Camera is off"}
                      </span>
                    </div>
                  )}

                  {screenOn && isSpotlight && (
                    <div className="cs-present-banner cs-present-banner--self">
                      <MonitorUp size={13} />
                      <span>
                        You are sharing your screen{screenHasAudio ? " · Tab audio on" : ""}
                      </span>
                      <button
                        type="button"
                        className="cs-present-stop"
                        onClick={toggleScreenShare}
                      >
                        Stop sharing
                      </button>
                    </div>
                  )}

                  <div className="cs-tile-actions">
                    {totalTiles > 1 && (
                      <button
                        type="button"
                        className={`cs-tile-act-btn${activePinnedId === "self" ? " is-active" : ""}`}
                        onClick={() => setPinnedId((cur) => (cur === "self" ? null : "self"))}
                        title={activePinnedId === "self" ? "Unpin from stage" : "Pin to main stage"}
                        aria-label={activePinnedId === "self" ? "Unpin from stage" : "Pin to main stage"}
                      >
                        {activePinnedId === "self" ? <Minimize2 size={13} /> : <Pin size={13} />}
                      </button>
                    )}
                    {isSpotlight && (camOn || screenOn) && (
                      <button
                        type="button"
                        className="cs-tile-act-btn"
                        onClick={toggleSelfFs}
                        title="Fullscreen"
                        aria-label="Fullscreen"
                      >
                        <Maximize2 size={13} />
                      </button>
                    )}
                  </div>

                  <div className="cs-tile-foot">
                    {!micOn && <MicOff size={13} style={{ color: "#f87171" }} />}
                    {screenOn && <MonitorUp size={12.5} style={{ color: "var(--accent-ink, #88b4ff)" }} />}
                    <span>{displayName} (You)</span>
                  </div>
                </div>
              );
            };

            const spotlightPeer =
              spotlightId && spotlightId !== "self"
                ? peers.find((p) => p.id === spotlightId) ?? null
                : null;
            const sidePeers = peers.filter((p) => p.id !== spotlightId);

            return (
              <main className="cs-room-body">
                {spotlightId ? (
                  <div className={`cs-stage-present${totalTiles === 1 ? " is-solo" : ""}`}>
                    <div className="cs-present-main">
                      {spotlightId === "self"
                        ? renderSelfTile(true, false)
                        : spotlightPeer && (
                            <RemoteVideoTile
                              key={spotlightPeer.id}
                              peer={spotlightPeer}
                              speakerId={selectedSpeaker}
                              isSpotlight
                              isPinned={activePinnedId === spotlightPeer.id}
                              onTogglePin={() =>
                                setPinnedId((cur) =>
                                  cur === spotlightPeer.id ? null : spotlightPeer.id,
                                )
                              }
                            />
                          )}
                    </div>

                    {totalTiles > 1 && (
                      <div className="cs-present-strip" aria-label="Participants">
                        {spotlightId !== "self" && renderSelfTile(false, true)}
                        {sidePeers.map((peer) => (
                          <RemoteVideoTile
                            key={peer.id}
                            peer={peer}
                            speakerId={selectedSpeaker}
                            isCompact
                            isPinned={activePinnedId === peer.id}
                            onTogglePin={() =>
                              setPinnedId((cur) => (cur === peer.id ? null : peer.id))
                            }
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={`cs-room-stage ${gridClass}`}>
                    {renderSelfTile(false, false)}
                    {peers.map((peer) => (
                      <RemoteVideoTile
                        key={peer.id}
                        peer={peer}
                        speakerId={selectedSpeaker}
                        isPinned={activePinnedId === peer.id}
                        onTogglePin={() =>
                          setPinnedId((cur) => (cur === peer.id ? null : peer.id))
                        }
                      />
                    ))}
                  </div>
                )}

            {chatOpen && (
              <aside className="cs-chat" aria-label="In-call chat">
                <div className="cs-chat-head">
                  <span>In-call chat</span>
                  <button
                    type="button"
                    onClick={() => setChatOpen(false)}
                    style={{ border: 0, background: "transparent", color: "var(--text-tertiary)", cursor: "pointer" }}
                    aria-label="Close chat"
                  >
                    <X size={15} />
                  </button>
                </div>
                <div className="cs-chat-list">
                  {chatMessages.length === 0 ? (
                    <span className="cs-avatar-sub">Messages sent here are visible to everyone on this call.</span>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className="cs-chat-msg">
                        <span className="cs-chat-who">{m.name}</span>
                        <span className="cs-chat-text">{m.text}</span>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={sendChat} className="cs-chat-form">
                  <Input
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Send a message..."
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 14 }}
                  />
                  <Button type="submit" size="icon" variant="outline" aria-label="Send message">
                    <Send size={13} />
                  </Button>
                </form>
              </aside>
            )}
          </main>
            );
          })()}

          {/* Floating bottom controls dock */}
          <div className="cs-room-dock" role="toolbar" aria-label="Call controls">
            <button
              type="button"
              className={`cs-ctl${!micOn ? " is-off" : ""}`}
              onClick={toggleMic}
              title={micOn ? "Mute" : "Unmute"}
            >
              {micOn ? <Mic size={17} /> : <MicOff size={17} />}
            </button>
            <button
              type="button"
              className={`cs-ctl${!camOn ? " is-off" : ""}`}
              onClick={toggleCam}
              title={camOn ? "Turn camera off" : "Turn camera on"}
            >
              {camOn ? <Video size={17} /> : <VideoOff size={17} />}
            </button>
            <button
              type="button"
              className={`cs-ctl${screenOn ? " is-active" : ""}`}
              onClick={toggleScreenShare}
              title={screenOn ? "Stop sharing screen" : "Share screen (supports tab audio)"}
            >
              {screenOn ? <MonitorOff size={17} /> : <MonitorUp size={17} />}
              {screenOn && <span style={{ fontSize: 13 }}>Stop share</span>}
            </button>
            <button
              type="button"
              className={`cs-ctl${chatOpen ? " is-active" : ""}`}
              onClick={() => setChatOpen((o) => !o)}
              title="In-call chat"
            >
              <MessageSquare size={17} />
              {chatUnread && <span className="cs-ctl-badge" aria-hidden />}
            </button>
            {isStaff && (
              <button
                type="button"
                className="cs-ctl"
                onClick={openInviteDialog}
                title="Invite teammates or guests"
              >
                <UserPlus size={17} />
              </button>
            )}
            <button
              type="button"
              className="cs-ctl cs-ctl--end"
              onClick={() => handleLeaveCall(isHost)}
            >
              <PhoneOff size={16} />
              <span>{isHost ? "End call" : "Leave"}</span>
            </button>
          </div>
        </>
      )}

      {/* Invite Teammates & Guest Link Dialog */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent
          title="Invite to call"
          description="Share the guest link with anyone (no account needed) or email teammates directly."
          width={480}
        >
          <div style={{ display: "grid", gap: 16 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <Input
                readOnly
                value={roomCode ? `${typeof window !== "undefined" ? window.location.origin : ""}/meet/${roomCode}` : ""}
                style={{ minHeight: 38, padding: "8px 12px", fontSize: 14 }}
              />
              <Button type="button" variant="outline" onClick={copyJoinLink} style={{ minHeight: 38 }}>
                {copiedLink ? <Check size={14} /> : <Copy size={14} />}
                {copiedLink ? "Copied" : "Copy"}
              </Button>
            </div>

            <form onSubmit={sendInvites} style={{ display: "grid", gap: 14 }}>
              {teammates.length > 0 && (
                <div>
                  <Label>Teammates</Label>
                  <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                    {teammates.map((t) => {
                      const active = inviteEmails.includes(t.email);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleTeammateInvite(t.email)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "8px 12px",
                            borderRadius: 10,
                            border: `1px solid ${active ? "var(--text-primary)" : "var(--hairline)"}`,
                            background: active ? "var(--surface-2)" : "var(--surface-1)",
                            color: "var(--text-primary)",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 14.5, fontWeight: 500 }}>{t.name}</div>
                            <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>{t.email}</div>
                          </div>
                          {active && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <Label htmlFor="call-invite-email">Email a guest or teammate</Label>
                <Input
                  id="call-invite-email"
                  value={customInviteEmail}
                  onChange={(e) => setCustomInviteEmail(e.target.value)}
                  placeholder="name@company.ie (comma-separated for multiple)"
                  style={{ minHeight: 38, padding: "8px 12px", fontSize: 14.5 }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <Button type="button" variant="ghost" onClick={() => setInviteOpen(false)}>
                  Close
                </Button>
                <Button type="submit" loading={sendingInvite}>
                  Send invite
                </Button>
              </div>
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

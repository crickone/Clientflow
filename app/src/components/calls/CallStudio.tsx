"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneCall,
  PhoneOff,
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
  /** Present when joining/hosting a specific room; null on `/calls/new` before room creation. */
  initialCall: Pick<
    VideoCallRecord,
    "code" | "title" | "businessName" | "hostName" | "recordEnabled"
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
}: {
  peer: RemotePeer;
  speakerId: string;
}) {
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
  }, [peer.stream, peer.video, peer.screen]);

  React.useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el && speakerId && typeof el.setSinkId === "function") {
      el.setSinkId(speakerId).catch(() => {});
    }
  }, [speakerId]);

  const showVideo = Boolean(peer.stream && (peer.video || peer.screen));

  return (
    <div className={`cs-tile${peer.screen ? " cs-tile--screen" : ""}`}>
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
          <div className="cs-avatar-circle">{callInitials(peer.name || peer.email)}</div>
          <span className="cs-avatar-sub">{peer.name}</span>
        </div>
      )}
      <div className="cs-tile-foot">
        {!peer.audio && <MicOff size={13} style={{ color: "#f87171" }} />}
        <span>{peer.name}</span>
      </div>
    </div>
  );
}

export function CallStudio({
  mode,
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
  const startedAtRef = React.useRef<number | null>(null);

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

  // Remote peers & chat
  const [peers, setPeers] = React.useState<RemotePeer[]>([]);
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
  const localVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const localStreamRef = React.useRef<MediaStream | null>(null);
  const screenStreamRef = React.useRef<MediaStream | null>(null);
  const wsRef = React.useRef<WebSocket | null>(null);
  const pcsRef = React.useRef<Map<string, RTCPeerConnection>>(new Map());
  const chatOpenRef = React.useRef(false);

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

  React.useEffect(() => {
    syncLocalVideo();
  }, [syncLocalVideo, phase]);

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

  // Cleanup everything on unmount
  React.useEffect(() => {
    return () => {
      if (meterRafRef.current) cancelAnimationFrame(meterRafRef.current);
      try {
        analyserCtxRef.current?.close();
      } catch {}
      try {
        recCtxRef.current?.close();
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
    if (!isStaff || !recordEnabled) return;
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

  // Toggle screen sharing (live call)
  async function toggleScreenShare() {
    if (screenOn) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (sender) await sender.replaceTrack(camTrack).catch(() => {});
      }
      setScreenOn(false);
      sendWs({ type: "state", screen: false });
      return;
    }

    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = screen.getVideoTracks()[0];
      if (!screenTrack) return;
      screenStreamRef.current = screen;
      setScreenOn(true);

      for (const [peerId, pc] of pcsRef.current.entries()) {
        const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
        if (sender) {
          await sender.replaceTrack(screenTrack).catch(() => {});
        } else {
          pc.addTrack(screenTrack, screen);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({ type: "signal", to: peerId, data: { sdp: pc.localDescription } });
        }
      }
      sendWs({ type: "state", screen: true });

      screenTrack.onended = () => {
        screenStreamRef.current = null;
        const camTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
        for (const pc of pcsRef.current.values()) {
          const sender = pc.getSenders().find((sd) => sd.track?.kind === "video");
          if (sender) sender.replaceTrack(camTrack).catch(() => {});
        }
        setScreenOn(false);
        sendWs({ type: "state", screen: false });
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
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendWs({ type: "signal", to: peerId, data: { candidate: ev.candidate } });
      }
    };

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams[0] || new MediaStream([ev.track]);
      addAudioTrackToMixer(peerId, remoteStream);
      setPeers((prev) =>
        prev.map((p) => (p.id === peerId ? { ...p, stream: remoteStream } : p)),
      );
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

      const now = Date.now();
      startedAtRef.current = now;

      if (isStaff) {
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
          body: JSON.stringify({ name: guestName.trim() }),
        }).catch(() => {});
      }

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/api/calls/ws?room=${encodeURIComponent(code)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "join",
            name: displayName,
            email: isStaff ? userEmail : "",
            role: isStaff ? "host" : "guest",
            audio: micOn,
            video: camOn,
            screen: screenOn,
          }),
        );
      };

      ws.onmessage = async (ev) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }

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
          const pc = pcsRef.current.get(msg.peerId);
          if (pc) {
            try {
              pc.close();
            } catch {}
            pcsRef.current.delete(msg.peerId);
          }
          recSourcesRef.current.get(msg.peerId)?.disconnect();
          recSourcesRef.current.delete(msg.peerId);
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
          const from = msg.from;
          const data = msg.data as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
          const pc = createPeerConnection(from, false);
          try {
            if (data.sdp) {
              await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
              if (data.sdp.type === "offer") {
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                sendWs({ type: "signal", to: from, data: { sdp: pc.localDescription } });
              }
            } else if (data.candidate) {
              await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
            }
          } catch {
            // ignore out-of-order ICE
          }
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

      ws.onerror = () => {
        toast.error("Live call connection interrupted. Check your network.");
      };

      startMixedRecording();
      setPhase("live");
    } finally {
      setStarting(false);
    }
  }

  async function handleLeaveCall(endForAll = isStaff) {
    if (endForAll) {
      sendWs({ type: "end-call" });
    }
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    for (const pc of pcsRef.current.values()) {
      try {
        pc.close();
      } catch {}
    }
    pcsRef.current.clear();
    setPeers([]);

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

    if (!isStaff) {
      setPhase("ended");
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
              {isStaff ? (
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
              {isStaff && recordEnabled && (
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
                {isStaff ? "Ready to start?" : "Ready to join?"}
              </h1>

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
                <span>{starting ? "Starting..." : isStaff ? "Start call" : "Join call"}</span>
              </button>

              <div>
                <p className="cs-ready-foot">
                  {recordEnabled
                    ? "Calls are recorded and transcribed for the organiser and Adonis participants."
                    : "Recording is off for this call. No audio or transcript will be saved."}
                </p>
                {isStaff && (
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
          <main className="cs-room-body">
            <div className={`cs-room-stage ${gridClass}`}>
              {/* Self tile */}
              <div
                className={`cs-tile${screenOn ? " cs-tile--screen" : " cs-tile--mirror"}`}
              >
                {camOn || screenOn ? (
                  <video ref={localVideoRef} autoPlay muted playsInline />
                ) : (
                  <div className="cs-avatar-center">
                    <div className="cs-avatar-circle">{callInitials(displayName)}</div>
                    <span className="cs-avatar-sub">
                      {peers.length === 0 ? "Waiting for others to join..." : "Camera is off"}
                    </span>
                  </div>
                )}
                <div className="cs-tile-foot">
                  {!micOn && <MicOff size={13} style={{ color: "#f87171" }} />}
                  <span>{displayName} (You)</span>
                </div>
              </div>

              {/* Remote tiles */}
              {peers.map((peer) => (
                <RemoteVideoTile key={peer.id} peer={peer} speakerId={selectedSpeaker} />
              ))}
            </div>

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
              title={screenOn ? "Stop sharing screen" : "Share screen"}
            >
              <MonitorUp size={17} />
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
              onClick={() => handleLeaveCall(isStaff)}
            >
              <PhoneOff size={16} />
              <span>{isStaff ? "End call" : "Leave"}</span>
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

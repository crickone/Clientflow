"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Check,
  Film,
  FolderOpen,
  Mic,
  Music,
  Smartphone,
  Sparkles,
  Square,
  Upload,
} from "lucide-react";

import type {
  LibraryInventorySummary,
  VideoIdea,
  VideoReelStyle,
} from "@/lib/ai/video/videoIdeas.model";
import {
  defaultVoicePresetForVenue,
  VOICEOVER_PRESETS,
  type VoicePresetId,
} from "@/lib/ai/video/ttsAlignment";
import { titleFrom } from "@/lib/content-studio/title";
import { NewProjectForm } from "./NewProjectForm";
import { VideoIdeas } from "./VideoIdeas";
import { watchVideoGeneration } from "./GenerationWatcher";

type Mode = "ai_library" | "upload";
type Phase = "creating" | "directing" | "opening";

const STEP_MIN_MS = 750;
const OPEN_HOLD_MS = 850;
const holdFor = (since: number, ms: number) =>
  new Promise<void>((r) => setTimeout(r, Math.max(0, ms - (Date.now() - since))));

const PHASES: { id: Phase; label: string }[] = [
  { id: "creating", label: "Setting up your video project" },
  { id: "directing", label: "Handing the brief & Content Library to Adonis" },
  { id: "opening", label: "Opening the editor while Adonis cuts & renders" },
];

export interface StartVideoProps {
  inventory: LibraryInventorySummary;
  venueType?: string | null;
}

export function StartVideo({ inventory, venueType }: StartVideoProps) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("ai_library");
  const [topic, setTopic] = useState("");
  const [style, setStyle] = useState<VideoReelStyle>("text_music");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "1:1">("9:16");
  const [targetSeconds, setTargetSeconds] = useState(25);
  const [voicePreset, setVoicePreset] = useState<VoicePresetId>(() =>
    defaultVoicePresetForVenue(venueType),
  );
  const [preferredFolder, setPreferredFolder] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasLibraryMedia = inventory.videoCount > 0 || inventory.photoCount > 0;
  const folderOptions = [
    ...new Set([
      ...inventory.videoFolders.map((f) => f.name),
      ...inventory.photoFolders.map((f) => f.name),
    ]),
  ].filter((name) => name && name !== "General" && name !== "Sandbox Exports");

  const ready = topic.trim().length > 0 && hasLibraryMedia;

  function handlePickIdea(picked: { topic: string; idea: VideoIdea }) {
    setTopic(picked.topic);
    setStyle(picked.idea.style);
    const allowed = [15, 20, 25, 30, 45];
    const nearest = allowed.reduce((best, n) =>
      Math.abs(n - picked.idea.targetSeconds) < Math.abs(best - picked.idea.targetSeconds)
        ? n
        : best,
    );
    setTargetSeconds(nearest);
    setError(null);
  }

  async function startWithAdonis() {
    if (busy) return;
    if (!topic.trim()) {
      setError("Tell Adonis what the video is about first.");
      return;
    }
    if (!hasLibraryMedia) {
      setError(
        "Upload at least one video clip or photo to your Content Library first so Adonis has footage to work with.",
      );
      return;
    }

    setBusy(true);
    setError(null);
    setPhase("creating");
    const t0 = Date.now();

    let res: Response;
    try {
      res = await fetch("/api/content-studio/projects/from-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          style,
          aspectRatio,
          targetSeconds,
          voicePreset: style === "voiceover" ? voicePreset : null,
          preferredFolder: preferredFolder || null,
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      setError(
        "Couldn't reach the server. If the app was just updated, give it a few seconds and try again.",
      );
      setBusy(false);
      setPhase(null);
      return;
    }

    let json: { ok?: boolean; error?: string; projectId?: number; name?: string } | null = null;
    try {
      json = await res.json();
    } catch {
      setError(`The server returned an unexpected response (HTTP ${res.status}).`);
      setBusy(false);
      setPhase(null);
      return;
    }

    if (!res.ok || !json?.ok || !json.projectId) {
      setError(json?.error ?? `Couldn't start creating the video (HTTP ${res.status}).`);
      setBusy(false);
      setPhase(null);
      return;
    }

    await holdFor(t0, STEP_MIN_MS);
    setPhase("directing");
    const t1 = Date.now();
    await holdFor(t1, STEP_MIN_MS);
    setPhase("opening");
    watchVideoGeneration(json.projectId, json.name || titleFrom(topic, 80) || "Your video");
    await holdFor(Date.now(), OPEN_HOLD_MS);
    router.push(`/content-studio/videos/${json.projectId}`);
  }

  return (
    <div style={{ display: "grid", gap: 22, maxWidth: 920 }}>
      {/* Clean mode switcher: Create from Content Library (default) vs Upload Talking-Head */}
      {!phase && (
        <div
          role="tablist"
          aria-label="How to create a video"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: 4,
            borderRadius: 12,
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            width: "fit-content",
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ai_library"}
            onClick={() => setMode("ai_library")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "8px 14px",
              borderRadius: 9,
              border: "none",
              background: mode === "ai_library" ? "var(--surface-3, var(--bg))" : "transparent",
              color: mode === "ai_library" ? "var(--text-primary)" : "var(--text-secondary)",
              fontSize: 13.5,
              fontWeight: mode === "ai_library" ? 600 : 500,
              fontFamily: "inherit",
              cursor: "pointer",
              boxShadow: mode === "ai_library" ? "0 1px 2px rgba(0,0,0,0.2)" : "none",
            }}
          >
            <Sparkles size={14} />
            Create from Content Library
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "upload"}
            onClick={() => setMode("upload")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "8px 14px",
              borderRadius: 9,
              border: "none",
              background: mode === "upload" ? "var(--surface-3, var(--bg))" : "transparent",
              color: mode === "upload" ? "var(--text-primary)" : "var(--text-secondary)",
              fontSize: 13.5,
              fontWeight: mode === "upload" ? 600 : 500,
              fontFamily: "inherit",
              cursor: "pointer",
              boxShadow: mode === "upload" ? "0 1px 2px rgba(0,0,0,0.2)" : "none",
            }}
          >
            <Upload size={14} />
            Upload talking-head clip
          </button>
        </div>
      )}

      {mode === "upload" ? (
        <div style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
            Drop your spoken clip and optional B-roll. Adonis transcribes your speech, matches studio B-roll, burns captions, and builds the edit.
          </p>
          <NewProjectForm />
        </div>
      ) : (
        <div style={{ display: "grid", gap: 24 }}>
          {/* Compact Content Library readiness strip */}
          {!phase && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
                padding: "10px 14px",
                borderRadius: 12,
                border: hasLibraryMedia
                  ? "1px solid var(--hairline)"
                  : "1px dashed var(--warning, #d97706)",
                background: "var(--surface-1)",
                fontSize: 13,
                color: "var(--text-secondary)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Film size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                {hasLibraryMedia ? (
                  <span>
                    <strong style={{ color: "var(--text-primary)" }}>Content Library ready:</strong>{" "}
                    {inventory.videoCount > 0 && (
                      <>
                        {inventory.videoCount} video clip{inventory.videoCount === 1 ? "" : "s"}
                      </>
                    )}
                    {inventory.videoCount > 0 && inventory.photoCount > 0 && " · "}
                    {inventory.photoCount > 0 && (
                      <>
                        {inventory.photoCount} photo{inventory.photoCount === 1 ? "" : "s"}
                        {inventory.videoCount === 0 && " (will animate with smooth motion)"}
                      </>
                    )}
                  </span>
                ) : (
                  <span>
                    <strong style={{ color: "var(--text-primary)" }}>No clips or photos in your library yet.</strong>{" "}
                    Upload studio videos or photos first so Adonis has footage to cut from.
                  </span>
                )}
              </div>
              <Link
                href="/content-studio/library"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 500,
                  color: "var(--text-primary)",
                  textDecoration: "none",
                }}
              >
                <FolderOpen size={13} />
                {hasLibraryMedia ? "Manage library" : "Upload to library"}
              </Link>
            </div>
          )}

          {phase ? (
            <section className="nc-card nc-progress" aria-live="polite">
              <div className="nc-progress-kicker">
                {style === "voiceover"
                  ? `Adonis is scripting, voicing & cutting your ${targetSeconds}s reel`
                  : `Adonis is cutting your ${targetSeconds}s library reel`}
              </div>
              <h2 className="nc-progress-title">{titleFrom(topic, 120)}</h2>
              <ol className="nc-steps">
                {PHASES.map((p, i) => {
                  const at = PHASES.findIndex((x) => x.id === phase);
                  const state = i < at ? "done" : i === at ? "active" : "todo";
                  return (
                    <li key={p.id} className={`nc-step is-${state}`}>
                      <span className="nc-step-mark">
                        {state === "done" && <Check size={13} strokeWidth={3} />}
                      </span>
                      {p.label}
                    </li>
                  );
                })}
              </ol>
              <p className="nc-progress-note">
                Adonis keeps going if you leave the editor. You&rsquo;ll get a notification the moment your MP4 is ready.
              </p>
            </section>
          ) : (
            <section className="nc-card">
              <label htmlFor="video-topic" className="nc-label">
                What&rsquo;s this video about?
              </label>
              <textarea
                id="video-topic"
                className="nc-input"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void startWithAdonis();
                  }
                }}
                rows={3}
                placeholder="e.g. What actually happens in a 45-minute hyperbaric oxygen session, for nervous first-timers"
              />

              <div className="nc-bar" style={{ rowGap: 10 }}>
                {/* Style toggle: Music + Text vs AI Voiceover */}
                <div className="nc-format" role="group" aria-label="Video style">
                  <button
                    type="button"
                    aria-pressed={style === "text_music"}
                    className={style === "text_music" ? "is-on" : undefined}
                    onClick={() => setStyle("text_music")}
                  >
                    <Music size={14} /> Music + text
                  </button>
                  <button
                    type="button"
                    aria-pressed={style === "voiceover"}
                    className={style === "voiceover" ? "is-on" : undefined}
                    onClick={() => setStyle("voiceover")}
                  >
                    <Mic size={14} /> AI voiceover
                  </button>
                </div>

                {/* Aspect toggle */}
                <div className="nc-format" role="group" aria-label="Aspect ratio">
                  <button
                    type="button"
                    aria-pressed={aspectRatio === "9:16"}
                    className={aspectRatio === "9:16" ? "is-on" : undefined}
                    onClick={() => setAspectRatio("9:16")}
                  >
                    <Smartphone size={14} /> 9:16 Reel
                  </button>
                  <button
                    type="button"
                    aria-pressed={aspectRatio === "1:1"}
                    className={aspectRatio === "1:1" ? "is-on" : undefined}
                    onClick={() => setAspectRatio("1:1")}
                  >
                    <Square size={14} /> 1:1
                  </button>
                </div>

                {/* Length selector */}
                <select
                  aria-label="Target length"
                  className="nc-slides"
                  value={targetSeconds}
                  onChange={(e) => setTargetSeconds(Number(e.target.value))}
                >
                  {[15, 20, 25, 30, 45].map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}s
                    </option>
                  ))}
                </select>

                {/* Voice preset selector when Voiceover is selected */}
                {style === "voiceover" && (
                  <select
                    aria-label="Voiceover voice"
                    className="nc-slides"
                    value={voicePreset}
                    onChange={(e) => setVoicePreset(e.target.value as VoicePresetId)}
                  >
                    {VOICEOVER_PRESETS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                )}

                {/* Optional library folder focus */}
                {folderOptions.length > 0 && (
                  <select
                    aria-label="Library folder focus"
                    className="nc-slides"
                    value={preferredFolder}
                    onChange={(e) => setPreferredFolder(e.target.value)}
                  >
                    <option value="">Auto-match library</option>
                    {folderOptions.map((name) => (
                      <option key={name} value={name}>
                        Folder: {name}
                      </option>
                    ))}
                  </select>
                )}

                <span className="nc-bar-gap" />

                <button
                  type="button"
                  className="btn btn--primary btn--md nc-go"
                  onClick={() => void startWithAdonis()}
                  disabled={busy || !ready}
                  title={
                    !hasLibraryMedia
                      ? "Upload a clip or photo to your Content Library first"
                      : topic.trim()
                        ? "Press Enter to create"
                        : "Say what the video is about first"
                  }
                >
                  <Sparkles size={15} /> Create it with Adonis
                </button>
              </div>
            </section>
          )}

          {error && (
            <div className="nc-error" role="alert">
              {error}
            </div>
          )}

          {!phase && <VideoIdeas onPick={handlePickIdea} />}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Image as ImageIcon,
  Loader2,
  Volume2,
  Wand2,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Label, Textarea } from "@/components/ui/Input";
import type { VideoAsset } from "@/lib/db/schema";

export interface V2vDialogTarget {
  assetId: number;
  startSec?: number;
  endSec?: number;
  prompt?: string;
  replaceBrollIndex?: number | null;
}

type V2vProviderChoice = "auto" | "kling_o1" | "runway_aleph";

interface LibraryPhoto {
  id: number;
  filename: string;
  originalName: string;
  kind?: string | null;
}

interface ProviderStatus {
  klingO1: boolean;
  runwayAleph: boolean;
  tokensConfigured: boolean;
}

interface TransformPreset {
  label: string;
  prompt: string;
}

const TRANSFORM_PRESETS: readonly TransformPreset[] = [
  {
    label: "Golden hour relight",
    prompt:
      "Relight the scene with warm natural golden hour sunlight streaming through the space, soft architectural shadows, and rich natural skin tones while keeping all people and movements unchanged.",
  },
  {
    label: "Bright luxury studio",
    prompt:
      "Transform the lighting into a bright, airy luxury studio with clean balanced light, soft neutral surfaces, and crisp highlights while preserving the subject, clothing, and motion.",
  },
  {
    label: "Clean up background",
    prompt:
      "Clean up and declutter the background by removing stray items, cables, and visual distractions while keeping the main subject, framing, and motion identical.",
  },
  {
    label: "Cinematic moody contrast",
    prompt:
      "Apply dramatic cinematic studio lighting with sculpted shadows, subtle rim lighting, rich contrast, and filmic depth while keeping the subject's motion completely natural.",
  },
  {
    label: "Crisp editorial look",
    prompt:
      "Enhance visual clarity, balanced daylight, and refined colour harmony for a crisp high-end editorial commercial look while preserving every detail of the subject and action.",
  },
] as const;

const MAX_REF_PHOTOS = 2;

function fileUrl(filename: string) {
  return `/api/content-studio/image-library/file/${encodeURIComponent(filename)}`;
}

function clampInitialRange(
  startSec: number | undefined,
  endSec: number | undefined,
  clipDuration: number | null,
): { start: number; end: number } {
  const total =
    clipDuration && Number.isFinite(clipDuration) && clipDuration > 0
      ? clipDuration
      : null;
  let s =
    typeof startSec === "number" && Number.isFinite(startSec)
      ? Math.max(0, startSec)
      : 0;
  let e =
    typeof endSec === "number" && Number.isFinite(endSec)
      ? Math.max(s, endSec)
      : s + 5;

  if (total !== null) {
    if (total <= 2) {
      s = 0;
      e = total;
    } else {
      s = Math.min(s, Math.max(0, total - 2));
      e = Math.min(total, e);
      if (e - s < 2) e = Math.min(total, s + 2);
      if (e - s > 10) e = s + 10;
    }
  } else {
    if (e - s < 2) e = s + 2;
    if (e - s > 10) e = s + 10;
  }
  return {
    start: Number(s.toFixed(1)),
    end: Number(e.toFixed(1)),
  };
}

function estimateCostCents(
  provider: V2vProviderChoice,
  status: ProviderStatus,
  durationSec: number,
): number {
  const resolved =
    provider === "kling_o1"
      ? "kling_o1"
      : provider === "runway_aleph"
        ? "runway_aleph"
        : status.klingO1
          ? "kling_o1"
          : status.runwayAleph
            ? "runway_aleph"
            : "kling_o1";
  if (resolved === "runway_aleph") {
    return durationSec > 5 ? 150 : 75;
  }
  return durationSec > 5 ? 110 : 55;
}

const fieldStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--bg)",
  border: "1px solid var(--hairline)",
  borderRadius: 6,
  padding: "7px 10px",
  color: "var(--text-primary)",
  fontSize: 14,
  fontFamily: "inherit",
};

/**
 * Non-destructive generative Video-to-Video (V2V) dialog.
 *
 * Lets staff relight, restyle, or clean up a 2s-10s slice of any main or B-roll
 * clip via Kling O1 Edit or Runway Gen-4 Aleph, optionally guided by Media
 * Library reference photos (@Image1 / @Image2). Always saves the result as a
 * brand-new clip in the B-roll tray so original footage is never touched.
 */
export function AiVideoTransformDialog({
  projectId,
  assets,
  target,
  onClose,
  onQueued,
}: {
  projectId: number;
  assets: VideoAsset[];
  target: V2vDialogTarget | null;
  onClose: () => void;
  onQueued: (info: { assetId: number; sourceName: string }) => void;
}) {
  const open = target !== null;
  const asset = target ? assets.find((a) => a.id === target.assetId) ?? null : null;

  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(5);
  const [prompt, setPrompt] = useState("");
  const [keepAudio, setKeepAudio] = useState(true);
  const [provider, setProvider] = useState<V2vProviderChoice>("auto");
  const [refPhotoIds, setRefPhotoIds] = useState<number[]>([]);
  const [showRefs, setShowRefs] = useState(false);

  const [photos, setPhotos] = useState<LibraryPhoto[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [status, setStatus] = useState<ProviderStatus>({
    klingO1: true,
    runwayAleph: false,
    tokensConfigured: true,
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const assetsRef = useRef(assets);
  assetsRef.current = assets;

  // Sync dialog fields ONLY when a new target opens (not on background asset polling).
  useEffect(() => {
    if (!target) return;
    const matched = assetsRef.current.find((a) => a.id === target.assetId) ?? null;
    const range = clampInitialRange(
      target.startSec,
      target.endSec,
      matched?.durationSeconds ?? null,
    );
    setStartSec(range.start);
    setEndSec(range.end);
    setPrompt(target.prompt?.trim() ?? "");
    setKeepAudio(true);
    setProvider("auto");
    setRefPhotoIds([]);
    setShowRefs(false);
    setError(null);
  }, [target]);

  // Load live provider availability and library photos when opened.
  useEffect(() => {
    if (!open) return;
    setLoadingPhotos(true);
    Promise.all([
      fetch(`/api/content-studio/projects/${projectId}/v2v`)
        .then((r) => r.json())
        .catch(() => null),
      fetch("/api/content-studio/image-library")
        .then((r) => r.json())
        .catch(() => null),
    ])
      .then(([v2vData, libData]) => {
        if (v2vData?.ok && v2vData.providers) {
          setStatus({
            klingO1: Boolean(v2vData.providers.klingO1),
            runwayAleph: Boolean(v2vData.providers.runwayAleph),
            tokensConfigured: v2vData.tokensConfigured !== false,
          });
          setStatusLoaded(true);
        }
        if (libData?.ok && Array.isArray(libData.assets)) {
          setPhotos(
            (libData.assets as LibraryPhoto[]).filter(
              (a) => (a.kind ?? "image") !== "video",
            ),
          );
        }
      })
      .finally(() => setLoadingPhotos(false));
  }, [open, projectId]);

  const maxClipSec = asset?.durationSeconds
    ? Number(asset.durationSeconds.toFixed(1))
    : 60;
  const rawSliceLen = Math.max(0, endSec - startSec);
  const effectiveSliceLen = Math.min(10, Math.max(2, rawSliceLen || 5));
  const sliceTooLong = rawSliceLen > 10.05;
  const sliceInvalid = endSec <= startSec;

  const anyProviderConfigured = status.klingO1 || status.runwayAleph;
  const selectedProviderUnavailable =
    statusLoaded &&
    ((provider === "kling_o1" && !status.klingO1) ||
      (provider === "runway_aleph" && !status.runwayAleph) ||
      (provider === "auto" && !anyProviderConfigured));

  const costCents = estimateCostCents(provider, status, effectiveSliceLen);

  const toggleRefPhoto = (id: number) => {
    setRefPhotoIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= MAX_REF_PHOTOS
          ? prev
          : [...prev, id],
    );
  };

  async function handleSubmit() {
    if (!target || !asset) return;
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setError("Describe the visual transform you want (at least 3 characters).");
      return;
    }
    if (sliceInvalid) {
      setError("End time must be after start time.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const clampedEnd = Math.min(endSec, startSec + 10);
      const res = await fetch(`/api/content-studio/projects/${projectId}/v2v`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceAssetId: asset.id,
          startSec,
          endSec: clampedEnd,
          prompt: trimmed,
          keepAudio,
          provider,
          referenceLibraryAssetIds:
            refPhotoIds.length > 0 ? refPhotoIds : undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; assetId: number; estimatedCostCents: number }
        | { ok: false; error?: string }
        | null;

      if (!res.ok || !data || !data.ok) {
        setError(
          (data && "error" in data && data.error) ||
            "Could not start AI clip transform.",
        );
        return;
      }

      onQueued({ assetId: data.assetId, sourceName: asset.originalName });
      onClose();
    } catch {
      setError("Network error starting AI clip transform. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent width={620}>
        <div style={{ display: "grid", gap: 15 }}>
          <div>
            <h2
              style={{
                margin: 0,
                fontSize: 18,
                fontWeight: 600,
                letterSpacing: "-0.01em",
                display: "flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <Wand2 size={16} /> AI Transform Clip
            </h2>
            <p
              style={{
                margin: "6px 0 0",
                fontSize: 13.5,
                color: "var(--text-secondary)",
              }}
            >
              Relight, restyle, or clean up a clip with generative
              video-to-video. Saves as a new clip in your B-roll tray — your
              original footage is untouched.
            </p>
          </div>

          {/* Target clip + slice range */}
          {asset && (
            <div
              style={{
                display: "grid",
                gap: 10,
                padding: 12,
                borderRadius: 8,
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                  }}
                >
                  {asset.kind === "main" ? "Main clip" : "B-roll clip"} ·{" "}
                  {asset.originalName}
                </span>
                <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                  {asset.durationSeconds
                    ? `${asset.durationSeconds.toFixed(1)}s total`
                    : "Source clip"}
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr auto",
                  gap: 10,
                  alignItems: "end",
                }}
              >
                <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  Start (s)
                  <input
                    type="number"
                    min={0}
                    max={maxClipSec}
                    step={0.1}
                    value={startSec}
                    onChange={(e) => {
                      const nextStart = Math.max(0, Number(e.target.value) || 0);
                      setStartSec(nextStart);
                      if (endSec <= nextStart) {
                        setEndSec(
                          Number(Math.min(maxClipSec, nextStart + 5).toFixed(1)),
                        );
                      }
                    }}
                    style={{ ...fieldStyle, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  End (s)
                  <input
                    type="number"
                    min={0}
                    max={maxClipSec}
                    step={0.1}
                    value={endSec}
                    onChange={(e) =>
                      setEndSec(
                        Math.min(maxClipSec, Math.max(0, Number(e.target.value) || 0)),
                      )
                    }
                    style={{ ...fieldStyle, marginTop: 4 }}
                  />
                </label>
                <div
                  style={{
                    fontSize: 12,
                    color: sliceTooLong
                      ? "var(--warning, #d97706)"
                      : "var(--text-secondary)",
                    paddingBottom: 9,
                    whiteSpace: "nowrap",
                  }}
                >
                  {rawSliceLen.toFixed(1)}s slice
                  {sliceTooLong ? " (clamped to 10s)" : " (max 10s)"}
                </div>
              </div>
            </div>
          )}

          {/* One-click transform presets */}
          <div>
            <Label>Transform presets</Label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {TRANSFORM_PRESETS.map((preset) => {
                const active = prompt.trim() === preset.prompt;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setPrompt(preset.prompt)}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      fontSize: 12.5,
                      fontWeight: active ? 600 : 500,
                      fontFamily: "inherit",
                      background: active
                        ? "var(--accent-soft, rgba(91,149,255,0.14))"
                        : "var(--surface-1)",
                      border: `1px solid ${active ? "var(--accent, #5B95FF)" : "var(--hairline)"}`,
                      color: active
                        ? "var(--text-primary)"
                        : "var(--text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Prompt textarea */}
          <div>
            <Label htmlFor="v2v-prompt">Transform prompt</Label>
            <Textarea
              id="v2v-prompt"
              value={prompt}
              maxLength={500}
              placeholder="Describe the change — e.g. 'Relight with warm morning sunlight, clean up clutter in the background, or match the studio style in @Image1'"
              onChange={(e) => setPrompt(e.target.value)}
              style={{ minHeight: 74 }}
            />
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
              Tip: attach up to {MAX_REF_PHOTOS} reference photos below and cite
              them in your prompt as <code>@Image1</code>
              {refPhotoIds.length >= 2 ? (
                <>
                  {" "}
                  or <code>@Image2</code>
                </>
              ) : null}
              .
            </div>
          </div>

          {/* Optional Reference Photo Picker */}
          <div
            style={{
              display: "grid",
              gap: 8,
              padding: 10,
              borderRadius: 8,
              background: "var(--surface-1)",
              border: "1px solid var(--hairline)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                }}
              >
                <ImageIcon size={13} /> Reference photos (optional)
                {refPhotoIds.length > 0 && (
                  <span style={{ fontWeight: 400, color: "var(--text-secondary)" }}>
                    · {refPhotoIds.length} attached
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setShowRefs((s) => !s)}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  fontSize: 12.5,
                  color: "var(--accent-ink, var(--accent, #5B95FF))",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {showRefs ? "Hide library" : "Pick from library"}
              </button>
            </div>

            {showRefs &&
              (loadingPhotos ? (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
                  Loading media library…
                </div>
              ) : photos.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
                  No photos in your Media Library yet.
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(76px, 1fr))",
                    gap: 6,
                    maxHeight: 165,
                    overflowY: "auto",
                  }}
                >
                  {photos.map((p) => {
                    const idx = refPhotoIds.indexOf(p.id);
                    const selected = idx >= 0;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleRefPhoto(p.id)}
                        title={p.originalName}
                        aria-pressed={selected}
                        style={{
                          position: "relative",
                          aspectRatio: "1 / 1",
                          width: "100%",
                          padding: 0,
                          borderRadius: 6,
                          overflow: "hidden",
                          border: selected
                            ? "2px solid var(--text-primary)"
                            : "1px solid var(--hairline)",
                          background: "var(--surface-2)",
                          cursor: "pointer",
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={fileUrl(p.filename)}
                          alt=""
                          style={{
                            position: "absolute",
                            inset: 0,
                            width: "100%",
                            height: "100%",
                            objectFit: "cover",
                            opacity: selected ? 1 : 0.78,
                          }}
                        />
                        {selected && (
                          <span
                            style={{
                              position: "absolute",
                              top: 4,
                              left: 4,
                              padding: "1px 5px",
                              borderRadius: 4,
                              fontSize: 10.5,
                              fontWeight: 600,
                              background: "rgba(12,13,16,0.88)",
                              color: "#fff",
                            }}
                          >
                            @Image{idx + 1}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
          </div>

          {/* Model selector + Keep audio */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 12,
              alignItems: "start",
            }}
          >
            <div>
              <Label htmlFor="v2v-model">Model</Label>
              <select
                id="v2v-model"
                value={provider}
                onChange={(e) => setProvider(e.target.value as V2vProviderChoice)}
                style={fieldStyle}
              >
                <option value="auto">
                  Auto ({status.klingO1 ? "Kling O1" : status.runwayAleph ? "Runway Gen-4 Aleph" : "Unavailable"})
                </option>
                <option value="kling_o1" disabled={statusLoaded && !status.klingO1}>
                  Kling O1 Edit{statusLoaded && !status.klingO1 ? " (not configured)" : ""}
                </option>
                <option
                  value="runway_aleph"
                  disabled={statusLoaded && !status.runwayAleph}
                >
                  Runway Gen-4 Aleph
                  {statusLoaded && !status.runwayAleph ? " (not configured)" : ""}
                </option>
              </select>
            </div>

            <div>
              <Label>Audio</Label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 10px",
                  borderRadius: 6,
                  border: "1px solid var(--hairline)",
                  background: "var(--bg)",
                  fontSize: 13.5,
                  color: "var(--text-primary)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={keepAudio}
                  onChange={(e) => setKeepAudio(e.target.checked)}
                />
                <Volume2 size={13} /> Keep original audio
              </label>
            </div>
          </div>

          {statusLoaded && (!anyProviderConfigured || !status.tokensConfigured) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: 6,
                background: "rgba(220,38,38,0.06)",
                border: "1px solid rgba(220,38,38,0.25)",
                color: "#b91c1c",
                fontSize: 13,
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              {!anyProviderConfigured
                ? "AI clip transform isn't configured yet (FAL_KEY or RUNWAY_API_KEY missing)."
                : "Signed media URLs aren't configured (SOCIAL_TOKEN_SECRET missing)."}
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: 6,
                background: "rgba(220,38,38,0.06)",
                border: "1px solid rgba(220,38,38,0.25)",
                color: "#b91c1c",
                fontSize: 13,
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Footer: exact cost readout + action */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              paddingTop: 4,
              borderTop: "1px solid var(--hairline)",
            }}
          >
            <div style={{ display: "grid", gap: 2 }}>
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                }}
              >
                Estimated cost: ~€{(costCents / 100).toFixed(2)}
              </span>
              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                Saves as a new clip in your B-roll tray — your original footage is
                untouched.
              </span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={
                  busy ||
                  !asset ||
                  prompt.trim().length < 3 ||
                  sliceInvalid ||
                  selectedProviderUnavailable ||
                  !status.tokensConfigured
                }
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Wand2 size={14} />
                )}
                {busy ? "Starting…" : "Transform clip"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

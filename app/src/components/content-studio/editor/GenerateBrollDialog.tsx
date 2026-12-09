"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Loader2,
  Sparkles,
  Volume2,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Label, Textarea } from "@/components/ui/Input";

interface LibraryPhoto {
  id: number;
  filename: string;
  originalName: string;
  kind?: string | null;
}

interface ProviderAvailability {
  falKling26: boolean;
  runwayGen4: boolean;
}

type BrollMode = "single" | "transition";

const FAL_COST_PER_5S_CENTS = 35;
const RUNWAY_COST_PER_5S_CENTS = 25;
const MAX_PICKS = 6;

function fileUrl(filename: string) {
  return `/api/content-studio/image-library/file/${encodeURIComponent(filename)}`;
}

/**
 * Turn the client's own photos into short b-roll clips (image-to-video) or a
 * seamless two-photo transition (Kling 2.6 Pro start -> end frame), with
 * optional native synchronized AI sound / ambience. Each clip is a real charge,
 * so the picker always quotes the live cost before you commit.
 */
export function GenerateBrollDialog({
  projectId,
  onQueued,
}: {
  projectId: number;
  onQueued: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<BrollMode>("single");
  const [photos, setPhotos] = useState<LibraryPhoto[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability>({
    falKling26: true,
    runwayGen4: false,
  });
  const [loading, setLoading] = useState(false);

  // Single-photo mode selection (up to MAX_PICKS)
  const [picked, setPicked] = useState<number[]>([]);

  // Two-photo transition mode selection (start photo -> end photo)
  const [startId, setStartId] = useState<number | null>(null);
  const [endId, setEndId] = useState<number | null>(null);
  const [activeSlot, setActiveSlot] = useState<"start" | "end">("start");

  const [duration, setDuration] = useState<5 | 10>(5);
  const [motion, setMotion] = useState<"action" | "camera" | "pan">("action");
  const [generateAudio, setGenerateAudio] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    Promise.all([
      fetch("/api/content-studio/image-library")
        .then((r) => r.json())
        .catch(() => null),
      fetch(`/api/content-studio/projects/${projectId}/broll/generate`)
        .then((r) => r.json())
        .catch(() => null),
    ])
      .then(([libData, provData]) => {
        if (libData?.ok) {
          setPhotos(
            (libData.assets as LibraryPhoto[]).filter(
              (a) => (a.kind ?? "image") !== "video",
            ),
          );
        }
        if (provData?.ok && provData.providers) {
          setProviders({
            falKling26: Boolean(provData.providers.falKling26),
            runwayGen4: Boolean(provData.providers.runwayGen4),
          });
        }
      })
      .finally(() => setLoading(false));
  }, [open, projectId]);

  const toggleSingle = (id: number) =>
    setPicked((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= MAX_PICKS
          ? prev
          : [...prev, id],
    );

  const pickTransitionPhoto = (id: number) => {
    if (activeSlot === "start") {
      setStartId(id);
      if (endId === null) setActiveSlot("end");
    } else {
      setEndId(id);
    }
  };

  const swapTransitionPhotos = () => {
    setStartId(endId);
    setEndId(startId);
  };

  const requiresFal = mode === "transition" || generateAudio;
  const falMissing = requiresFal && !providers.falKling26;
  const usesRunway = !requiresFal && providers.runwayGen4;

  const clipCount =
    mode === "transition" ? (startId && endId ? 1 : 0) : picked.length;

  const unitCostCents = usesRunway
    ? RUNWAY_COST_PER_5S_CENTS * (duration === 10 ? 2 : 1)
    : FAL_COST_PER_5S_CENTS * (duration === 10 ? 2 : 1) * (generateAudio ? 2 : 1);
  const costCents = clipCount * unitCostCents;

  const canSubmit = !busy && clipCount > 0 && !falMissing;

  const startPhoto = startId ? photos.find((p) => p.id === startId) ?? null : null;
  const endPhoto = endId ? photos.find((p) => p.id === endId) ?? null : null;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const payload =
        mode === "transition"
          ? {
              libraryAssetIds: [startId!],
              tailLibraryAssetId: endId!,
              durationSec: duration,
              motion,
              generateAudio,
              prompt: prompt.trim() || undefined,
            }
          : {
              libraryAssetIds: picked,
              durationSec: duration,
              motion,
              generateAudio,
              prompt: prompt.trim() || undefined,
            };

      const d = await fetch(
        `/api/content-studio/projects/${projectId}/broll/generate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ).then((r) => r.json());
      if (!d.ok) {
        setError(d.error ?? "Couldn't start generation.");
        return;
      }
      setPicked([]);
      setStartId(null);
      setEndId(null);
      setActiveSlot("start");
      setGenerateAudio(false);
      setPrompt("");
      setOpen(false);
      onQueued();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            background: "var(--surface-2)",
            border: "1px dashed var(--hairline-strong)",
            borderRadius: 4,
            padding: "4px 9px",
            fontSize: 10,
            color: "var(--text-secondary)",
            cursor: "pointer",
          }}
        >
          <Sparkles size={11} />
          Generate from photos
        </button>
      </DialogTrigger>
      <DialogContent width={640}>
        <div style={{ display: "grid", gap: 16 }}>
          <div>
            <h2
              style={{
                margin: 0,
                fontSize: 17,
                fontWeight: 600,
                letterSpacing: "-0.01em",
              }}
            >
              Generate b-roll from your photos
            </h2>
            <p
              style={{
                margin: "6px 0 0",
                fontSize: 13,
                color: "var(--text-secondary)",
              }}
            >
              Turn your real space photos into smooth video clips, or connect a
              start photo and end photo into a seamless Kling 2.6 Pro
              transition. Clips land in the b-roll tray when ready (about a
              minute each).
            </p>
          </div>

          {/* Mode toggle */}
          <div
            role="tablist"
            aria-label="Generation mode"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 6,
              padding: 4,
              borderRadius: "var(--radius)",
              background: "var(--surface-1)",
              border: "1px solid var(--hairline)",
            }}
          >
            {(
              [
                {
                  id: "single",
                  label: "Animate photo(s)",
                  hint: "Up to 6 photos at once",
                },
                {
                  id: "transition",
                  label: "Two-photo transition",
                  hint: "Start photo -> End photo (Kling 2.6)",
                },
              ] as const
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setMode(tab.id);
                    setError(null);
                  }}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: active
                      ? "1px solid var(--text-primary)"
                      : "1px solid transparent",
                    background: active ? "var(--bg)" : "transparent",
                    color: "var(--text-primary)",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    textAlign: "left",
                  }}
                >
                  <span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>
                    {tab.label}
                  </span>
                  <span
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {tab.hint}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Two-photo transition slot picker */}
          {mode === "transition" && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr auto 1fr",
                gap: 10,
                alignItems: "center",
              }}
            >
              {(
                [
                  { slot: "start", label: "Start photo", photo: startPhoto },
                  { slot: "end", label: "End photo", photo: endPhoto },
                ] as const
              ).map((item, idx) => {
                const isActive = activeSlot === item.slot;
                return (
                  <div
                    key={item.slot}
                    style={{ display: "contents" }}
                  >
                    {idx === 1 && (
                      <div
                        style={{
                          display: "grid",
                          justifyItems: "center",
                          gap: 6,
                        }}
                      >
                        <ArrowRight size={15} style={{ color: "var(--text-tertiary)" }} />
                        {startId && endId && (
                          <button
                            type="button"
                            onClick={swapTransitionPhotos}
                            title="Swap start and end photos"
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              padding: "3px 6px",
                              borderRadius: 5,
                              border: "1px solid var(--hairline)",
                              background: "var(--surface-1)",
                              color: "var(--text-secondary)",
                              fontSize: 10,
                              cursor: "pointer",
                              fontFamily: "inherit",
                            }}
                          >
                            <ArrowLeftRight size={10} /> Swap
                          </button>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveSlot(item.slot)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: 8,
                        borderRadius: "var(--radius)",
                        border: isActive
                          ? "2px solid var(--text-primary)"
                          : "1px solid var(--hairline)",
                        background: isActive ? "var(--surface-2)" : "var(--surface-1)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontFamily: "inherit",
                      }}
                    >
                      <div
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 6,
                          overflow: "hidden",
                          background: "var(--bg)",
                          border: "1px solid var(--hairline)",
                          flexShrink: 0,
                          display: "grid",
                          placeItems: "center",
                          fontSize: 10,
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {item.photo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={fileUrl(item.photo.filename)}
                            alt=""
                            style={{ width: "100%", height: "100%", objectFit: "cover" }}
                          />
                        ) : (
                          item.slot === "start" ? "1st" : "2nd"
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: "var(--text-primary)",
                          }}
                        >
                          {item.label}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: "var(--text-tertiary)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.photo
                            ? item.photo.originalName
                            : isActive
                              ? "Click a photo below"
                              : "Not selected"}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div>
            <Label>
              {mode === "transition"
                ? `Choose ${activeSlot === "start" ? "start" : "end"} photo`
                : `Photos${picked.length > 0 ? ` · ${picked.length} selected` : ""}`}
            </Label>
            {loading ? (
              <div style={{ fontSize: 13, color: "var(--text-tertiary)", padding: 12 }}>
                Loading your photos…
              </div>
            ) : photos.length === 0 ? (
              <div
                style={{
                  border: "1px dashed var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: 20,
                  textAlign: "center",
                  fontSize: 13,
                  color: "var(--text-tertiary)",
                }}
              >
                No photos in your library yet — upload some in Content Studio first.
              </div>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
                  gap: 8,
                  maxHeight: 230,
                  overflowY: "auto",
                }}
              >
                {photos.map((p) => {
                  const onSingle = mode === "single" && picked.includes(p.id);
                  const isStart = mode === "transition" && startId === p.id;
                  const isEnd = mode === "transition" && endId === p.id;
                  const on = onSingle || isStart || isEnd;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        mode === "transition"
                          ? pickTransitionPhoto(p.id)
                          : toggleSingle(p.id)
                      }
                      aria-pressed={on}
                      title={p.originalName}
                      style={{
                        position: "relative",
                        aspectRatio: "1 / 1",
                        width: "100%",
                        padding: 0,
                        borderRadius: "var(--radius)",
                        overflow: "hidden",
                        border: on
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
                          opacity: on ? 1 : 0.78,
                        }}
                      />
                      {(isStart || isEnd) && (
                        <span
                          style={{
                            position: "absolute",
                            top: 5,
                            left: 5,
                            padding: "2px 6px",
                            borderRadius: 4,
                            fontSize: 10,
                            fontWeight: 600,
                            background: "rgba(12,13,16,0.86)",
                            color: "#fff",
                            letterSpacing: "0.04em",
                          }}
                        >
                          {isStart && isEnd ? "START + END" : isStart ? "START" : "END"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 6 }}>
              {mode === "transition"
                ? "Pick two real photos to generate one continuous transition clip."
                : `Up to ${MAX_PICKS} at a time.`}
            </div>
          </div>

          <div>
            <Label>Motion</Label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {(
                [
                  {
                    key: "action",
                    label: "People moving",
                    hint: "Animates whoever is in the shot",
                  },
                  {
                    key: "camera",
                    label: "Camera only",
                    hint: "Scene held still, slow push-in",
                  },
                  {
                    key: "pan",
                    label: "Pan across",
                    hint: "Camera moves across the room",
                  },
                ] as const
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setMotion(m.key)}
                  title={m.hint}
                  style={{
                    flex: "1 1 120px",
                    padding: "8px 10px",
                    borderRadius: "var(--radius)",
                    border:
                      motion === m.key
                        ? "1px solid var(--text-primary)"
                        : "1px solid var(--hairline)",
                    background: motion === m.key ? "var(--surface-2)" : "var(--bg)",
                    color: "var(--text-primary)",
                    cursor: "pointer",
                    fontSize: 12.5,
                    fontFamily: "inherit",
                    textAlign: "left",
                  }}
                >
                  <span style={{ display: "block", fontWeight: 600 }}>{m.label}</span>
                  <span
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {m.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 12,
              alignItems: "start",
            }}
          >
            <div>
              <Label>Clip length</Label>
              <div style={{ display: "flex", gap: 8 }}>
                {([5, 10] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDuration(d)}
                    style={{
                      flex: 1,
                      padding: "8px 12px",
                      borderRadius: "var(--radius)",
                      border:
                        duration === d
                          ? "1px solid var(--text-primary)"
                          : "1px solid var(--hairline)",
                      background: duration === d ? "var(--surface-2)" : "var(--bg)",
                      color: "var(--text-primary)",
                      cursor: "pointer",
                      fontSize: 13,
                      fontFamily: "inherit",
                    }}
                  >
                    {d} seconds
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label>Sound</Label>
              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                  padding: "7px 10px",
                  borderRadius: "var(--radius)",
                  border: "1px solid var(--hairline)",
                  background: generateAudio ? "var(--surface-2)" : "var(--bg)",
                  cursor: providers.falKling26 ? "pointer" : "not-allowed",
                  opacity: providers.falKling26 ? 1 : 0.55,
                  fontSize: 12,
                }}
              >
                <input
                  type="checkbox"
                  checked={generateAudio}
                  disabled={!providers.falKling26}
                  onChange={(e) => setGenerateAudio(e.target.checked)}
                  style={{ marginTop: 2 }}
                />
                <span>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontWeight: 600,
                      color: "var(--text-primary)",
                    }}
                  >
                    <Volume2 size={12} /> Native AI sound / ambience
                  </span>
                  <span
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "var(--text-tertiary)",
                      marginTop: 2,
                    }}
                  >
                    Synchronized ambient SFX via Kling 2.6 Pro
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div>
            <Label htmlFor="broll-prompt" srOnly>
              Motion (optional)
            </Label>
            <Textarea
              id="broll-prompt"
              value={prompt}
              placeholder={
                mode === "transition"
                  ? "Transition direction (optional) — e.g. 'Smooth camera glide moving seamlessly from the reception desk into the treatment room'"
                  : "Motion (optional)"
              }
              onChange={(e) => setPrompt(e.target.value)}
              style={{ minHeight: 56 }}
            />
          </div>

          {falMissing && (
            <div style={{ fontSize: 12, color: "var(--danger)" }}>
              Two-photo transitions and native AI audio require fal.ai (FAL_KEY
              isn&rsquo;t configured).
            </div>
          )}

          {error && (
            <div style={{ fontSize: 13, color: "var(--danger)" }}>{error}</div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              justifyContent: "space-between",
              flexWrap: "wrap",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {clipCount === 0
                ? mode === "transition"
                  ? "Pick both a start photo and an end photo"
                  : "Pick a photo to start"
                : `${clipCount} clip${clipCount === 1 ? "" : "s"} · about €${(costCents / 100).toFixed(2)} (${usesRunway ? "Runway Gen-4" : "Kling 2.6 Pro"}${generateAudio ? " + audio" : ""})`}
            </span>
            <Button onClick={submit} disabled={!canSubmit}>
              {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
              {busy ? "Starting…" : mode === "transition" ? "Generate transition" : "Generate"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

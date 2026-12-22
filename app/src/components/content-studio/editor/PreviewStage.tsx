"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";

import { Tooltip } from "@/components/ui/Tooltip";
import type { VideoAsset } from "@/lib/db/schema";
import type { TranscriptWord } from "@/lib/ai/transcribe";
import type { TimelineDoc } from "@/lib/video/timeline";
import { layoutSegments, mapOutputToSource, outputDuration } from "@/lib/video/timeline";
import {
  activePhrase,
  broadcastLinesForDisplay,
  configFor,
  phrasesForDisplay,
  type AspectRatio,
} from "@/lib/video/captionPhrases";
import { coverFitStyle } from "@/lib/video/rotationStyle";
import type { VideoBrandStyle } from "@/lib/video/brandStyle";
import {
  DEFAULT_VIDEO_EDIT_CONFIG,
  cropObjectPosition,
  findColorGrade,
  normalizeHexColor,
  segmentZoomFactor,
  type VideoEditConfig,
} from "@/lib/video/styleModel";

function hexToRgba(hex: string, alpha: number): string {
  const norm = normalizeHexColor(hex);
  if (!norm) return `rgba(10, 12, 16, ${alpha})`;
  const r = parseInt(norm.slice(1, 3), 16);
  const g = parseInt(norm.slice(3, 5), 16);
  const b = parseInt(norm.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Map bundled caption font names to their next/font CSS vars so browser
 * preview matches the fonts staged for libass at render time.
 */
const CAPTION_FONT_CSS: Record<string, string> = {
  Inter: "var(--font-inter)",
  "Clash Display Variable": "var(--font-clash)",
  Nebula: "var(--font-nebula)",
  "Nebula Hollow": "var(--font-heading-hollow)",
};
function captionFontFamily(name: string | null | undefined): string {
  if (!name) return "Arial Black";
  return CAPTION_FONT_CSS[name] ?? name;
}

function previewRotation(
  asset: VideoAsset | null | undefined,
  browserRotated?: boolean,
): number {
  const rotation = asset?.rotation ?? 0;
  const metaRotation =
    asset?.metaRotation || (browserRotated ? rotation : 0);
  return (((rotation - metaRotation) % 360) + 360) % 360;
}

function detectBrowserRotated(
  el: HTMLVideoElement | null,
  asset: VideoAsset | null | undefined,
): boolean | null {
  if (!el || !el.videoWidth || !el.videoHeight) return null;
  const w = asset?.width ?? 0;
  const h = asset?.height ?? 0;
  if (!w || !h || w === h) return null;
  const storedLandscape = w > h;
  const shownLandscape = el.videoWidth > el.videoHeight;
  return storedLandscape !== shownLandscape;
}

function windowAlpha(t: number, start: number, duration: number, maxFade: number): number {
  if (duration <= 0) return 0;
  const end = start + duration;
  if (t < start || t > end) return 0;
  const fade = Math.min(maxFade, duration / 3);
  if (fade <= 0) return 1;
  const into = t - start;
  const remain = end - t;
  return Math.max(0, Math.min(1, Math.min(into / fade, remain / fade)));
}

/** Imperative API so a parent timeline can scrub/play the preview. */
export interface PreviewHandle {
  seekTo(outputSec: number): void;
  play(): void;
  pause(): void;
  getPlayhead(): number;
}

interface Props {
  projectId: number;
  timeline: TimelineDoc;
  assets: VideoAsset[];
  /** Transcript words (caption source), already in SOURCE-clip coordinates. */
  words: TranscriptWord[];
  aspectRatio: AspectRatio;
  captionFont?: string | null;
  /** URL for the background music track, or null. */
  musicSrc?: string | null;
  musicVolume?: number;
  /** Live post-production look, framing, caption style, and motion graphics config. */
  editConfig?: VideoEditConfig;
  /** Tenant brand accent hex (e.g. "#5B95FF") used for captions and overlays. */
  brandAccentHex?: string;
  /** Tenant DesignSystem-derived video brand style for exact preview/export parity. */
  brandStyle?: VideoBrandStyle | null;
  /** Optional tenant business name for end-card fallback display. */
  businessName?: string;
  /** Fires as the output playhead moves (so a parent timeline can follow). */
  onPlayheadChange?: (outputSec: number) => void;
  onPlayingChange?: (playing: boolean) => void;
}

const SEEK_EPSILON = 0.04;

function fmt(sec: number): string {
  if (!Number.isFinite(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const PreviewStage = forwardRef<PreviewHandle, Props>(function PreviewStage(
  {
    projectId,
    timeline,
    assets,
    words,
    aspectRatio,
    captionFont,
    musicSrc,
    musicVolume = 0.2,
    editConfig,
    brandAccentHex = "#ff6a32",
    brandStyle = null,
    onPlayheadChange,
    onPlayingChange,
  },
  ref,
) {
  const edit = editConfig ?? DEFAULT_VIDEO_EDIT_CONFIG;
  const isLightBrand = Boolean(brandStyle?.isLightEditorial);
  const effectiveAccent =
    normalizeHexColor(edit.captionAccentHex) ??
    normalizeHexColor(brandStyle?.captionAccentHex) ??
    normalizeHexColor(brandAccentHex) ??
    "#ff6a32";
  const barAccent =
    normalizeHexColor(brandStyle?.accentHex) ?? effectiveAccent;
  const grade = useMemo(() => findColorGrade(edit.colorGrade), [edit.colorGrade]);
  const videoFilter = grade.cssFilter !== "none" ? grade.cssFilter : undefined;
  const objectPos = useMemo(
    () => cropObjectPosition(edit.cropOffsetX),
    [edit.cropOffsetX],
  );

  const mainAsset = useMemo(
    () => assets.find((a) => a.kind === "main") ?? null,
    [assets],
  );
  const brollById = useMemo(
    () => new Map(assets.filter((a) => a.kind === "broll").map((a) => [a.id, a])),
    [assets],
  );

  const segments = timeline.mainSegments;
  const laid = useMemo(() => layoutSegments(segments), [segments]);
  const total = useMemo(() => outputDuration(segments), [segments]);

  // Captions re-timed onto the output timeline, matching the chosen captionStyle.
  const phrases = useMemo(() => {
    if (edit.captionStyle === "none") return [];
    const out: TranscriptWord[] = [];
    for (const w of words) {
      const mid = (w.start + w.end) / 2;
      const seg = laid.find((s) => mid >= s.sourceStart && mid < s.sourceEnd);
      if (!seg) continue;
      const startInSeg = Math.max(0, w.start - seg.sourceStart);
      const endInSeg = Math.min(seg.length, w.end - seg.sourceStart);
      out.push({
        word: w.word,
        start: seg.outputStart + startInSeg,
        end: seg.outputStart + Math.max(startInSeg, endInSeg),
      });
    }
    out.sort((a, b) => a.start - b.start);
    if (edit.captionStyle === "clean_lower") {
      return broadcastLinesForDisplay(out);
    }
    const uppercase =
      edit.captionStyle === "bold_highlight" ||
      edit.captionStyle === "pill_box" ||
      (edit.captionStyle === "brand" && !isLightBrand);
    return phrasesForDisplay(out, { uppercase });
  }, [words, laid, edit.captionStyle, isLightBrand]);

  const cfg = useMemo(() => configFor(aspectRatio), [aspectRatio]);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const brollVideoRef = useRef<HTMLVideoElement | null>(null);
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const segIndexRef = useRef(0);

  const [wrapperSize, setWrapperSize] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setWrapperSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const emitPlayhead = useCallback(
    (t: number) => {
      setPlayhead(t);
      onPlayheadChange?.(t);
    },
    [onPlayheadChange],
  );

  const [mainBrowserRotated, setMainBrowserRotated] = useState<boolean | null>(null);
  useEffect(() => {
    setMainBrowserRotated(null);
  }, [mainAsset?.id]);
  const mainRotation = previewRotation(mainAsset, mainBrowserRotated ?? undefined);

  // Active B-roll at the current playhead
  const activeInsert = useMemo(() => {
    for (let i = 0; i < timeline.brollInserts.length; i++) {
      const ins = timeline.brollInserts[i];
      if (playhead >= ins.startSec && playhead < ins.endSec) return { ins, idx: i };
    }
    return null;
  }, [timeline.brollInserts, playhead]);
  const activeBroll = activeInsert
    ? brollById.get(activeInsert.ins.brollAssetId) ?? null
    : null;
  const activeBrollSrc = activeBroll
    ? `/api/content-studio/projects/${projectId}/assets/${activeBroll.id}/file`
    : null;

  useEffect(() => {
    const el = brollVideoRef.current;
    if (!el || !activeInsert) return;
    const into = playhead - activeInsert.ins.startSec;
    const target = (activeInsert.ins.brollStartSec ?? 0) + into;
    if (Math.abs(el.currentTime - target) > 0.06) {
      try {
        el.currentTime = target;
      } catch {}
    }
  }, [activeInsert, playhead]);

  useEffect(() => {
    const el = brollVideoRef.current;
    if (!el) return;
    if (!activeInsert) {
      if (!el.paused) el.pause();
      return;
    }
    if (playing) el.play().catch(() => {});
    else el.pause();
  }, [activeInsert, playing]);

  const applySeek = useCallback(
    (outputSec: number) => {
      const v = mainVideoRef.current;
      const clamped = Math.max(0, Math.min(outputSec, total));
      const pos = mapOutputToSource(segments, clamped);
      if (pos) {
        segIndexRef.current = pos.segmentIndex;
        if (v && Math.abs(v.currentTime - pos.sourceTime) > SEEK_EPSILON) {
          try {
            v.currentTime = pos.sourceTime;
          } catch {}
        }
      }
      const music = musicRef.current;
      if (music && Math.abs(music.currentTime - clamped) > 0.12) {
        try {
          music.currentTime = clamped;
        } catch {}
      }
      emitPlayhead(clamped);
    },
    [segments, total, emitPlayhead],
  );

  const tick = useCallback(() => {
    const v = mainVideoRef.current;
    if (!v) return;
    let idx = segIndexRef.current;
    let seg = laid[idx];
    if (!seg) {
      stopLoopAndPause();
      return;
    }
    if (v.currentTime >= seg.sourceEnd - SEEK_EPSILON) {
      idx += 1;
      if (idx >= laid.length) {
        emitPlayhead(total);
        stopLoopAndPause();
        return;
      }
      segIndexRef.current = idx;
      seg = laid[idx];
      try {
        v.currentTime = seg.sourceStart;
      } catch {}
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    const output = seg.outputStart + (v.currentTime - seg.sourceStart);
    emitPlayhead(Math.min(output, total));
    rafRef.current = requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laid, total, emitPlayhead]);

  const stopLoop = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopLoopAndPause = useCallback(() => {
    stopLoop();
    const v = mainVideoRef.current;
    if (v && !v.paused) v.pause();
    const music = musicRef.current;
    if (music && !music.paused) music.pause();
    setPlaying(false);
    onPlayingChange?.(false);
  }, [stopLoop, onPlayingChange]);

  const doPlay = useCallback(() => {
    const v = mainVideoRef.current;
    if (!v || total <= 0) return;
    const startAt = playhead >= total - SEEK_EPSILON ? 0 : playhead;
    if (startAt !== playhead) applySeek(0);
    const pos = mapOutputToSource(segments, Math.min(startAt, total));
    if (pos) {
      segIndexRef.current = pos.segmentIndex;
      if (Math.abs(v.currentTime - pos.sourceTime) > SEEK_EPSILON) {
        try {
          v.currentTime = pos.sourceTime;
        } catch {}
      }
    }
    v.play().catch(() => {});
    const music = musicRef.current;
    if (music && musicSrc) {
      music.volume = Math.max(0, Math.min(1, musicVolume));
      music.play().catch(() => {});
    }
    setPlaying(true);
    onPlayingChange?.(true);
    stopLoop();
    rafRef.current = requestAnimationFrame(tick);
  }, [
    total,
    playhead,
    segments,
    applySeek,
    musicSrc,
    musicVolume,
    onPlayingChange,
    stopLoop,
    tick,
  ]);

  const doPause = useCallback(() => {
    stopLoopAndPause();
  }, [stopLoopAndPause]);

  useEffect(() => () => stopLoop(), [stopLoop]);

  useImperativeHandle(
    ref,
    () => ({
      seekTo: (sec: number) => applySeek(sec),
      play: () => doPlay(),
      pause: () => doPause(),
      getPlayhead: () => playhead,
    }),
    [applySeek, doPlay, doPause, playhead],
  );

  const togglePlay = useCallback(() => {
    if (playing) doPause();
    else doPlay();
  }, [playing, doPlay, doPause]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.code === "Space" && !(e.target as HTMLElement)?.closest("input,textarea,select")) {
        e.preventDefault();
        togglePlay();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay]);

  const mainSrc = mainAsset
    ? `/api/content-studio/projects/${projectId}/assets/${mainAsset.id}/file`
    : null;
  const outAspect = aspectRatio === "1:1" ? "1 / 1" : "9 / 16";
  const caption =
    edit.captionStyle === "none" ? null : activePhrase(phrases, playhead);

  const currentSegIdx = mapOutputToSource(segments, playhead)?.segmentIndex ?? 0;
  const mainZoom = segmentZoomFactor(currentSegIdx, edit.punchInZoom, segments.length);

  const brollOpacity = activeInsert
    ? edit.brollTransition === "dissolve"
      ? windowAlpha(
          playhead,
          activeInsert.ins.startSec,
          activeInsert.ins.endSec - activeInsert.ins.startSec,
          0.25,
        )
      : 1
    : 0;

  const hookOpacity = edit.hookTitle
    ? windowAlpha(playhead, 0, edit.hookDurationSec, 0.3)
    : 0;

  const ltOpacity =
    edit.lowerThird && edit.lowerThird.title
      ? windowAlpha(
          playhead,
          edit.lowerThird.startSec,
          edit.lowerThird.durationSec,
          0.3,
        )
      : 0;

  const capBottomPct = (cfg.marginVBottom / cfg.height) * 100;
  const capFontVw = (cfg.fontSize / cfg.width) * 100;
  const isPortrait = aspectRatio === "9:16";

  const renderCaption = () => {
    if (!caption || edit.captionStyle === "none") return null;
    const fontFamily = `${captionFontFamily(captionFont)}, Arial, sans-serif`;

    if (edit.captionStyle === "brand") {
      if (isLightBrand) {
        const baseColor = brandStyle?.surfaceHex ?? "#f2f3ed";
        return (
          <div
            style={{
              position: "absolute",
              left: "7.5%",
              right: "7.5%",
              bottom: `${capBottomPct * 0.72}%`,
              textAlign: "center",
              pointerEvents: "none",
              fontFamily,
              fontWeight: 600,
              fontSize: `${(capFontVw * 0.58).toFixed(2)}cqw`,
              lineHeight: 1.22,
              letterSpacing: "0.005em",
              color: baseColor,
              textShadow:
                "0 2px 12px rgba(0,0,0,0.55), 0 1px 2px rgba(0,0,0,0.5)",
            }}
          >
            {caption.words && caption.words.length > 0
              ? caption.words.map((w, i) => {
                  const live = playhead >= w.start && playhead < w.end;
                  const spoken = playhead >= w.end;
                  return (
                    <span
                      key={`${w.start}-${i}`}
                      style={{
                        color: live ? effectiveAccent : baseColor,
                        opacity: live ? 1 : spoken ? 0.94 : 0.66,
                        transition: "color 0.08s ease, opacity 0.08s ease",
                      }}
                    >
                      {w.text}
                      {i < caption.words.length - 1 ? " " : ""}
                    </span>
                  );
                })
              : caption.text}
          </div>
        );
      }

      const chalkColor = brandStyle?.inkHex ?? "#ffffff";
      return (
        <div
          style={{
            position: "absolute",
            left: "6%",
            right: "6%",
            bottom: `${capBottomPct * 0.82}%`,
            textAlign: "center",
            pointerEvents: "none",
            fontFamily,
            fontWeight: 800,
            fontSize: `${(capFontVw * 0.72).toFixed(2)}cqw`,
            lineHeight: 1.1,
            letterSpacing: "0.02em",
            textTransform: "uppercase",
            color: chalkColor,
            textShadow:
              "0 2px 14px rgba(0,0,0,0.72), 0 1px 3px rgba(0,0,0,0.85)",
          }}
        >
          {caption.words && caption.words.length > 0
            ? caption.words.map((w, i) => {
                const live = playhead >= w.start && playhead < w.end;
                const spoken = playhead >= w.end;
                return (
                  <span
                    key={`${w.start}-${i}`}
                    style={{
                      color: live ? effectiveAccent : chalkColor,
                      opacity: live ? 1 : spoken ? 0.96 : 0.78,
                      display: "inline-block",
                      transform: live ? "scale(1.05)" : "none",
                      transition:
                        "color 0.06s linear, opacity 0.08s ease, transform 0.06s linear",
                    }}
                  >
                    {w.text}
                    {i < caption.words.length - 1 ? "\u00a0" : ""}
                  </span>
                );
              })
            : caption.text}
        </div>
      );
    }

    if (edit.captionStyle === "editorial_minimal") {
      return (
        <div
          style={{
            position: "absolute",
            left: "8%",
            right: "8%",
            bottom: `${capBottomPct * 0.72}%`,
            textAlign: "center",
            pointerEvents: "none",
            fontFamily,
            fontWeight: 500,
            fontSize: `${(capFontVw * 0.64).toFixed(2)}cqw`,
            lineHeight: 1.2,
            letterSpacing: "0.015em",
            color: "#fff",
            textShadow: "0 2px 10px rgba(0,0,0,0.85), 0 1px 2px rgba(0,0,0,0.9)",
          }}
        >
          {caption.words && caption.words.length > 0
            ? caption.words.map((w, i) => {
                const live = playhead >= w.start && playhead < w.end;
                return (
                  <span
                    key={`${w.start}-${i}`}
                    style={{
                      color: live ? effectiveAccent : "#fff",
                      transition: "color 0.08s linear",
                    }}
                  >
                    {w.text}
                    {i < caption.words.length - 1 ? " " : ""}
                  </span>
                );
              })
            : caption.text}
        </div>
      );
    }

    if (edit.captionStyle === "pill_box") {
      return (
        <div
          style={{
            position: "absolute",
            left: "7%",
            right: "7%",
            bottom: `${capBottomPct}%`,
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              background: "rgba(0, 0, 0, 0.62)",
              padding: "0.22em 0.48em",
              borderRadius: "0.22em",
              textAlign: "center",
              fontFamily,
              fontWeight: 800,
              fontSize: `${(capFontVw * 0.84).toFixed(2)}cqw`,
              lineHeight: 1.12,
              textTransform: "uppercase",
              color: "#fff",
            }}
          >
            {caption.words && caption.words.length > 0
              ? caption.words.map((w, i) => {
                  const live = playhead >= w.start && playhead < w.end;
                  return (
                    <span
                      key={`${w.start}-${i}`}
                      style={{
                        color: live ? effectiveAccent : "#fff",
                        transition: "color 0.06s linear",
                      }}
                    >
                      {w.text}
                      {i < caption.words.length - 1 ? " " : ""}
                    </span>
                  );
                })
              : caption.text}
          </div>
        </div>
      );
    }

    if (edit.captionStyle === "clean_lower") {
      return (
        <div
          style={{
            position: "absolute",
            left: "7%",
            right: "7%",
            bottom: `${capBottomPct * 0.45}%`,
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              background: "rgba(0, 0, 0, 0.72)",
              padding: "0.24em 0.56em",
              borderRadius: 4,
              textAlign: "center",
              fontFamily,
              fontWeight: 500,
              fontSize: `${(capFontVw * 0.56).toFixed(2)}cqw`,
              lineHeight: 1.24,
              color: "#fff",
            }}
          >
            {caption.text}
          </div>
        </div>
      );
    }

    // bold_highlight (default)
    return (
      <div
        style={{
          position: "absolute",
          left: "6%",
          right: "6%",
          bottom: `${capBottomPct}%`,
          textAlign: "center",
          pointerEvents: "none",
          fontFamily,
          fontWeight: 900,
          fontSize: `${capFontVw}cqw`,
          lineHeight: 1.05,
          color: "#fff",
          textTransform: "uppercase",
          textShadow:
            "0 0 6px #000, 2px 2px 0 #000, -2px 2px 0 #000, 2px -2px 0 #000, -2px -2px 0 #000",
          WebkitTextStroke: "1px #000",
        }}
      >
        {caption.words && caption.words.length > 0
          ? caption.words.map((w, i) => {
              const live = playhead >= w.start && playhead < w.end;
              return (
                <span
                  key={`${w.start}-${i}`}
                  style={{
                    color: live ? effectiveAccent : "#fff",
                    display: "inline-block",
                    transform: live ? "scale(1.08)" : "none",
                    transition: "color 0.06s linear, transform 0.06s linear",
                  }}
                >
                  {w.text}
                  {i < caption.words.length - 1 ? "\u00a0" : ""}
                </span>
              );
            })
          : caption.text}
      </div>
    );
  };

  return (
    <div style={{ display: "grid", gap: 10, justifyItems: "center" }}>
      <div
        ref={wrapperRef}
        style={{
          position: "relative",
          width: "100%",
          maxWidth: aspectRatio === "1:1" ? 420 : 300,
          aspectRatio: outAspect,
          background: "#000",
          borderRadius: 8,
          overflow: "hidden",
          border: "1px solid var(--hairline)",
          containerType: "inline-size",
        }}
      >
        {mainSrc ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: mainZoom > 1 ? `scale(${mainZoom})` : undefined,
              transformOrigin: "center center",
              transition: "transform 0.08s linear",
            }}
          >
            <video
              ref={mainVideoRef}
              src={mainSrc}
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                setMainBrowserRotated(
                  detectBrowserRotated(e.currentTarget, mainAsset),
                );
                applySeek(playhead);
              }}
              onEnded={() => stopLoopAndPause()}
              style={{
                display: "block",
                ...coverFitStyle(mainRotation, wrapperSize),
                objectPosition: objectPos,
                filter: videoFilter,
              }}
            />
          </div>
        ) : (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              color: "var(--text-tertiary)",
              fontSize: 13,
            }}
          >
            No main clip
          </div>
        )}

        {/* B-roll overlay (supports cut or smooth dissolve) */}
        {activeBrollSrc && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                edit.brollTransition === "dissolve" ? "transparent" : "#000",
              opacity: brollOpacity,
              transition:
                edit.brollTransition === "dissolve"
                  ? "opacity 0.08s linear"
                  : undefined,
            }}
          >
            <video
              ref={brollVideoRef}
              key={activeBroll?.id}
              src={activeBrollSrc}
              muted
              playsInline
              preload="auto"
              style={{
                display: "block",
                ...coverFitStyle(previewRotation(activeBroll), wrapperSize),
                filter: videoFilter,
              }}
            />
          </div>
        )}

        {/* Animated top progress bar live preview */}
        {edit.progressBar && total > 0 && (
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: "0.45%",
              minHeight: 3,
              background: "rgba(255, 255, 255, 0.12)",
              pointerEvents: "none",
              zIndex: 4,
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.min(100, Math.max(0, (playhead / total) * 100))}%`,
                background: barAccent,
              }}
            />
          </div>
        )}

        {/* Feather-smooth bottom caption readability scrim (matches renderCaptionScrimPng) */}
        {(edit.captionStyle === "brand" || edit.captionStyle === "editorial_minimal") && (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: "42%",
              pointerEvents: "none",
              background: isLightBrand
                ? "linear-gradient(180deg, rgba(24,23,20,0) 0%, rgba(24,23,20,0.30) 48%, rgba(24,23,20,0.64) 100%)"
                : "linear-gradient(180deg, rgba(10,11,14,0) 0%, rgba(10,11,14,0.34) 48%, rgba(10,11,14,0.68) 100%)",
            }}
          />
        )}

        {/* Caption overlay */}
        {renderCaption()}

        {/* Hook Title Banner live preview (ease-out slide-down matching render.ts) */}
        {edit.hookTitle && hookOpacity > 0.01 && (
          <div
            style={{
              position: "absolute",
              top: isPortrait ? "11.5%" : "8.5%",
              left: "7%",
              right: "7%",
              display: "flex",
              justifyContent: "center",
              pointerEvents: "none",
              opacity: hookOpacity,
              transform: `translateY(${(-18 * Math.pow(1 - Math.min(Math.max(playhead, 0) / 0.38, 1), 2)).toFixed(1)}px)`,
              transition: "opacity 0.08s linear",
            }}
          >
            <div
              style={{
                maxWidth: "100%",
                background: isLightBrand && brandStyle
                  ? hexToRgba(brandStyle.surfaceHex, 0.94)
                  : brandStyle?.surfaceHex
                    ? hexToRgba(brandStyle.surfaceHex, 0.9)
                    : "rgba(10, 12, 16, 0.86)",
                border: isLightBrand && brandStyle
                  ? `1px solid ${hexToRgba(brandStyle.inkHex, 0.14)}`
                  : "1px solid rgba(255, 255, 255, 0.16)",
                borderRadius: isLightBrand ? "1.4cqw" : "2.2cqw",
                padding: "2.6cqw 4.2cqw",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "1.6cqw",
              }}
            >
              <span
                style={{
                  display: "block",
                  width: isLightBrand ? "9cqw" : "8.5cqw",
                  height: isLightBrand ? "0.45cqw" : "0.7cqw",
                  minHeight: 2,
                  borderRadius: isLightBrand ? 0 : 999,
                  background: barAccent,
                }}
              />
              <span
                style={{
                  color: brandStyle?.inkHex ?? "#fff",
                  fontWeight: isLightBrand ? 600 : 700,
                  fontSize:
                    edit.hookTitle.length > 42
                      ? "3.8cqw"
                      : edit.hookTitle.length > 26
                        ? "4.5cqw"
                        : "5.2cqw",
                  lineHeight: 1.15,
                  letterSpacing: isLightBrand ? "-0.025em" : "-0.015em",
                  textAlign: "center",
                }}
              >
                {edit.hookTitle}
              </span>
            </div>
          </div>
        )}

        {/* Lower-Third Callout live preview (ease-out slide-in matching render.ts) */}
        {edit.lowerThird && edit.lowerThird.title && ltOpacity > 0.01 && (
          <div
            style={{
              position: "absolute",
              left: "6%",
              right: "16%",
              bottom: isPortrait ? "30%" : "25%",
              display: "flex",
              justifyContent: "flex-start",
              pointerEvents: "none",
              opacity: ltOpacity,
              transform: `translateX(${(-24 * Math.pow(1 - Math.min(Math.max(playhead - edit.lowerThird.startSec, 0) / 0.42, 1), 2)).toFixed(1)}px)`,
              transition: "opacity 0.08s linear",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "stretch",
                background: isLightBrand && brandStyle
                  ? hexToRgba(brandStyle.surfaceHex, 0.95)
                  : brandStyle?.surfaceHex
                    ? hexToRgba(brandStyle.surfaceHex, 0.9)
                    : "rgba(10, 12, 16, 0.88)",
                border: isLightBrand && brandStyle
                  ? `1px solid ${hexToRgba(brandStyle.inkHex, 0.14)}`
                  : "1px solid rgba(255, 255, 255, 0.14)",
                borderRadius: "1.4cqw",
                overflow: "hidden",
              }}
            >
              <span
                style={{
                  display: "block",
                  width: "0.85cqw",
                  minWidth: 3,
                  background: barAccent,
                  flexShrink: 0,
                }}
              />
              <div
                style={{
                  padding: "1.8cqw 2.8cqw",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5cqw",
                }}
              >
                <span
                  style={{
                    color: brandStyle?.inkHex ?? "#fff",
                    fontWeight: isLightBrand ? 600 : 700,
                    fontSize: "3.6cqw",
                    lineHeight: 1.18,
                  }}
                >
                  {edit.lowerThird.title}
                </span>
                {edit.lowerThird.subtitle && (
                  <span
                    style={{
                      color: isLightBrand && brandStyle
                        ? brandStyle.mutedInkHex
                        : "rgba(242, 244, 247, 0.8)",
                      fontWeight: 500,
                      fontSize: "2.5cqw",
                      lineHeight: 1.25,
                    }}
                  >
                    {edit.lowerThird.subtitle}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {musicSrc && (
        <audio ref={musicRef} src={musicSrc} preload="auto" style={{ display: "none" }} />
      )}

      {/* Transport */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <TransportButton title="Back to start" onClick={() => applySeek(0)}>
          <SkipBack size={15} />
        </TransportButton>
        <TransportButton title={playing ? "Pause" : "Play"} onClick={togglePlay} primary>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </TransportButton>
        <TransportButton title="To end" onClick={() => applySeek(total)}>
          <SkipForward size={15} />
        </TransportButton>
        <div
          style={{
            fontFamily: "var(--font-mono, ui-monospace, monospace)",
            fontSize: 13,
            color: "var(--text-primary)",
            minWidth: 92,
            textAlign: "center",
          }}
        >
          {fmt(playhead)}{" "}
          <span style={{ color: "var(--text-tertiary)" }}>/ {fmt(total)}</span>
        </div>
        {edit.endCard?.enabled && (
          <span
            style={{
              fontSize: 11,
              color: "var(--text-tertiary)",
              border: "1px solid var(--hairline)",
              borderRadius: 999,
              padding: "2px 8px",
            }}
          >
            +{edit.endCard.durationSec.toFixed(0)}s end card
          </span>
        )}
      </div>
    </div>
  );
});

function TransportButton({
  children,
  onClick,
  title,
  primary,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  primary?: boolean;
}) {
  return (
    <Tooltip label={title}>
      <button
        type="button"
        onClick={onClick}
        aria-label={title}
        style={{
          width: primary ? 40 : 34,
          height: primary ? 40 : 34,
          borderRadius: 8,
          border: "1px solid var(--hairline-strong, var(--hairline))",
          background: primary ? "var(--accent, #ef5a24)" : "var(--bg)",
          color: primary ? "#fff" : "var(--text-primary)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          padding: 0,
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

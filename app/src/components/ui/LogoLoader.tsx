"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

import {
  ADONIS_LOGO_ASPECT,
  ADONIS_LOGO_VIEWBOX,
  ADONIS_MARK_RIBBON_CLIP_Y,
  ADONIS_MARK_RIBBON_PATH,
  ADONIS_WORD_LETTERS,
} from "./adonisLogoPath";

/**
 * Duration of the choreographed boot sequence, in ms — single source of truth
 * shared between CSS animations and `finishSwitchLoader`. The loader plays the
 * Mark 02 single-ribbon trace, cascades the title-case `Adonis` letters out of
 * the baseline, and settles cleanly before the hard reload into the new tenant.
 */
export const LOADER_DRAW_MS = 1400;

/**
 * Hold until the boot choreography completes once (measured from `startedAt`,
 * so a slow server round-trip adds no extra wait), THEN hard-reload into the
 * chosen tenant. Skipped immediately under `prefers-reduced-motion: reduce`.
 */
export async function finishSwitchLoader(startedAt: number, to = "/dashboard"): Promise<void> {
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const elapsed = Date.now() - startedAt;
  if (!reduceMotion && elapsed < LOADER_DRAW_MS) {
    await new Promise((resolve) => setTimeout(resolve, LOADER_DRAW_MS - elapsed));
  }
  window.location.assign(to);
}

/**
 * Full-screen branded boot / account-switch screen.
 *
 * Sequence:
 *  1. Subtle Clinical Cobalt ambient halo & precision corner registration frame.
 *  2. Mark 02 (Diagonal Switchback) traces continuously along its single-stroke
 *     ribbon path with a leading Cobalt energy comet and flat horizontal cuts.
 *  3. Title-case `Adonis` glyphs cascade up from behind a clean baseline mask.
 *  4. A 1px Cobalt calibration rail charges smoothly and holds calmly through
 *     the hard reload.
 */
export function LogoLoader({ label = "Switching account" }: { label?: string }) {
  const [mounted, setMounted] = useState(false);
  const uid = useId().replace(/:/g, "");
  const markClipId = `aa-ldr-mark-${uid}`;
  const wordClipId = `aa-ldr-word-${uid}`;

  useEffect(() => setMounted(true), []);

  const logoH = 40;
  const logoW = Math.round(logoH * ADONIS_LOGO_ASPECT);

  const overlay = (
    <div
      role="status"
      aria-live="polite"
      className="aa-loader-root"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg)",
        color: "var(--text-primary)",
        overflow: "hidden",
      }}
    >
      <div className="aa-loader-glow" aria-hidden="true" />

      <div className="aa-loader-stage">
        <span className="aa-loader-tick aa-loader-tick--tl" aria-hidden="true" />
        <span className="aa-loader-tick aa-loader-tick--tr" aria-hidden="true" />
        <span className="aa-loader-tick aa-loader-tick--bl" aria-hidden="true" />
        <span className="aa-loader-tick aa-loader-tick--br" aria-hidden="true" />

        <svg
          className="aa-loader-svg"
          viewBox={ADONIS_LOGO_VIEWBOX}
          width={logoW}
          height={logoH}
          aria-hidden="true"
        >
          <defs>
            <clipPath id={markClipId}>
              <rect x="-12" y="-12" width="90" height={ADONIS_MARK_RIBBON_CLIP_Y + 12} />
            </clipPath>
            <clipPath id={wordClipId}>
              <rect x="64" y="-8" width="190" height="54.85" />
            </clipPath>
          </defs>

          {/* Mark 02 single-ribbon continuous vector trace */}
          <g clipPath={`url(#${markClipId})`}>
            <path
              d={ADONIS_MARK_RIBBON_PATH}
              className="aa-loader-track"
              fill="none"
              stroke="currentColor"
              strokeWidth="6"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
            <path
              d={ADONIS_MARK_RIBBON_PATH}
              pathLength={100}
              className="aa-loader-spark"
              fill="none"
              stroke="var(--accent, #5B95FF)"
              strokeWidth="6.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={ADONIS_MARK_RIBBON_PATH}
              pathLength={100}
              className="aa-loader-ribbon"
              fill="none"
              stroke="currentColor"
              strokeWidth="6"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          </g>

          {/* Staggered baseline-masked optical reveal for "Adonis" */}
          <g clipPath={`url(#${wordClipId})`}>
            {ADONIS_WORD_LETTERS.map((d, idx) => (
              <path
                key={idx}
                d={d}
                fill="currentColor"
                className="aa-loader-glyph"
                style={{ animationDelay: `${460 + idx * 46}ms` }}
              />
            ))}
          </g>
        </svg>

        <div className="aa-loader-rail" aria-hidden="true">
          <div className="aa-loader-rail-fill" />
        </div>

        <div className="aa-loader-meta">
          <span className="aa-loader-dot" aria-hidden="true" />
          <span className="aa-loader-label">{label}</span>
        </div>
      </div>

      <style>{`
        .aa-loader-root {
          animation: aaLoaderBackdrop 200ms cubic-bezier(0.16, 1, 0.3, 1) both;
        }
        .aa-loader-glow {
          position: absolute;
          width: min(560px, 90vw);
          height: 280px;
          border-radius: 999px;
          background: radial-gradient(
            ellipse at center,
            color-mix(in srgb, var(--accent, #5B95FF) 15%, transparent) 0%,
            color-mix(in srgb, var(--accent, #5B95FF) 4%, transparent) 44%,
            transparent 72%
          );
          pointer-events: none;
          animation: aaLoaderGlow 1100ms cubic-bezier(0.16, 1, 0.3, 1) both;
        }
        .aa-loader-stage {
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 40px 56px 34px;
          gap: 22px;
        }
        .aa-loader-tick {
          position: absolute;
          width: 10px;
          height: 10px;
          border-color: color-mix(in srgb, var(--text-primary) 22%, transparent);
          border-style: solid;
          border-width: 0;
          pointer-events: none;
          animation: aaLoaderFrame 520ms cubic-bezier(0.16, 1, 0.3, 1) 80ms both;
        }
        .aa-loader-tick--tl { top: 0; left: 0; border-top-width: 1px; border-left-width: 1px; }
        .aa-loader-tick--tr { top: 0; right: 0; border-top-width: 1px; border-right-width: 1px; }
        .aa-loader-tick--bl { bottom: 0; left: 0; border-bottom-width: 1px; border-left-width: 1px; }
        .aa-loader-tick--br { bottom: 0; right: 0; border-bottom-width: 1px; border-right-width: 1px; }

        .aa-loader-svg {
          display: block;
          overflow: visible;
          animation: aaLoaderSettle 1050ms cubic-bezier(0.16, 1, 0.3, 1) both;
        }
        .aa-loader-track {
          opacity: 0.11;
        }
        .aa-loader-ribbon {
          stroke-dasharray: 101;
          stroke-dashoffset: 101;
          animation: aaLoaderRibbon 780ms cubic-bezier(0.32, 0.08, 0.24, 1) 60ms forwards;
        }
        .aa-loader-spark {
          stroke-dasharray: 18 120;
          stroke-dashoffset: 18;
          opacity: 0;
          animation: aaLoaderSpark 820ms cubic-bezier(0.32, 0.08, 0.24, 1) 45ms forwards;
        }
        .aa-loader-glyph {
          opacity: 0;
          transform: translateY(15px);
          animation: aaLoaderGlyph 440ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }

        .aa-loader-rail {
          width: 168px;
          height: 1.5px;
          background: color-mix(in srgb, var(--text-primary) 12%, transparent);
          overflow: hidden;
          border-radius: 1px;
        }
        .aa-loader-rail-fill {
          width: 100%;
          height: 100%;
          background: var(--accent, #5B95FF);
          transform-origin: left center;
          transform: scaleX(0);
          animation: aaLoaderRail 1160ms cubic-bezier(0.22, 1, 0.36, 1) 120ms forwards;
        }

        .aa-loader-meta {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          animation: aaLoaderMeta 420ms cubic-bezier(0.16, 1, 0.3, 1) 240ms both;
        }
        .aa-loader-dot {
          width: 6px;
          height: 6px;
          border-radius: 999px;
          background: var(--accent, #5B95FF);
          animation: aaLoaderDot 1600ms ease-in-out 700ms infinite;
        }
        .aa-loader-label {
          font-family: var(--font-mono), ui-monospace, monospace;
          font-size: 11px;
          letter-spacing: 0.16em;
          text-transform: uppercase;
          color: var(--text-tertiary);
        }

        @keyframes aaLoaderBackdrop {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes aaLoaderGlow {
          0%   { opacity: 0; transform: scale(0.76); }
          55%  { opacity: 1; transform: scale(1.04); }
          100% { opacity: 0.85; transform: scale(1); }
        }
        @keyframes aaLoaderFrame {
          from { opacity: 0; transform: scale(1.06); }
          to   { opacity: 1; transform: scale(1); }
        }
        @keyframes aaLoaderSettle {
          from { transform: scale(0.965); }
          to   { transform: scale(1); }
        }
        @keyframes aaLoaderRibbon {
          from { stroke-dashoffset: 101; }
          to   { stroke-dashoffset: 0; }
        }
        @keyframes aaLoaderSpark {
          0%   { stroke-dashoffset: 18; opacity: 0; }
          14%  { opacity: 0.95; }
          80%  { opacity: 0.85; }
          100% { stroke-dashoffset: -102; opacity: 0; }
        }
        @keyframes aaLoaderGlyph {
          from { opacity: 0; transform: translateY(15px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes aaLoaderRail {
          0%   { transform: scaleX(0); }
          72%  { transform: scaleX(0.86); }
          100% { transform: scaleX(1); }
        }
        @keyframes aaLoaderMeta {
          from { opacity: 0; transform: translateY(4px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes aaLoaderDot {
          0%, 100% { opacity: 1; transform: scale(1); }
          50%      { opacity: 0.42; transform: scale(0.82); }
        }

        @media (prefers-reduced-motion: reduce) {
          .aa-loader-root,
          .aa-loader-glow,
          .aa-loader-tick,
          .aa-loader-svg,
          .aa-loader-ribbon,
          .aa-loader-spark,
          .aa-loader-glyph,
          .aa-loader-rail-fill,
          .aa-loader-meta,
          .aa-loader-dot {
            animation: none !important;
          }
          .aa-loader-ribbon { stroke-dashoffset: 0; }
          .aa-loader-spark { opacity: 0; }
          .aa-loader-glyph { opacity: 1; transform: none; }
          .aa-loader-rail-fill { transform: scaleX(1); }
          .aa-loader-meta { opacity: 1; transform: none; }
        }
      `}</style>
    </div>
  );

  if (!mounted) return null;
  return createPortal(overlay, document.body);
}

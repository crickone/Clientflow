"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, Share2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import type { MonthlyRecap } from "@/lib/clientapp/monthlyRecapModel";

function readCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Paint a razor-sharp 1080x1920 (9:16 Instagram Stories / WhatsApp Status)
 * PNG wearing the business's live brand theme tokens and logo.
 */
async function renderStoryPng(recap: MonthlyRecap, logoSrc: string | null): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const bg = readCssVar("--bg", "#090A0D");
  const surface = readCssVar("--surface-1", "#12141A");
  const surface2 = readCssVar("--surface-2", "#1A1D25");
  const accent = readCssVar("--accent", "#D4AF37");
  const ink = readCssVar("--text-primary", "#F5F6F7");
  const muted = readCssVar("--text-secondary", "#A6ADB8");
  const tertiary = readCssVar("--text-tertiary", "#7C8491");

  // Backdrop
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Top-right + bottom-left atmospheric brand glow
  const glowTop = ctx.createRadialGradient(880, 260, 40, 880, 260, 760);
  glowTop.addColorStop(0, `${accent}36`);
  glowTop.addColorStop(1, "transparent");
  ctx.fillStyle = glowTop;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const glowBot = ctx.createRadialGradient(200, 1620, 30, 200, 1620, 620);
  glowBot.addColorStop(0, `${accent}20`);
  glowBot.addColorStop(1, "transparent");
  ctx.fillStyle = glowBot;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer editorial frame
  const pad = 72;
  const cardX = pad;
  const cardY = 110;
  const cardW = canvas.width - pad * 2;
  const cardH = canvas.height - 220;
  ctx.fillStyle = surface;
  ctx.strokeStyle = `${ink}24`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 44);
  ctx.fill();
  ctx.stroke();

  // Top accent bar inside frame
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(cardX + 64, cardY + 64, 92, 8, 999);
  ctx.fill();

  // Header: business logo or wordmark + month pill
  let headerY = cardY + 136;
  const logoImg = logoSrc ? await loadImage(logoSrc) : null;
  if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
    const maxH = 54;
    const maxW = 360;
    const scale = Math.min(maxH / logoImg.naturalHeight, maxW / logoImg.naturalWidth);
    const drawW = logoImg.naturalWidth * scale;
    const drawH = logoImg.naturalHeight * scale;
    ctx.drawImage(logoImg, cardX + 64, cardY + 96, drawW, drawH);
  } else {
    ctx.fillStyle = ink;
    ctx.font = "700 34px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(recap.businessName.toUpperCase(), cardX + 64, headerY);
  }

  // Month pill top-right
  const pillText = `${recap.shortMonth} RECAP`;
  ctx.font = "700 22px ui-monospace, SFMono-Regular, monospace";
  const pillW = ctx.measureText(pillText).width + 44;
  ctx.fillStyle = `${accent}24`;
  ctx.strokeStyle = `${accent}66`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cardX + cardW - 64 - pillW, cardY + 100, pillW, 48, 999);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.textAlign = "center";
  ctx.fillText(pillText, cardX + cardW - 64 - pillW / 2, cardY + 132);
  ctx.textAlign = "left";

  // Giant Hero Number
  ctx.fillStyle = ink;
  ctx.font = "800 186px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(recap.heroNumber, cardX + 60, cardY + 490);

  // Hero caption
  ctx.fillStyle = accent;
  ctx.font = "700 26px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(recap.heroCaption, cardX + 64, cardY + 550);

  // Editorial headline (wrapped)
  ctx.fillStyle = ink;
  ctx.font = "700 56px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  let y = cardY + 670;
  let line = "";
  for (const word of recap.headline.split(" ")) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > cardW - 128 && line) {
      ctx.fillText(line, cardX + 64, y);
      line = word;
      y += 68;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, cardX + 64, y);

  // Subline (wrapped)
  ctx.fillStyle = muted;
  ctx.font = "400 32px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  y += 58;
  line = "";
  for (const word of recap.subline.split(" ")) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > cardW - 128 && line) {
      ctx.fillText(line, cardX + 64, y);
      line = word;
      y += 44;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, cardX + 64, y);

  // 2x2 Stat Grid
  if (recap.tiles.length > 0) {
    const cols = recap.tiles.length === 1 ? 1 : 2;
    const gap = 24;
    const tileW = (cardW - 128 - gap * (cols - 1)) / cols;
    const tileH = 196;
    const gridTop = cardY + 910;

    recap.tiles.forEach((tile, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const tx = cardX + 64 + col * (tileW + gap);
      const ty = gridTop + row * (tileH + gap);

      ctx.fillStyle = surface2;
      ctx.strokeStyle = `${ink}14`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tileW, tileH, 26);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = tertiary;
      ctx.font = "600 22px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(tile.label.toUpperCase(), tx + 32, ty + 60);

      ctx.fillStyle = ink;
      ctx.font = "800 62px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(tile.value, tx + 32, ty + 144);
    });
  }

  // Highlights pills
  if (recap.highlights.length > 0) {
    let hy = cardY + 1370;
    for (const h of recap.highlights) {
      ctx.fillStyle = `${accent}16`;
      ctx.strokeStyle = `${accent}36`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cardX + 64, hy, cardW - 128, 76, 20);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = ink;
      ctx.font = "600 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(h, cardX + 94, hy + 48);
      hy += 94;
    }
  }

  // Footer colophon
  ctx.strokeStyle = `${ink}18`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + 64, cardY + cardH - 126);
  ctx.lineTo(cardX + cardW - 64, cardY + cardH - 126);
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = "600 26px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  const who = recap.memberFirstName ? `${recap.memberFirstName} · ${recap.monthLabel}` : recap.monthLabel;
  ctx.fillText(who, cardX + 64, cardY + cardH - 64);

  ctx.textAlign = "right";
  ctx.fillStyle = tertiary;
  ctx.font = "700 22px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("POWERED BY ADONIS", cardX + cardW - 64, cardY + cardH - 64);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

export function MonthlyRecapCard({
  recap,
  logoSrc,
}: {
  recap: MonthlyRecap;
  logoSrc: string | null;
}) {
  const [busy, setBusy] = useState(false);

  const downloadBlob = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${recap.businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${recap.monthKey}-recap.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const shareStory = async (forceDownload: boolean) => {
    setBusy(true);
    try {
      const blob = await renderStoryPng(recap, logoSrc);
      if (!blob) {
        toast.error("Could not render recap image.");
        return;
      }
      const filename = `${recap.monthKey}-recap.png`;
      const file = new File([blob], filename, { type: "image/png" });
      if (!forceDownload && typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${recap.businessName} — ${recap.monthLabel} Recap`,
        });
        return;
      }
      downloadBlob(blob);
      toast.success("Story card saved as PNG — ready to share.");
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        toast.error("Could not share recap image.");
      }
    } finally {
      setBusy(false);
    }
  };

  const hasActivity = recap.totalSessions > 0 || recap.mealsLoggedDays > 0;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Month switcher */}
      {recap.availableMonths.length > 1 && (
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
          {recap.availableMonths.map((m) => {
            const active = m.key === recap.monthKey;
            return (
              <Link
                key={m.key}
                href={`/app/recap?month=${encodeURIComponent(m.key)}`}
                style={{
                  flex: "0 0 auto",
                  padding: "7px 13px",
                  borderRadius: 999,
                  border: `1px solid ${active ? "var(--accent)" : "var(--hairline)"}`,
                  background: active ? "var(--accent-soft)" : "var(--surface-1)",
                  color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                  fontSize: 12.5,
                  fontWeight: active ? 700 : 500,
                  textDecoration: "none",
                }}
              >
                {m.label}
              </Link>
            );
          })}
        </div>
      )}

      {/* Branded 9:16 editorial story card preview */}
      <article className="pk-recap-card" aria-label={`${recap.monthLabel} recap card`}>
        <div className="pk-recap-glow" aria-hidden />
        <div style={{ position: "relative", zIndex: 1, display: "grid", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {recap.businessName}
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "4px 10px",
                borderRadius: 999,
                background: "var(--accent-soft)",
                border: "1px solid color-mix(in srgb, var(--accent) 40%, transparent)",
                color: "var(--accent-ink)",
                fontSize: 10.5,
                fontWeight: 700,
                letterSpacing: "0.08em",
                fontFamily: "var(--font-mono), monospace",
                flexShrink: 0,
              }}
            >
              <Sparkles size={11} aria-hidden />
              {recap.shortMonth}
            </span>
          </div>

          <div style={{ display: "grid", gap: 4, paddingTop: 6 }}>
            <div
              style={{
                fontSize: 64,
                fontWeight: 800,
                lineHeight: 0.98,
                letterSpacing: "-0.04em",
                color: "var(--text-primary)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {recap.heroNumber}
            </div>
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.14em",
                color: "var(--accent-ink)",
                fontFamily: "var(--font-mono), monospace",
                marginTop: 4,
              }}
            >
              {recap.heroCaption}
            </div>
          </div>

          <div style={{ display: "grid", gap: 5 }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, lineHeight: 1.15, letterSpacing: "-0.02em", color: "var(--text-primary)" }}>
              {recap.headline}
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: "var(--text-secondary)" }}>
              {recap.subline}
            </p>
          </div>

          {recap.tiles.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: recap.tiles.length === 1 ? "1fr" : "1fr 1fr", gap: 8 }}>
              {recap.tiles.map((tile) => (
                <div
                  key={tile.label}
                  style={{
                    padding: "12px 13px",
                    borderRadius: 14,
                    background: "color-mix(in srgb, var(--surface-2) 85%, transparent)",
                    border: "1px solid var(--hairline)",
                    display: "grid",
                    gap: 4,
                  }}
                >
                  <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
                    {tile.label}
                  </span>
                  <span style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
                    {tile.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {recap.highlights.length > 0 && (
            <div style={{ display: "grid", gap: 6 }}>
              {recap.highlights.map((h) => (
                <div
                  key={h}
                  style={{
                    padding: "9px 12px",
                    borderRadius: 12,
                    background: "var(--accent-soft)",
                    border: "1px solid color-mix(in srgb, var(--accent) 26%, transparent)",
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                  }}
                >
                  {h}
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              borderTop: "1px solid var(--hairline)",
              paddingTop: 12,
              marginTop: 4,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              fontSize: 11.5,
              color: "var(--text-tertiary)",
            }}
          >
            <span>
              {recap.memberFirstName ? `${recap.memberFirstName} · ` : ""}
              {recap.monthLabel}
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "var(--font-mono), monospace", fontSize: 10, letterSpacing: "0.08em" }}>
              <AdonisMark size={11} />
              ADONIS
            </span>
          </div>
        </div>
      </article>

      {/* Share / Save Story Actions */}
      {hasActivity && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
          <button
            type="button"
            onClick={() => void shareStory(false)}
            disabled={busy}
            className="pk-magic-cta"
          >
            <Share2 size={15} />
            <span>{busy ? "Rendering…" : "Share to Stories"}</span>
          </button>
          <button
            type="button"
            onClick={() => void shareStory(true)}
            disabled={busy}
            aria-label="Save recap PNG"
            title="Save PNG image"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              padding: "0 14px",
              minHeight: 44,
              borderRadius: 12,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
              color: "var(--text-primary)",
              fontSize: 13.5,
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            <Download size={15} />
            <span>Save</span>
          </button>
        </div>
      )}
    </div>
  );
}

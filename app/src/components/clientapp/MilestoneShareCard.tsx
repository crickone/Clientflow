"use client";

import { useState } from "react";
import { Download, Share2 } from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import type { MilestoneSummary } from "@/lib/clientapp/milestones";

function readCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

/**
 * Paint a sharp 1080x1350 social-ready milestone PNG completely client-side
 * wearing the tenant's live theme tokens and subtle "Powered by ADONIS" mark.
 */
async function renderMilestonePng(summary: MilestoneSummary): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const bg = readCssVar("--bg", "#0B0C0E");
  const surface = readCssVar("--surface-1", "#131519");
  const surface2 = readCssVar("--surface-2", "#1A1D23");
  const accent = readCssVar("--accent", "#5B95FF");
  const ink = readCssVar("--text-primary", "#F5F6F7");
  const muted = readCssVar("--text-secondary", "#A4ABB5");
  const tertiary = readCssVar("--text-tertiary", "#7F8794");

  // Canvas backdrop
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle top-right accent radial glow
  const glow = ctx.createRadialGradient(860, 220, 40, 860, 220, 620);
  glow.addColorStop(0, `${accent}33`);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer card frame
  const pad = 76;
  const cardX = pad;
  const cardY = pad;
  const cardW = canvas.width - pad * 2;
  const cardH = canvas.height - pad * 2;
  ctx.fillStyle = surface;
  ctx.strokeStyle = `${ink}24`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 36);
  ctx.fill();
  ctx.stroke();

  // Business header
  ctx.fillStyle = ink;
  ctx.font = "600 34px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(summary.businessName.toUpperCase(), cardX + 64, cardY + 104);

  // Accent dot + Eyebrow
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(cardX + 74, cardY + 280, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "600 24px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(summary.eyebrow, cardX + 100, cardY + 288);

  // Main headline (simple two-line wrap)
  ctx.fillStyle = ink;
  ctx.font = "700 84px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  const words = summary.headline.split(" ");
  let line = "";
  let y = cardY + 410;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > cardW - 128 && line) {
      ctx.fillText(line, cardX + 64, y);
      line = w;
      y += 96;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, cardX + 64, y);

  // Subline
  ctx.fillStyle = muted;
  ctx.font = "400 32px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(summary.subline, cardX + 64, y + 72);

  // Stat tiles row
  if (summary.stats.length > 0) {
    const tileGap = 24;
    const tileW = (cardW - 128 - tileGap * (summary.stats.length - 1)) / summary.stats.length;
    const tileY = cardY + cardH - 360;
    const tileH = 190;
    summary.stats.forEach((stat, idx) => {
      const tx = cardX + 64 + idx * (tileW + tileGap);
      ctx.fillStyle = surface2;
      ctx.beginPath();
      ctx.roundRect(tx, tileY, tileW, tileH, 22);
      ctx.fill();

      ctx.fillStyle = tertiary;
      ctx.font = "500 24px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(stat.label.toUpperCase(), tx + 30, tileY + 58);

      ctx.fillStyle = ink;
      ctx.font = "700 54px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(stat.value, tx + 30, tileY + 138);
    });
  }

  // Footer colophon
  ctx.strokeStyle = `${ink}18`;
  ctx.beginPath();
  ctx.moveTo(cardX + 64, cardY + cardH - 116);
  ctx.lineTo(cardX + cardW - 64, cardY + cardH - 116);
  ctx.stroke();

  ctx.fillStyle = tertiary;
  ctx.font = "500 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  const who = summary.memberFirstName ? `${summary.memberFirstName} · ` : "";
  ctx.fillText(`${who}Verified member progress`, cardX + 64, cardY + cardH - 58);

  ctx.textAlign = "right";
  ctx.fillStyle = muted;
  ctx.font = "600 24px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("POWERED BY ADONIS", cardX + cardW - 64, cardY + cardH - 58);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

export function MilestoneShareCard({ summary }: { summary: MilestoneSummary }) {
  const [busy, setBusy] = useState(false);

  async function handleShare() {
    setBusy(true);
    try {
      const blob = await renderMilestonePng(summary);
      if (!blob) {
        toast.error("Could not generate milestone image.");
        return;
      }
      const file = new File([blob], "milestone.png", { type: "image/png" });
      if (typeof navigator !== "undefined" && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${summary.businessName} — ${summary.headline}`,
        });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "milestone.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Milestone card saved");
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      toast.error("Could not share milestone card.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Shareable progress milestone"
      style={{
        background:
          "linear-gradient(155deg, var(--accent-soft) 0%, var(--surface-1) 42%, var(--surface-1) 100%)",
        border: "1px solid var(--accent-ring)",
        borderRadius: "var(--radius-lg, 16px)",
        padding: 18,
        boxShadow: "var(--shadow-1)",
        display: "grid",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <span
          style={{
            fontFamily: "var(--font-mono), monospace",
            fontSize: 10.5,
            letterSpacing: "0.09em",
            textTransform: "uppercase",
            color: "var(--accent-ink)",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: "var(--accent)",
              display: "inline-block",
            }}
          />
          {summary.eyebrow}
        </span>
        <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)" }}>
          {summary.businessName}
        </span>
      </div>

      <div style={{ display: "grid", gap: 4 }}>
        <h3
          style={{
            margin: 0,
            fontFamily: "var(--font-heading), sans-serif",
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: "-0.02em",
            color: "var(--text-primary)",
            lineHeight: 1.15,
          }}
        >
          {summary.headline}
        </h3>
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.45 }}>
          {summary.subline}
        </p>
      </div>

      {summary.stats.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${summary.stats.length}, minmax(0, 1fr))`,
            gap: 8,
          }}
        >
          {summary.stats.map((s) => (
            <div
              key={s.label}
              style={{
                background: "var(--surface-2)",
                border: "1px solid var(--hairline)",
                borderRadius: 10,
                padding: "9px 10px",
                display: "grid",
                gap: 2,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>{s.label}</span>
              <strong
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {s.value}
              </strong>
            </div>
          ))}
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingTop: 10,
          borderTop: "1px solid var(--hairline)",
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11,
            color: "var(--text-tertiary)",
          }}
        >
          <AdonisMark size={12} />
          <span>Powered by ADONIS</span>
        </span>

        <button
          type="button"
          onClick={handleShare}
          disabled={busy}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            height: 36,
            padding: "0 14px",
            borderRadius: 999,
            border: "none",
            background: "var(--accent)",
            color: "var(--accent-contrast)",
            fontSize: 12.5,
            fontWeight: 600,
            cursor: busy ? "wait" : "pointer",
            opacity: busy ? 0.7 : 1,
          }}
        >
          {busy ? <Download size={14} /> : <Share2 size={14} />}
          {busy ? "Creating..." : "Share card"}
        </button>
      </div>
    </section>
  );
}

"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import {
  Check,
  ExternalLink,
  Image as ImageIcon,
  Palette,
  RotateCcw,
  Sliders,
  Smartphone,
  Sparkles,
  Type,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  BODY_FONTS,
  CLIENT_APP_HEADING_FONTS,
  CLIENT_APP_PRESETS,
  DEFAULT_BODY_FONT,
  findClientAppPreset,
  isHexColor,
  RADIUS_STYLES,
  resolveThemeVars,
  type RadiusStyle,
  type ThemeConfig,
} from "@/lib/theme";
import { saveClientAppThemeAction } from "@/app/my-app/actions";

function cssMapFromTheme(cfg: ThemeConfig): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of resolveThemeVars(cfg)) out[k] = v;
  return out;
}

const RADIUS_PX: Record<RadiusStyle, { card: number; btn: number; chip: number }> = {
  sharp: { card: 8, btn: 6, chip: 5 },
  balanced: { card: 12, btn: 9, chip: 7 },
  rounded: { card: 18, btn: 12, chip: 10 },
};

export function ClientAppThemeStudio({
  initialTheme,
  canEdit,
  businessName,
  venueType = "gym",
  initialLogoSrc = null,
  brandDirection = null,
}: {
  initialTheme: ThemeConfig;
  canEdit: boolean;
  businessName: string;
  venueType?: string;
  initialLogoSrc?: string | null;
  brandDirection?: { directionId: string; bg: string; accent: string; presetId?: string } | null;
}) {
  const initialPreset =
    findClientAppPreset(initialTheme.presetId) ??
    CLIENT_APP_PRESETS.find((p) => p.bg.toLowerCase() === initialTheme.bg.toLowerCase()) ??
    null;

  const [presetId, setPresetId] = useState<string | null>(initialPreset?.id ?? null);
  const [bg, setBg] = useState<string>(initialTheme.bg);
  const [accent, setAccent] = useState<string>(initialTheme.accent);
  const [headingFont, setHeadingFont] = useState<string>(initialTheme.headingFont || "clash");
  const [bodyFont, setBodyFont] = useState<string>(initialTheme.bodyFont || DEFAULT_BODY_FONT);
  const [radiusStyle, setRadiusStyle] = useState<RadiusStyle>(initialTheme.radiusStyle ?? "balanced");
  const [logoSrc, setLogoSrc] = useState<string | null>(initialLogoSrc);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [previewMode, setPreviewMode] = useState<"live" | "iframe">("live");
  const [previewRev, setPreviewRev] = useState<number>(1);
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const serialize = (s: {
    presetId: string | null;
    bg: string;
    accent: string;
    headingFont: string;
    bodyFont: string;
    radiusStyle: RadiusStyle;
  }) =>
    `${s.presetId ?? ""}:${s.bg.trim().toLowerCase()}:${s.accent.trim().toLowerCase()}:${s.headingFont}:${s.bodyFont}:${s.radiusStyle}`;

  const [savedKey, setSavedKey] = useState<string>(() =>
    serialize({
      presetId: initialPreset?.id ?? null,
      bg: initialTheme.bg,
      accent: initialTheme.accent,
      headingFont: initialTheme.headingFont || "clash",
      bodyFont: initialTheme.bodyFont || DEFAULT_BODY_FONT,
      radiusStyle: initialTheme.radiusStyle ?? "balanced",
    }),
  );

  const currentKey = serialize({ presetId, bg, accent, headingFont, bodyFont, radiusStyle });
  const isDirty = currentKey !== savedKey;
  const bgValid = isHexColor(bg);
  const accentValid = isHexColor(accent);
  const canSave = canEdit && isDirty && bgValid && accentValid && !isPending;

  const previewTheme: ThemeConfig = useMemo(
    () => ({
      bg: bgValid ? bg : initialTheme.bg,
      accent: accentValid ? accent : initialTheme.accent,
      headingFont,
      bodyFont,
      radiusStyle,
      ...(presetId ? { presetId } : {}),
    }),
    [bg, bgValid, accent, accentValid, headingFont, bodyFont, radiusStyle, presetId, initialTheme.bg, initialTheme.accent],
  );

  const pv = useMemo(() => cssMapFromTheme(previewTheme), [previewTheme]);
  const rPx = RADIUS_PX[radiusStyle];
  const isClinic = venueType === "clinic";

  function selectPreset(id: string) {
    const preset = findClientAppPreset(id);
    if (!preset) return;
    setPresetId(preset.id);
    setBg(preset.bg);
    setAccent(preset.accent);
  }

  function applyBrandDirection() {
    if (!brandDirection) return;
    setPresetId(brandDirection.presetId ?? null);
    setBg(brandDirection.bg);
    setAccent(brandDirection.accent);
    toast.success("Loaded colours from your Brand Direction. Click Save changes to apply.");
  }

  function handleCustomBg(nextBg: string) {
    setBg(nextBg);
    const matching = CLIENT_APP_PRESETS.find((p) => p.bg.toLowerCase() === nextBg.trim().toLowerCase());
    setPresetId(matching ? matching.id : null);
  }

  function handleSave() {
    if (!canSave) return;
    startTransition(async () => {
      const res = await saveClientAppThemeAction({
        presetId,
        bg,
        accent,
        headingFont,
        bodyFont,
        radiusStyle,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const nextPreset = res.theme.presetId ?? null;
      setPresetId(nextPreset);
      setSavedKey(
        serialize({
          presetId: nextPreset,
          bg: res.theme.bg,
          accent: res.theme.accent,
          headingFont: res.theme.headingFont,
          bodyFont: res.theme.bodyFont ?? DEFAULT_BODY_FONT,
          radiusStyle: res.theme.radiusStyle ?? "balanced",
        }),
      );
      setPreviewRev((n) => n + 1);
      toast.success("Client app appearance saved");
    });
  }

  async function handleLogoUpload(file: File) {
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/branding/logo", { method: "POST", body: fd });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) {
        toast.error(data?.error ?? "Could not upload logo.");
        return;
      }
      setLogoSrc(`/api/branding/logo?v=${Date.now()}`);
      setPreviewRev((n) => n + 1);
      toast.success("App logo updated");
    } finally {
      setUploadingLogo(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="myapp-grid">
      {/* Left: Open app + Instant Live Phone Preview */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
        <Card style={{ padding: 18, width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Smartphone size={17} style={{ color: "var(--accent-ink)" }} />
              <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>Your member app</div>
            </div>
            <div style={{ display: "inline-flex", borderRadius: 8, border: "1px solid var(--hairline)", overflow: "hidden" }}>
              <button
                type="button"
                onClick={() => setPreviewMode("live")}
                style={{
                  padding: "4px 9px",
                  border: 0,
                  background: previewMode === "live" ? "var(--surface-2)" : "transparent",
                  color: previewMode === "live" ? "var(--text-primary)" : "var(--text-tertiary)",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Live mockup
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("iframe")}
                style={{
                  padding: "4px 9px",
                  border: 0,
                  borderLeft: "1px solid var(--hairline)",
                  background: previewMode === "iframe" ? "var(--surface-2)" : "transparent",
                  color: previewMode === "iframe" ? "var(--text-primary)" : "var(--text-tertiary)",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Login screen
              </button>
            </div>
          </div>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55, margin: "0 0 12px" }}>
            Live at{" "}
            <code style={{ fontFamily: "var(--font-mono), monospace", color: "var(--accent-ink)" }}>/app</code>.
            Changes preview immediately below and take effect across every member screen on save.
          </p>
          <a href="/app" target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm">
              <ExternalLink size={14} /> Open member app
            </Button>
          </a>
        </Card>

        {/* Phone Bezel */}
        <div
          style={{
            width: "min(324px, 88vw)",
            aspectRatio: "320 / 640",
            boxSizing: "border-box",
            borderRadius: 36,
            border: "9px solid #0b0b0d",
            boxShadow: "var(--shadow-2)",
            overflow: "hidden",
            background: pv["--bg"],
            color: pv["--text-primary"],
            fontFamily: pv["--font-body"] ?? "var(--font-geist), sans-serif",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {previewMode === "iframe" ? (
            <iframe
              key={previewRev}
              src={`/app/login?preview=${previewRev}`}
              title={`${businessName || "Client"} app preview`}
              style={{ width: "100%", height: "100%", border: "none" }}
            />
          ) : (
            <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              {/* Mini top bar */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "12px 14px",
                  borderBottom: `1px solid ${pv["--hairline"]}`,
                  background: pv["--glass"],
                }}
              >
                {logoSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoSrc}
                    alt={businessName}
                    style={{ height: 18, maxWidth: 140, objectFit: "contain" }}
                  />
                ) : (
                  <span style={{ fontSize: 13, fontWeight: 700, color: pv["--text-primary"] }}>
                    {businessName || "Your Brand"}
                  </span>
                )}
                <span
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: rPx.chip,
                    border: `1px solid ${pv["--hairline-strong"]}`,
                    background: pv["--surface-1"],
                    color: pv["--text-primary"],
                    fontSize: 10,
                    fontWeight: 700,
                    fontFamily: "var(--font-mono), monospace",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  CT
                </span>
              </div>

              {/* Mini body */}
              <div style={{ flex: 1, padding: 14, display: "grid", gap: 11, alignContent: "start" }}>
                {/* Smart strip */}
                <div style={{ display: "flex", gap: 6, overflow: "hidden" }}>
                  {(isClinic ? ["Receipts", "Ask", "Check-in"] : ["This Week", "Habits 3/4", "Progress"]).map(
                    (lbl, idx) => (
                      <span
                        key={lbl}
                        style={{
                          padding: "5px 9px",
                          borderRadius: rPx.chip,
                          border: `1px solid ${idx === 0 ? pv["--accent-ring"] : pv["--hairline"]}`,
                          background: idx === 0 ? pv["--accent-soft"] : pv["--surface-1"],
                          color: idx === 0 ? pv["--accent-ink"] : pv["--text-secondary"],
                          fontSize: 10.5,
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {lbl}
                      </span>
                    ),
                  )}
                </div>

                {/* Primary Card */}
                {isClinic ? (
                  <>
                    <div
                      style={{
                        padding: 13,
                        borderRadius: rPx.card,
                        border: `1px solid ${pv["--hairline-strong"]}`,
                        background: pv["--surface-1"],
                        display: "grid",
                        gap: 10,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 9.5, fontFamily: "var(--font-mono), monospace", textTransform: "uppercase", color: pv["--text-tertiary"] }}>
                          TUE 29 DEC
                        </div>
                        <div
                          style={{
                            fontFamily: pv["--font-heading"],
                            fontSize: 19,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            lineHeight: 1.04,
                            color: pv["--text-primary"],
                            marginTop: 2,
                          }}
                        >
                          Morning, Chris
                        </div>
                      </div>
                      <div
                        style={{
                          padding: 10,
                          borderRadius: rPx.btn,
                          background: pv["--accent-soft"],
                          border: `1px solid ${pv["--accent-ring"]}`,
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <span
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: rPx.chip,
                            background: pv["--accent"],
                            color: pv["--accent-contrast"],
                            fontFamily: "var(--font-mono), monospace",
                            fontSize: 16,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          6
                        </span>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: pv["--text-primary"] }}>
                            Session credits available
                          </div>
                          <div style={{ fontSize: 10.5, color: pv["--text-secondary"] }}>
                            2 open packages · 1 unused
                          </div>
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        padding: 13,
                        borderRadius: rPx.card,
                        background: "linear-gradient(160deg, #272d24 0%, #111310 100%)",
                        border: `1px solid ${pv["--hairline-strong"]}`,
                        color: "#FFFFFF",
                        display: "grid",
                        gap: 20,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 9, fontFamily: "var(--font-mono), monospace", padding: "3px 7px", borderRadius: 5, background: "rgba(0,0,0,0.5)", textTransform: "uppercase" }}>
                          Recovery · 60 min
                        </span>
                        <span style={{ fontSize: 9, fontFamily: "var(--font-mono), monospace", padding: "3px 7px", borderRadius: 5, background: pv["--accent"], color: pv["--accent-contrast"], fontWeight: 700, textTransform: "uppercase" }}>
                          3 Credits Left
                        </span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8 }}>
                        <div>
                          <div style={{ fontFamily: pv["--font-heading"], fontSize: 18, fontWeight: 700, textTransform: "uppercase", lineHeight: 1 }}>
                            HBOT Chamber
                          </div>
                          <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 3 }}>
                            Hyperbaric oxygen recovery
                          </div>
                        </div>
                        <span
                          style={{
                            padding: "6px 10px",
                            borderRadius: rPx.btn,
                            background: pv["--accent"],
                            color: pv["--accent-contrast"],
                            fontSize: 10.5,
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                          }}
                        >
                          Use credit
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div
                    style={{
                      padding: 15,
                      borderRadius: rPx.card,
                      background: `radial-gradient(120% 90% at 88% 10%, ${pv["--accent-soft"]}, transparent 60%), linear-gradient(160deg, #1b1c20 0%, #0b0c0e 100%)`,
                      border: `1px solid ${pv["--hairline-strong"]}`,
                      color: "#FFFFFF",
                      display: "grid",
                      gap: 26,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 9.5, fontFamily: "var(--font-mono), monospace", padding: "3px 7px", borderRadius: 5, background: "rgba(0,0,0,0.55)", textTransform: "uppercase" }}>
                        Today · Week 3
                      </span>
                      <span style={{ fontSize: 10, padding: "3px 8px", borderRadius: 5, border: "1px solid rgba(255,255,255,0.22)", background: "rgba(0,0,0,0.55)" }}>
                        Skip
                      </span>
                    </div>
                    <div style={{ display: "grid", gap: 10 }}>
                      <div
                        style={{
                          fontFamily: pv["--font-heading"],
                          fontSize: 22,
                          fontWeight: 700,
                          textTransform: "uppercase",
                          lineHeight: 0.98,
                        }}
                      >
                        Upper Strength
                      </div>
                      <div style={{ display: "flex", gap: 7 }}>
                        <span
                          style={{
                            flex: 1,
                            textAlign: "center",
                            padding: "9px 10px",
                            borderRadius: rPx.btn,
                            background: pv["--accent"],
                            color: pv["--accent-contrast"],
                            fontSize: 11.5,
                            fontWeight: 700,
                          }}
                        >
                          Start workout
                        </span>
                        <span
                          style={{
                            padding: "9px 11px",
                            borderRadius: rPx.btn,
                            border: "1px solid rgba(255,255,255,0.22)",
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        >
                          Week
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Compact row card */}
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: rPx.card,
                    border: `1px solid ${pv["--hairline"]}`,
                    background: pv["--surface-1"],
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: pv["--text-primary"] }}>
                      {isClinic ? "Infrared Therapy" : "3 of 4 workouts this week"}
                    </div>
                    <div style={{ fontSize: 10.5, color: pv["--text-tertiary"] }}>
                      {isClinic ? "15 min · Full-body red light" : "Tap to manage your week"}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700, color: pv["--accent-ink"] }}>Open</span>
                </div>
              </div>

              {/* Mini bottom tab bar */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  padding: "8px 6px 10px",
                  borderTop: `1px solid ${pv["--hairline"]}`,
                  background: pv["--glass"],
                  textAlign: "center",
                  fontSize: 9.5,
                  fontWeight: 600,
                }}
              >
                {(isClinic ? ["Home", "Credits", "Progress", "Profile"] : ["Home", "Classes", "Workouts", "Profile"]).map(
                  (tab, idx) => (
                    <div
                      key={tab}
                      style={{
                        color: idx === 0 ? pv["--accent-ink"] : pv["--text-tertiary"],
                        display: "grid",
                        justifyItems: "center",
                        gap: 3,
                      }}
                    >
                      <span>{tab}</span>
                      <span
                        style={{
                          width: 4,
                          height: 4,
                          borderRadius: "50%",
                          background: idx === 0 ? pv["--accent"] : "transparent",
                        }}
                      />
                    </div>
                  ),
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Full Theme, Colour, Typography, Corner & Logo Studio */}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 1. Logo Card */}
        <Card style={{ padding: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 56,
                  height: 44,
                  borderRadius: 9,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-2)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 6,
                  overflow: "hidden",
                }}
              >
                {logoSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoSrc} alt={businessName} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                ) : (
                  <ImageIcon size={18} style={{ color: "var(--text-tertiary)" }} />
                )}
              </div>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>App logo</div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Shown in the member app top bar, login page and business switcher.
                </div>
              </div>
            </div>
            {canEdit && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleLogoUpload(f);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={uploadingLogo}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={14} /> {logoSrc ? "Replace logo" : "Upload logo"}
                </Button>
              </>
            )}
          </div>
        </Card>

        {/* 2. Colours & Presets */}
        <Card style={{ padding: 20 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Palette size={17} style={{ color: "var(--accent-ink)" }} />
              <div style={{ fontSize: 15.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Colours &amp; theme presets
              </div>
            </div>
            {canEdit && brandDirection && (
              <button
                type="button"
                onClick={applyBrandDirection}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  height: 30,
                  padding: "0 10px",
                  borderRadius: 8,
                  border: "1px solid var(--accent-ring)",
                  background: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <Sparkles size={13} /> Match Brand Direction ({brandDirection.directionId})
              </button>
            )}
          </div>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: "0 0 14px" }}>
            Pick a contrast-verified preset or enter any custom background and accent hex colours.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))",
              gap: 9,
            }}
          >
            {CLIENT_APP_PRESETS.map((p) => {
              const selected = p.id === presetId;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => selectPreset(p.id)}
                  aria-pressed={selected}
                  style={{
                    textAlign: "left",
                    padding: 10,
                    borderRadius: 10,
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                    cursor: canEdit ? "pointer" : "default",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      background: p.bg,
                      borderRadius: 7,
                      padding: 8,
                      border: p.dark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(17,19,21,0.10)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <div style={{ display: "flex", gap: 4 }}>
                      <span style={{ width: 14, height: 14, borderRadius: 4, background: p.surface1, border: "1px solid rgba(128,128,128,0.22)" }} />
                      <span style={{ width: 14, height: 14, borderRadius: 4, background: p.surface2, border: "1px solid rgba(128,128,128,0.22)" }} />
                    </div>
                    <span
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: "50%",
                        background: p.accent,
                        color: p.accentContrast,
                        display: "inline-grid",
                        placeItems: "center",
                      }}
                    >
                      {selected && <Check size={9} strokeWidth={3} />}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</div>
                </button>
              );
            })}
          </div>

          {canEdit && (
            <div
              style={{
                marginTop: 16,
                paddingTop: 16,
                borderTop: "1px solid var(--hairline)",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 14,
              }}
            >
              {/* Background colour picker */}
              <div style={{ display: "grid", gap: 6 }}>
                <label htmlFor="client-app-bg-picker" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                  Background colour
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    id="client-app-bg-picker"
                    type="color"
                    value={bgValid ? bg : "#0B0C0E"}
                    onChange={(e) => handleCustomBg(e.target.value)}
                    style={swatchInputStyle}
                  />
                  <input
                    type="text"
                    aria-label="Background colour hex"
                    value={bg}
                    onChange={(e) => handleCustomBg(e.target.value)}
                    maxLength={7}
                    style={{
                      ...hexInputStyle,
                      borderColor: bgValid ? "var(--field-border)" : "var(--danger)",
                    }}
                  />
                </div>
              </div>

              {/* Accent colour picker */}
              <div style={{ display: "grid", gap: 6 }}>
                <label htmlFor="client-app-accent-picker" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                  Brand accent colour
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    id="client-app-accent-picker"
                    type="color"
                    value={accentValid ? accent : "#4E5B40"}
                    onChange={(e) => setAccent(e.target.value)}
                    style={swatchInputStyle}
                  />
                  <input
                    type="text"
                    aria-label="Brand accent hex"
                    value={accent}
                    onChange={(e) => setAccent(e.target.value)}
                    maxLength={7}
                    style={{
                      ...hexInputStyle,
                      borderColor: accentValid ? "var(--field-border)" : "var(--danger)",
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* 3. Typography */}
        <Card style={{ padding: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <Type size={17} style={{ color: "var(--accent-ink)" }} />
            <div style={{ fontSize: 15.5, fontWeight: 600, color: "var(--text-primary)" }}>Typography</div>
          </div>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: "0 0 14px" }}>
            Choose the display font for titles and hero headers, plus the body font for everyday reading.
          </p>

          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 8 }}>
            Display / Heading font
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
              gap: 8,
            }}
          >
            {CLIENT_APP_HEADING_FONTS.map((f) => {
              const selected = headingFont === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setHeadingFont(f.id)}
                  aria-pressed={selected}
                  style={{
                    textAlign: "left",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                    cursor: canEdit ? "pointer" : "default",
                    display: "grid",
                    gap: 3,
                  }}
                >
                  <span
                    style={{
                      fontFamily: `var(${f.cssVar}), sans-serif`,
                      fontSize: 16,
                      fontWeight: 700,
                      color: "var(--text-primary)",
                      lineHeight: 1.15,
                    }}
                  >
                    {f.label}
                  </span>
                  <span style={{ fontSize: 10.5, fontFamily: "var(--font-mono), monospace", color: "var(--text-tertiary)" }}>
                    {f.sample}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", margin: "16px 0 8px" }}>
            Body font
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {BODY_FONTS.map((f) => {
              const selected = bodyFont === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setBodyFont(f.id)}
                  aria-pressed={selected}
                  style={{
                    padding: "8px 13px",
                    borderRadius: 8,
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                    color: selected ? "var(--accent-ink)" : "var(--text-primary)",
                    fontFamily: `var(${f.cssVar}), sans-serif`,
                    fontSize: 13,
                    fontWeight: selected ? 600 : 500,
                    cursor: canEdit ? "pointer" : "default",
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </Card>

        {/* 4. Corner Style + Save Bar */}
        <Card style={{ padding: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <Sliders size={16} style={{ color: "var(--accent-ink)" }} />
            <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Corner style</div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {RADIUS_STYLES.map((rs) => {
              const selected = radiusStyle === rs.id;
              return (
                <button
                  key={rs.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setRadiusStyle(rs.id)}
                  aria-pressed={selected}
                  style={{
                    textAlign: "left",
                    padding: "10px 12px",
                    borderRadius: RADIUS_PX[rs.id].card,
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                    cursor: canEdit ? "pointer" : "default",
                    display: "grid",
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{rs.label}</span>
                  <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>{rs.detail}</span>
                </button>
              );
            })}
          </div>

          {canEdit && (
            <div
              style={{
                marginTop: 18,
                paddingTop: 16,
                borderTop: "1px solid var(--hairline)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                disabled={!isDirty || isPending}
                onClick={() => {
                  setPresetId(initialPreset?.id ?? null);
                  setBg(initialTheme.bg);
                  setAccent(initialTheme.accent);
                  setHeadingFont(initialTheme.headingFont || "clash");
                  setBodyFont(initialTheme.bodyFont || DEFAULT_BODY_FONT);
                  setRadiusStyle(initialTheme.radiusStyle ?? "balanced");
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  height: 36,
                  padding: "0 12px",
                  borderRadius: 8,
                  border: "1px solid var(--hairline)",
                  background: "transparent",
                  color: "var(--text-secondary)",
                  fontSize: 12.5,
                  cursor: isDirty ? "pointer" : "default",
                  opacity: isDirty ? 1 : 0.45,
                }}
              >
                <RotateCcw size={13} /> Reset unsaved
              </button>

              <Button
                type="button"
                onClick={handleSave}
                disabled={!canSave}
                loading={isPending}
              >
                {isDirty ? "Save changes" : "Saved"}
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

const swatchInputStyle: React.CSSProperties = {
  width: 36,
  height: 36,
  padding: 2,
  borderRadius: 8,
  border: "1px solid var(--hairline-strong)",
  background: "var(--field-bg)",
  cursor: "pointer",
  flexShrink: 0,
};

const hexInputStyle: React.CSSProperties = {
  width: 102,
  height: 36,
  padding: "0 10px",
  borderRadius: 8,
  border: "1px solid var(--field-border)",
  background: "var(--field-bg)",
  color: "var(--text-primary)",
  fontFamily: "var(--font-mono), monospace",
  fontSize: 12.5,
};

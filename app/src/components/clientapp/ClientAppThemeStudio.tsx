"use client";

import { useState, useTransition } from "react";
import { Check, ExternalLink, Palette, RotateCcw, Smartphone } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  CLIENT_APP_PRESETS,
  findClientAppPreset,
  isHexColor,
  type ThemeConfig,
} from "@/lib/theme";
import { saveClientAppThemeAction } from "@/app/my-app/actions";

export function ClientAppThemeStudio({
  initialTheme,
  canEdit,
  businessName,
}: {
  initialTheme: ThemeConfig;
  canEdit: boolean;
  businessName: string;
}) {
  const matchedPreset =
    findClientAppPreset(initialTheme.presetId) ??
    CLIENT_APP_PRESETS.find((p) => p.bg.toLowerCase() === initialTheme.bg.toLowerCase()) ??
    CLIENT_APP_PRESETS[0];

  const [presetId, setPresetId] = useState<string>(matchedPreset.id);
  const [accent, setAccent] = useState<string>(initialTheme.accent);
  const [savedKey, setSavedKey] = useState<string>(`${matchedPreset.id}:${initialTheme.accent.toLowerCase()}`);
  const [previewRev, setPreviewRev] = useState<number>(1);
  const [isPending, startTransition] = useTransition();

  const activePreset = findClientAppPreset(presetId) ?? CLIENT_APP_PRESETS[0];
  const currentKey = `${presetId}:${accent.trim().toLowerCase()}`;
  const isDirty = currentKey !== savedKey;
  const accentValid = isHexColor(accent);

  function selectPreset(id: string) {
    const preset = findClientAppPreset(id);
    if (!preset) return;
    setPresetId(preset.id);
    setAccent(preset.accent);
  }

  function handleSave() {
    if (!canEdit || !accentValid) return;
    startTransition(async () => {
      const res = await saveClientAppThemeAction({ presetId, accent });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setSavedKey(`${res.theme.presetId ?? presetId}:${res.theme.accent.toLowerCase()}`);
      setPreviewRev((n) => n + 1);
      toast.success("Client app theme updated");
    });
  }

  return (
    <div className="myapp-grid">
      {/* Left: Open app + live mobile preview */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
        <Card style={{ padding: 20, width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <Smartphone size={18} style={{ color: "var(--accent-ink)" }} />
            <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Open the client app</div>
          </div>
          <p style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6, margin: "0 0 14px" }}>
            Your branded member app lives at{" "}
            <code style={{ fontFamily: "var(--font-mono), monospace", color: "var(--accent-ink)" }}>/app</code>.
            Clients sign in with their own account and see only their own bookings, workouts, nutrition and scans.
          </p>
          <a href="/app/login" target="_blank" rel="noreferrer">
            <Button variant="outline">
              <ExternalLink size={15} /> Open client app
            </Button>
          </a>
        </Card>

        <div
          style={{
            width: "min(324px, 86vw)",
            aspectRatio: "320 / 660",
            boxSizing: "border-box",
            borderRadius: 40,
            border: "10px solid #0b0b0d",
            boxShadow: "var(--shadow-2)",
            overflow: "hidden",
            background: activePreset.bg,
          }}
        >
          <iframe
            key={previewRev}
            src={`/app/login?preview=${previewRev}`}
            title={`${businessName || "Client"} app preview`}
            style={{ width: "100%", height: "100%", border: "none" }}
          />
        </div>
      </div>

      {/* Right: Curated client-app theme studio + capabilities */}
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Card style={{ padding: 22 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Palette size={17} style={{ color: "var(--accent-ink)" }} />
              <div style={{ fontSize: 15.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Client app theme
              </div>
            </div>
            <span
              style={{
                fontFamily: "var(--font-mono), monospace",
                fontSize: 11,
                color: "var(--text-tertiary)",
                letterSpacing: "0.04em",
              }}
            >
              WCAG AA VERIFIED
            </span>
          </div>
          <p style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.55, margin: "0 0 16px" }}>
            Choose a curated palette for your members&apos; mobile app, offer pages and client emails. Your ADONIS
            staff workspace stays unchanged.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
              gap: 10,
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
                    padding: 12,
                    borderRadius: 12,
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                    cursor: canEdit ? "pointer" : "default",
                    display: "grid",
                    gap: 10,
                    transition: "border-color 0.15s ease, background 0.15s ease",
                  }}
                >
                  {/* Miniature phone card swatch */}
                  <div
                    style={{
                      background: p.bg,
                      borderRadius: 8,
                      padding: 10,
                      border: p.dark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(17,19,21,0.10)",
                      display: "grid",
                      gap: 7,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span
                        style={{
                          width: 44,
                          height: 6,
                          borderRadius: 999,
                          background: p.textPrimary,
                          opacity: 0.9,
                        }}
                      />
                      <span
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: "50%",
                          background: p.accent,
                          display: "inline-grid",
                          placeItems: "center",
                          color: p.accentContrast,
                        }}
                      >
                        {selected && <Check size={9} strokeWidth={3} />}
                      </span>
                    </div>
                    <div
                      style={{
                        background: p.surface1,
                        borderRadius: 6,
                        padding: 7,
                        border: p.dark ? "1px solid rgba(255,255,255,0.07)" : "1px solid rgba(17,19,21,0.08)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "grid", gap: 4 }}>
                        <span style={{ width: 52, height: 5, borderRadius: 999, background: p.textSecondary }} />
                        <span style={{ width: 34, height: 4, borderRadius: 999, background: p.textTertiary }} />
                      </div>
                      <span
                        style={{
                          height: 14,
                          padding: "0 7px",
                          borderRadius: 999,
                          background: p.accent,
                          color: p.accentContrast,
                          fontSize: 8.5,
                          fontWeight: 700,
                          display: "inline-flex",
                          alignItems: "center",
                        }}
                      >
                        Book
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: 2 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</span>
                    <span style={{ fontSize: 11.5, color: "var(--text-tertiary)", lineHeight: 1.4 }}>
                      {p.tagline}
                    </span>
                  </div>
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
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 12,
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <label
                  htmlFor="client-app-accent-picker"
                  style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}
                >
                  Brand accent
                </label>
                <input
                  id="client-app-accent-picker"
                  type="color"
                  value={accentValid ? accent : activePreset.accent}
                  onChange={(e) => setAccent(e.target.value)}
                  style={{
                    width: 34,
                    height: 34,
                    padding: 2,
                    borderRadius: 8,
                    border: "1px solid var(--hairline-strong)",
                    background: "var(--field-bg)",
                    cursor: "pointer",
                  }}
                />
                <input
                  type="text"
                  aria-label="Brand accent hex"
                  value={accent}
                  onChange={(e) => setAccent(e.target.value)}
                  maxLength={7}
                  style={{
                    width: 92,
                    height: 34,
                    padding: "0 10px",
                    borderRadius: 8,
                    border: accentValid ? "1px solid var(--field-border)" : "1px solid var(--danger)",
                    background: "var(--field-bg)",
                    color: "var(--text-primary)",
                    fontFamily: "var(--font-mono), monospace",
                    fontSize: 12.5,
                  }}
                />
                {accent.toLowerCase() !== activePreset.accent.toLowerCase() && (
                  <button
                    type="button"
                    onClick={() => setAccent(activePreset.accent)}
                    title="Reset to preset accent"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      height: 34,
                      padding: "0 10px",
                      borderRadius: 8,
                      border: "1px solid var(--hairline)",
                      background: "transparent",
                      color: "var(--text-secondary)",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    <RotateCcw size={13} /> Reset
                  </button>
                )}
              </div>

              <Button
                type="button"
                onClick={handleSave}
                disabled={!isDirty || !accentValid || isPending}
                loading={isPending}
              >
                Save client theme
              </Button>
            </div>
          )}
        </Card>

        <Card style={{ padding: 20 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)", marginBottom: 10 }}>
            What members see inside your app
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.85 }}>
            <li><strong>Today&apos;s session &amp; readiness</strong> — live workout hero, wearable readiness ring, streak and check-in cues.</li>
            <li><strong>Bookings &amp; timetable</strong> — 1-tap class booking, waitlist and attendance history.</li>
            <li><strong>Progress &amp; milestones</strong> — strength trends, InBody body scans, wearable metrics and shareable milestone cards.</li>
            <li><strong>Nutrition &amp; habits</strong> — meal logging, protein targets, daily habits and cycle tracking.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Download,
  Trash2,
  Type,
  Music,
  Film,
  Sliders,
  Volume2,
  Layers,
  Wand2,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import type { VideoAsset } from "@/lib/db/schema";
import type { Transcript } from "@/lib/ai/transcribe";
import type { TimelineDoc } from "@/lib/video/timeline";
import { deleteSegment, removeBroll, reorderSegment, updateBroll } from "@/lib/video/timeline";
import { applySegmentTextEdit } from "@/lib/video/transcriptEdit";
import {
  CAPTION_STYLES,
  COLOR_GRADES,
  normalizeHexColor,
  type VideoEditConfig,
} from "@/lib/video/styleModel";
import type { V2vDialogTarget } from "./AiVideoTransformDialog";
import type { BusinessProfileSummary, Selection } from "./types";

interface ProjectFields {
  captionFont: string;
  musicFilename: string | null;
  musicVolume: number;
  showIntroOutro: boolean;
  introDurationSec: number;
}

interface Props {
  projectId: number;
  selection: Selection;
  timeline: TimelineDoc;
  transcript: Transcript;
  mainAsset?: VideoAsset | null;
  brollAssets: VideoAsset[];
  fields: ProjectFields;
  editConfig: VideoEditConfig;
  brandAccentHex: string;
  businessProfile?: BusinessProfileSummary;
  musicTracks: Array<{ filename: string; label: string }>;
  captionFonts: Array<{ name: string; label: string }>;
  busy: boolean;
  onChange: (next: TimelineDoc) => void;
  onEditConfigChange: (next: VideoEditConfig) => void;
  onTranscriptChange: (next: Transcript) => void;
  onSelect: (sel: Selection) => void;
  onPatchFields: (patch: Record<string, unknown>) => void;
  onRecaption: () => void;
  onResuggestBroll: (autoStoryCut?: boolean) => void;
  onExport: () => void;
  onOpenV2v?: (target: V2vDialogTarget) => void;
}

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-secondary)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  fontWeight: 500,
  marginBottom: 4,
};

const fieldStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--bg)",
  border: "1px solid var(--hairline)",
  borderRadius: 6,
  padding: "7px 10px",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "inherit",
};

const sectionCardStyle: React.CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  borderRadius: 8,
  background: "var(--surface-1)",
  border: "1px solid var(--hairline)",
};

export function Inspector(props: Props) {
  const { selection } = props;
  return (
    <div
      style={{
        background: "var(--bg)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius)",
        padding: 16,
        minHeight: 320,
        boxShadow: "var(--shadow-1)",
      }}
    >
      {selection?.kind === "segment" ? (
        <SegmentPanel {...props} index={selection.index} />
      ) : selection?.kind === "broll" ? (
        <BrollPanel {...props} index={selection.index} />
      ) : selection?.kind === "caption" ? (
        <CaptionPanel {...props} segmentId={selection.segmentId} />
      ) : (
        <DefaultPanel {...props} />
      )}
    </div>
  );
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginBottom: 4 }}>
      {children}
    </div>
  );
}

function PanelHint({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 12 }}>
      {children}
    </div>
  );
}

function SegmentPanel({
  timeline,
  index,
  mainAsset,
  onChange,
  onSelect,
  onOpenV2v,
}: Props & { index: number }) {
  const seg = timeline.mainSegments[index];
  if (!seg) return null;
  const len = seg.sourceEnd - seg.sourceStart;
  const canDelete = timeline.mainSegments.length > 1;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div>
        <PanelTitle>Main clip · segment {index + 1}</PanelTitle>
        <PanelHint>
          Drag its edges on the timeline to trim, drag the block to reorder, or
          use Split (under the playhead).
        </PanelHint>
      </div>
      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
        Source range: {seg.sourceStart.toFixed(1)}s to {seg.sourceEnd.toFixed(1)}s
        <br />
        Length: {len.toFixed(1)}s
      </div>
      {mainAsset && onOpenV2v && (
        <Button
          variant="outline"
          onClick={() =>
            onOpenV2v({
              assetId: mainAsset.id,
              startSec: seg.sourceStart,
              endSec: Math.min(seg.sourceEnd, seg.sourceStart + 10),
            })
          }
        >
          <Wand2 size={13} /> AI Transform Clip
        </Button>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Button
          variant="outline"
          onClick={() => onChange(reorderSegment(timeline, index, index - 1))}
          disabled={index === 0}
        >
          Move earlier
        </Button>
        <Button
          variant="outline"
          onClick={() => onChange(reorderSegment(timeline, index, index + 1))}
          disabled={index === timeline.mainSegments.length - 1}
        >
          Move later
        </Button>
      </div>
      {canDelete && (
        <button
          type="button"
          onClick={() => {
            onChange(deleteSegment(timeline, index));
            onSelect(null);
          }}
          style={{ ...fieldStyle, color: "#dc2626", cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
        >
          <Trash2 size={13} /> Delete this clip
        </button>
      )}
    </div>
  );
}

function BrollPanel({
  projectId,
  timeline,
  index,
  brollAssets,
  onChange,
  onSelect,
  onOpenV2v,
}: Props & { index: number }) {
  const insert = timeline.brollInserts[index];
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const asset = insert ? brollAssets.find((a) => a.id === insert.brollAssetId) : null;
  const brollStart = insert?.brollStartSec ?? 0;
  const len = insert ? insert.endSec - insert.startSec : 0;
  const srcDur = asset?.durationSeconds ?? 0;
  const maxStart = Math.max(0, srcDur - len);

  useEffect(() => {
    const v = videoRef.current;
    if (v && Math.abs(v.currentTime - brollStart) > 0.05) {
      try {
        v.currentTime = brollStart;
      } catch {}
    }
  }, [brollStart, asset?.id]);

  if (!insert) return null;
  const sourceUrl = asset
    ? `/api/content-studio/projects/${projectId}/assets/${asset.id}/file`
    : null;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div>
        <PanelTitle>
          B-roll · {insert.startSec.toFixed(1)}s to {insert.endSec.toFixed(1)}s
        </PanelTitle>
        <PanelHint>Drag the block on the timeline to move or trim it.</PanelHint>
      </div>
      <div>
        <div style={labelStyle}>Clip</div>
        <select
          value={insert.brollAssetId}
          onChange={(e) => onChange(updateBroll(timeline, index, { brollAssetId: Number(e.target.value), brollStartSec: 0 }))}
          style={fieldStyle}
        >
          {brollAssets.map((b) => (
            <option key={b.id} value={b.id}>
              {b.originalName}
            </option>
          ))}
        </select>
      </div>
      {sourceUrl && (
        <div style={{ display: "grid", gap: 6 }}>
          <div style={labelStyle}>Trim source — start at {brollStart.toFixed(1)}s</div>
          <video
            ref={videoRef}
            src={sourceUrl}
            muted
            playsInline
            preload="metadata"
            style={{ width: "100%", borderRadius: 6, background: "#000", aspectRatio: "9 / 16", objectFit: "contain", maxHeight: 200 }}
          />
          <input
            type="range"
            min={0}
            max={Math.max(0.1, maxStart)}
            step={0.1}
            value={Math.min(brollStart, maxStart)}
            onChange={(e) => {
              const v = Number(e.target.value);
              onChange(updateBroll(timeline, index, { brollStartSec: v }));
              if (videoRef.current) {
                try {
                  videoRef.current.currentTime = v;
                } catch {}
              }
            }}
          />
        </div>
      )}
      {asset && onOpenV2v && (
        <Button
          variant="outline"
          onClick={() =>
            onOpenV2v({
              assetId: asset.id,
              startSec: brollStart,
              endSec: Math.min(
                srcDur > 0 ? srcDur : brollStart + Math.max(2, len),
                brollStart + Math.min(10, Math.max(2, len)),
              ),
            })
          }
        >
          <Wand2 size={13} /> AI Transform Clip
        </Button>
      )}
      <button
        type="button"
        onClick={() => {
          onChange(removeBroll(timeline, index));
          onSelect(null);
        }}
        style={{ ...fieldStyle, color: "#dc2626", cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
      >
        <Trash2 size={13} /> Remove cutaway
      </button>
    </div>
  );
}

function CaptionPanel({
  transcript,
  segmentId,
  onTranscriptChange,
}: Props & { segmentId: number }) {
  const seg = transcript.segments.find((s) => s.id === segmentId);
  const [text, setText] = useState(seg?.text.trim() ?? "");
  useEffect(() => setText(seg?.text.trim() ?? ""), [segmentId, seg?.text]);
  if (!seg) return null;
  const changed = text.trim() !== seg.text.trim();
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div>
        <PanelTitle>Caption · {seg.start.toFixed(1)}s</PanelTitle>
        <PanelHint>Fix a typo — word timings stay aligned when the word count is unchanged.</PanelHint>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{ ...fieldStyle, minHeight: 90, resize: "vertical" }}
      />
      <Button
        onClick={() => onTranscriptChange(applySegmentTextEdit(transcript, segmentId, text))}
        disabled={!changed}
      >
        Save caption
      </Button>
    </div>
  );
}

function DefaultPanel({
  fields,
  editConfig,
  brandAccentHex,
  businessProfile,
  musicTracks,
  captionFonts,
  busy,
  onEditConfigChange,
  onPatchFields,
  onRecaption,
  onResuggestBroll,
  onExport,
}: Props) {
  const effectiveAccent =
    normalizeHexColor(editConfig.captionAccentHex) ??
    normalizeHexColor(brandAccentHex) ??
    "#ff6a32";

  const patchEdit = (partial: Partial<VideoEditConfig>) => {
    onEditConfigChange({ ...editConfig, ...partial });
  };

  const defaultContact =
    businessProfile?.phone ||
    (businessProfile?.website
      ? businessProfile.website.replace(/^https?:\/\//, "").replace(/\/$/, "")
      : "");

  const toggleLowerThird = (enabled: boolean) => {
    if (!enabled) {
      patchEdit({ lowerThird: null });
      return;
    }
    patchEdit({
      lowerThird: {
        title: businessProfile?.businessName || "Speaker Name",
        subtitle: businessProfile?.location || "",
        startSec: 1.5,
        durationSec: 4,
      },
    });
  };

  const toggleEndCard = (enabled: boolean) => {
    if (!enabled) {
      patchEdit({
        endCard: editConfig.endCard
          ? { ...editConfig.endCard, enabled: false }
          : null,
      });
      return;
    }
    patchEdit({
      endCard: {
        enabled: true,
        headline:
          editConfig.endCard?.headline ||
          businessProfile?.businessName ||
          "Ready to get started?",
        cta: editConfig.endCard?.cta || "Book Your Session",
        contact: editConfig.endCard?.contact || defaultContact,
        durationSec: editConfig.endCard?.durationSec ?? 3,
      },
    });
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div>
        <PanelTitle>Post-production controls</PanelTitle>
        <PanelHint>
          Changes update the live preview immediately. Click a clip, b-roll or caption on the timeline to edit it individually.
        </PanelHint>
      </div>

      {/* AI Director */}
      <div style={sectionCardStyle}>
        <div style={{ ...labelStyle, marginBottom: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Sparkles size={12} /> AI Director
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button variant="outline" size="sm" onClick={onRecaption} disabled={busy}>
            <Sparkles size={13} /> Re-caption
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onResuggestBroll(Boolean(editConfig.autoStoryCut))}
            disabled={busy}
          >
            <Sparkles size={13} /> Re-suggest edit &amp; b-roll
          </Button>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={Boolean(editConfig.autoStoryCut)}
            onChange={(e) => patchEdit({ autoStoryCut: e.target.checked })}
          />
          AI Story Cut (hook-first + remove retakes on re-plan)
        </label>
      </div>

      {/* Look & Framing */}
      <div style={sectionCardStyle}>
        <div style={{ ...labelStyle, marginBottom: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Sliders size={12} /> Look &amp; Framing
        </div>

        <div>
          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 6 }}>
            Colour grade
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 6 }}>
            {COLOR_GRADES.map((g) => {
              const active = editConfig.colorGrade === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  title={g.description}
                  onClick={() => patchEdit({ colorGrade: g.id })}
                  style={{
                    padding: "6px 8px",
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    textAlign: "left",
                    cursor: "pointer",
                    background: active ? "var(--accent-soft, rgba(91,149,255,0.14))" : "var(--bg)",
                    border: `1px solid ${active ? "var(--accent, #5B95FF)" : "var(--hairline)"}`,
                    color: active ? "var(--text-primary)" : "var(--text-secondary)",
                    fontFamily: "inherit",
                  }}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={editConfig.punchInZoom}
              onChange={(e) => patchEdit({ punchInZoom: e.target.checked })}
            />
            Punch-in jump-cut zoom (1.08x on alternating cuts)
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={Boolean(editConfig.progressBar)}
              onChange={(e) => patchEdit({ progressBar: e.target.checked })}
            />
            Animated top progress bar (brand accent)
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={editConfig.brollTransition === "dissolve"}
              onChange={(e) =>
                patchEdit({ brollTransition: e.target.checked ? "dissolve" : "cut" })
              }
            />
            B-roll smooth dissolve transition
          </label>
        </div>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
            <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
              Horizontal framing ({editConfig.cropOffsetX === 0 ? "Center" : editConfig.cropOffsetX < 0 ? `Left ${Math.abs(Math.round(editConfig.cropOffsetX * 100))}%` : `Right ${Math.round(editConfig.cropOffsetX * 100)}%`})
            </span>
            {editConfig.cropOffsetX !== 0 && (
              <button
                type="button"
                onClick={() => patchEdit({ cropOffsetX: 0 })}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  fontSize: 11,
                  color: "var(--accent-ink, var(--accent))",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Center
              </button>
            )}
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={editConfig.cropOffsetX}
            onChange={(e) => patchEdit({ cropOffsetX: Number(e.target.value) })}
            style={{ width: "100%" }}
          />
        </div>
      </div>

      {/* Captions */}
      <div style={sectionCardStyle}>
        <div style={{ ...labelStyle, marginBottom: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Type size={12} /> Captions
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {CAPTION_STYLES.map((s) => {
            const active = editConfig.captionStyle === s.id;
            return (
              <button
                key={s.id}
                type="button"
                title={s.description}
                onClick={() => patchEdit({ captionStyle: s.id })}
                style={{
                  padding: "5px 9px",
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: active ? 600 : 500,
                  cursor: "pointer",
                  background: active ? "var(--accent-soft, rgba(91,149,255,0.14))" : "var(--bg)",
                  border: `1px solid ${active ? "var(--accent, #5B95FF)" : "var(--hairline)"}`,
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  fontFamily: "inherit",
                }}
              >
                {s.label}
              </button>
            );
          })}
        </div>

        {editConfig.captionStyle !== "none" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "end" }}>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 4 }}>Font</div>
              <select
                value={fields.captionFont}
                onChange={(e) => onPatchFields({ captionFont: e.target.value })}
                style={fieldStyle}
              >
                {captionFonts.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 4 }}>Accent</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="color"
                  aria-label="Caption and graphic accent colour"
                  value={effectiveAccent}
                  onChange={(e) => patchEdit({ captionAccentHex: e.target.value })}
                  style={{
                    width: 34,
                    height: 33,
                    padding: 2,
                    borderRadius: 6,
                    border: "1px solid var(--hairline)",
                    background: "var(--bg)",
                    cursor: "pointer",
                  }}
                />
                {editConfig.captionAccentHex && (
                  <button
                    type="button"
                    onClick={() => patchEdit({ captionAccentHex: null })}
                    title="Reset to tenant brand accent"
                    style={{
                      background: "var(--bg)",
                      border: "1px solid var(--hairline)",
                      borderRadius: 6,
                      padding: "6px 8px",
                      fontSize: 11,
                      color: "var(--text-secondary)",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    Brand
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Studio Audio */}
      <div style={sectionCardStyle}>
        <div style={{ ...labelStyle, marginBottom: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Volume2 size={12} /> Studio Audio
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
          <input
            type="checkbox"
            checked={editConfig.voiceEnhance}
            onChange={(e) => patchEdit({ voiceEnhance: e.target.checked })}
          />
          Voice polish (denoise + broadcast loudness)
        </label>

        <div>
          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 4, display: "flex", alignItems: "center", gap: 5 }}>
            <Music size={11} /> Background music
          </div>
          <select
            value={fields.musicFilename ?? ""}
            onChange={(e) => onPatchFields({ musicFilename: e.target.value || null })}
            style={fieldStyle}
          >
            <option value="">No music</option>
            {musicTracks.map((t) => (
              <option key={t.filename} value={t.filename}>
                {t.label}
              </option>
            ))}
          </select>
          {fields.musicFilename && (
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Vol</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={fields.musicVolume}
                  onPointerUp={(e) =>
                    onPatchFields({ musicVolume: Number((e.target as HTMLInputElement).value) })
                  }
                  style={{ flex: 1 }}
                />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
                <input
                  type="checkbox"
                  checked={editConfig.musicAutoDuck}
                  onChange={(e) => patchEdit({ musicAutoDuck: e.target.checked })}
                />
                Auto-duck music under speech
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Motion Graphics */}
      <div style={sectionCardStyle}>
        <div style={{ ...labelStyle, marginBottom: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Layers size={12} /> Motion Graphics
        </div>

        {/* Hook Title Banner */}
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
            Hook title banner (opening overlay)
          </div>
          <input
            type="text"
            value={editConfig.hookTitle ?? ""}
            placeholder="e.g. 3 Recovery Habits That Actually Work"
            maxLength={120}
            onChange={(e) =>
              patchEdit({ hookTitle: e.target.value.trim() ? e.target.value : null })
            }
            style={fieldStyle}
          />
          {editConfig.hookTitle && (
            <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)" }}>
              Banner duration · {editConfig.hookDurationSec.toFixed(1)}s
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={editConfig.hookDurationSec}
                onChange={(e) =>
                  patchEdit({ hookDurationSec: Number(e.target.value) })
                }
                style={{ width: "100%", marginTop: 4 }}
              />
            </label>
          )}
        </div>

        {/* Lower-third callout */}
        <div style={{ display: "grid", gap: 6, paddingTop: 6, borderTop: "1px dashed var(--hairline)" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={Boolean(editConfig.lowerThird)}
              onChange={(e) => toggleLowerThird(e.target.checked)}
            />
            Lower-third callout
          </label>
          {editConfig.lowerThird && (
            <div style={{ display: "grid", gap: 6 }}>
              <input
                type="text"
                value={editConfig.lowerThird.title}
                placeholder="Speaker or service title"
                maxLength={80}
                onChange={(e) =>
                  patchEdit({
                    lowerThird: { ...editConfig.lowerThird!, title: e.target.value },
                  })
                }
                style={fieldStyle}
              />
              <input
                type="text"
                value={editConfig.lowerThird.subtitle ?? ""}
                placeholder="Role, credential or location (optional)"
                maxLength={100}
                onChange={(e) =>
                  patchEdit({
                    lowerThird: {
                      ...editConfig.lowerThird!,
                      subtitle: e.target.value || undefined,
                    },
                  })
                }
                style={fieldStyle}
              />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Start (s)
                  <input
                    type="number"
                    min={0}
                    max={600}
                    step={0.5}
                    value={editConfig.lowerThird.startSec}
                    onChange={(e) =>
                      patchEdit({
                        lowerThird: {
                          ...editConfig.lowerThird!,
                          startSec: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                    style={{ ...fieldStyle, marginTop: 3 }}
                  />
                </label>
                <label style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Duration (s)
                  <input
                    type="number"
                    min={1}
                    max={15}
                    step={0.5}
                    value={editConfig.lowerThird.durationSec}
                    onChange={(e) =>
                      patchEdit({
                        lowerThird: {
                          ...editConfig.lowerThird!,
                          durationSec: Math.max(1, Math.min(15, Number(e.target.value) || 4)),
                        },
                      })
                    }
                    style={{ ...fieldStyle, marginTop: 3 }}
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Branded CTA End Card */}
        <div style={{ display: "grid", gap: 6, paddingTop: 6, borderTop: "1px dashed var(--hairline)" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={Boolean(editConfig.endCard?.enabled)}
              onChange={(e) => toggleEndCard(e.target.checked)}
            />
            Branded CTA end card
          </label>
          {editConfig.endCard?.enabled && (
            <div style={{ display: "grid", gap: 6 }}>
              <input
                type="text"
                value={editConfig.endCard.headline}
                placeholder="End card headline"
                maxLength={100}
                onChange={(e) =>
                  patchEdit({
                    endCard: { ...editConfig.endCard!, headline: e.target.value },
                  })
                }
                style={fieldStyle}
              />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <input
                  type="text"
                  value={editConfig.endCard.cta}
                  placeholder="CTA button (e.g. Book Now)"
                  maxLength={50}
                  onChange={(e) =>
                    patchEdit({
                      endCard: { ...editConfig.endCard!, cta: e.target.value },
                    })
                  }
                  style={fieldStyle}
                />
                <input
                  type="text"
                  value={editConfig.endCard.contact}
                  placeholder="Website or phone"
                  maxLength={100}
                  onChange={(e) =>
                    patchEdit({
                      endCard: { ...editConfig.endCard!, contact: e.target.value },
                    })
                  }
                  style={fieldStyle}
                />
              </div>
              <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)" }}>
                End card length · {editConfig.endCard.durationSec.toFixed(1)}s
                <input
                  type="range"
                  min={1.5}
                  max={6}
                  step={0.5}
                  value={editConfig.endCard.durationSec}
                  onChange={(e) =>
                    patchEdit({
                      endCard: {
                        ...editConfig.endCard!,
                        durationSec: Number(e.target.value),
                      },
                    })
                  }
                  style={{ width: "100%", marginTop: 4 }}
                />
              </label>
            </div>
          )}
        </div>

        {/* Logo Intro */}
        <div style={{ display: "grid", gap: 6, paddingTop: 6, borderTop: "1px dashed var(--hairline)" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer", color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={fields.showIntroOutro}
              onChange={(e) => onPatchFields({ showIntroOutro: e.target.checked })}
            />
            <Film size={12} /> Logo intro fade
          </label>
          {fields.showIntroOutro && (
            <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)" }}>
              Intro length · {fields.introDurationSec.toFixed(1)}s
              <input
                type="range"
                min={0.5}
                max={10}
                step={0.1}
                defaultValue={fields.introDurationSec}
                onPointerUp={(e) =>
                  onPatchFields({ introDurationSec: Number((e.target as HTMLInputElement).value) })
                }
                style={{ width: "100%", marginTop: 4 }}
              />
            </label>
          )}
        </div>
      </div>

      <Button onClick={onExport} disabled={busy}>
        <Download size={14} /> Export MP4
      </Button>
    </div>
  );
}

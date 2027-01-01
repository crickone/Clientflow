"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Image as ImageIcon,
  Monitor,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";

import {
  designCampaignEmailAction,
  generateEmailHeroImageAction,
  previewCampaignDesignAction,
  saveCampaignDesignAction,
  type EmailLibraryPhotoOption,
} from "@/app/campaigns/actions";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input, Label, Textarea } from "@/components/ui/Input";
import type { CampaignRecord } from "@/lib/marketing/campaigns";
import {
  EMAIL_LAYOUT_META,
  findEmailPlaceholderIssues,
  type EmailDesign,
  type EmailFeatureItem,
  type EmailLayoutId,
} from "@/lib/marketing/emailDesignModel";

export interface EmailStudioPanelProps {
  campaignId: number | null;
  campaignStatus: CampaignRecord["status"] | null;
  subject: string;
  preheader: string;
  plainBody: string;
  fromName: string;
  fromEmail: string;
  design: EmailDesign | null;
  onChangeDesign: (next: EmailDesign | null) => void;
  onSyncPlainBody?: (nextBody: string) => void;
  initialPreviewHtml: string;
  libraryPhotos: EmailLibraryPhotoOption[];
  imageGenEnabled: boolean;
  defaultCtaUrl: string | null;
  canEditDesign: boolean;
}

function LayoutSchematic({ layout }: { layout: EmailLayoutId }) {
  switch (layout) {
    case "editorial_hero":
      return (
        <svg viewBox="0 0 64 44" className="ems-layout-svg" aria-hidden>
          <rect x="6" y="4" width="52" height="16" rx="2" fill="currentColor" opacity="0.28" />
          <rect x="12" y="24" width="40" height="3.5" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="16" y="30" width="32" height="2" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="22" y="35" width="20" height="5" rx="1.5" fill="currentColor" opacity="0.7" />
        </svg>
      );
    case "offer_spotlight":
      return (
        <svg viewBox="0 0 64 44" className="ems-layout-svg" aria-hidden>
          <rect x="6" y="4" width="52" height="11" rx="2" fill="currentColor" opacity="0.78" />
          <rect x="6" y="17" width="52" height="11" rx="2" fill="currentColor" opacity="0.24" />
          <rect x="10" y="30" width="44" height="10" rx="2" fill="currentColor" opacity="0.14" stroke="currentColor" strokeOpacity="0.45" />
        </svg>
      );
    case "gift_guide":
      return (
        <svg viewBox="0 0 64 44" className="ems-layout-svg" aria-hidden>
          <rect x="14" y="4" width="36" height="3.5" rx="1" fill="currentColor" opacity="0.82" />
          <rect x="6" y="11" width="16" height="16" rx="2" fill="currentColor" opacity="0.26" />
          <rect x="24" y="11" width="16" height="16" rx="2" fill="currentColor" opacity="0.26" />
          <rect x="42" y="11" width="16" height="16" rx="2" fill="currentColor" opacity="0.26" />
          <rect x="6" y="30" width="16" height="2.5" rx="1" fill="currentColor" opacity="0.6" />
          <rect x="24" y="30" width="16" height="2.5" rx="1" fill="currentColor" opacity="0.6" />
          <rect x="42" y="30" width="16" height="2.5" rx="1" fill="currentColor" opacity="0.6" />
          <rect x="22" y="36" width="20" height="4.5" rx="1.5" fill="currentColor" opacity="0.7" />
        </svg>
      );
    case "split_feature":
      return (
        <svg viewBox="0 0 64 44" className="ems-layout-svg" aria-hidden>
          <rect x="6" y="6" width="24" height="24" rx="2" fill="currentColor" opacity="0.28" />
          <rect x="34" y="8" width="22" height="3.5" rx="1" fill="currentColor" opacity="0.82" />
          <rect x="34" y="15" width="20" height="2" rx="1" fill="currentColor" opacity="0.45" />
          <rect x="34" y="19.5" width="18" height="2" rx="1" fill="currentColor" opacity="0.45" />
          <rect x="34" y="25" width="16" height="5" rx="1.5" fill="currentColor" opacity="0.7" />
          <rect x="6" y="34" width="52" height="2.5" rx="1" fill="currentColor" opacity="0.3" />
        </svg>
      );
    case "personal_letter":
      return (
        <svg viewBox="0 0 64 44" className="ems-layout-svg" aria-hidden>
          <rect x="10" y="7" width="26" height="3.5" rx="1" fill="currentColor" opacity="0.82" />
          <rect x="10" y="14" width="44" height="2" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="10" y="19" width="42" height="2" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="10" y="24" width="40" height="2" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="10" y="29" width="28" height="2" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="10" y="35" width="18" height="4.5" rx="1.5" fill="currentColor" opacity="0.7" />
        </svg>
      );
  }
}

function starterDesign(
  layout: EmailLayoutId,
  subject: string,
  plainBody: string,
  firstPhotoId: number | null,
  defaultCtaUrl: string | null,
): EmailDesign {
  return {
    version: 1,
    layout,
    eyebrow: null,
    headline: subject.trim() || "A note from our studio",
    subheadline: null,
    heroAssetId: layout === "personal_letter" ? null : firstPhotoId,
    heroAlt: subject.trim() || "Studio photography",
    applyPhotoGrade: true,
    body: plainBody.trim() || "",
    highlight: null,
    features: [],
    ctaLabel: defaultCtaUrl ? "Learn more" : null,
    ctaUrl: defaultCtaUrl,
    footnote: null,
  };
}

export function EmailStudioPanel({
  campaignId,
  campaignStatus,
  subject,
  preheader,
  plainBody,
  fromName,
  fromEmail,
  design,
  onChangeDesign,
  onSyncPlainBody,
  initialPreviewHtml,
  libraryPhotos,
  imageGenEnabled,
  defaultCtaUrl,
  canEditDesign,
}: EmailStudioPanelProps) {
  const router = useRouter();
  const [photos, setPhotos] = useState<EmailLibraryPhotoOption[]>(libraryPhotos);
  const [previewHtml, setPreviewHtml] = useState(initialPreviewHtml);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [dirtyDesign, setDirtyDesign] = useState(false);

  // Bespoke AI hero photo generator drawer & library search
  const [showPhotoGen, setShowPhotoGen] = useState(false);
  const [photoScene, setPhotoScene] = useState("");
  const [photoQuery, setPhotoQuery] = useState("");
  const [featurePickerIndex, setFeaturePickerIndex] = useState<number | null>(null);
  const [featurePhotoQuery, setFeaturePhotoQuery] = useState("");

  const [aiDesigning, startAiDesign] = useTransition();
  const [savingDesign, startSaveDesign] = useTransition();
  const [generatingPhoto, startGeneratePhoto] = useTransition();

  const mountedRef = useRef(false);
  const reqSeqRef = useRef(0);

  // Keep libraryPhotos synchronized if server props refresh.
  useEffect(() => {
    setPhotos((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      const merged = [...prev];
      for (const p of libraryPhotos) {
        if (!seen.has(p.id)) merged.push(p);
      }
      return merged;
    });
  }, [libraryPhotos]);

  // Debounced live server compilation so preview matches exact delivered HTML.
  const previewKey = JSON.stringify({ subject, preheader, plainBody, design });
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const seq = ++reqSeqRef.current;
    const timer = window.setTimeout(async () => {
      setPreviewBusy(true);
      try {
        const res = await previewCampaignDesignAction({
          subject,
          preheader: preheader || null,
          plainBody,
          design,
        });
        if (seq === reqSeqRef.current && res.ok) {
          setPreviewHtml(res.html);
        }
      } finally {
        if (seq === reqSeqRef.current) setPreviewBusy(false);
      }
    }, 320);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  function updateDesign(patch: Partial<EmailDesign>) {
    if (!design) return;
    const next: EmailDesign = { ...design, ...patch };
    onChangeDesign(next);
    setDirtyDesign(true);
    if (patch.body !== undefined && onSyncPlainBody && campaignStatus !== "scheduled") {
      onSyncPlainBody(patch.body);
    }
  }

  function handleSelectStarter(layout: EmailLayoutId) {
    if (!canEditDesign) return;
    const firstPhoto = photos[0]?.id ?? null;
    const created = starterDesign(layout, subject, plainBody, firstPhoto, defaultCtaUrl);
    onChangeDesign(created);
    setDirtyDesign(true);
  }

  function handleDesignWithAdonis() {
    if (!canEditDesign) return;
    startAiDesign(async () => {
      const res = await designCampaignEmailAction({
        subject,
        preheader: preheader || null,
        bodyText: design?.body?.trim() || plainBody,
        preferredLayout: design?.layout ?? null,
        defaultCtaUrl,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onChangeDesign(res.design);
      setPreviewHtml(res.previewHtml);
      setDirtyDesign(true);
      if (onSyncPlainBody && campaignStatus !== "scheduled" && res.design.body) {
        onSyncPlainBody(res.design.body);
      }
      toast.success("Email designed — review the preview and save when ready.");
    });
  }

  function handleSaveDesign(nextDesign: EmailDesign | null = design) {
    if (!campaignId || !canEditDesign) return;
    startSaveDesign(async () => {
      const res = await saveCampaignDesignAction(campaignId, nextDesign);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onChangeDesign(res.design);
      setPreviewHtml(res.previewHtml);
      setDirtyDesign(false);
      toast.success(res.design ? "Email design saved" : "Reverted to plain text email");
      router.refresh();
    });
  }

  function handleResetToPlain() {
    if (!canEditDesign) return;
    if (campaignId != null) {
      handleSaveDesign(null);
    } else {
      onChangeDesign(null);
      setDirtyDesign(false);
    }
  }

  function handleGenerateHeroPhoto() {
    if (!canEditDesign || !photoScene.trim()) {
      toast.error("Describe the hero photograph you want to generate.");
      return;
    }
    startGeneratePhoto(async () => {
      const res = await generateEmailHeroImageAction({
        scene: photoScene.trim(),
        subject,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setPhotos((prev) => [res.photo, ...prev]);
      if (design) {
        updateDesign({
          heroAssetId: res.photo.id,
          heroImageUrl: null,
          heroAlt: photoScene.trim().slice(0, 120),
        });
      }
      setPhotoScene("");
      setShowPhotoGen(false);
      toast.success("Hero photograph generated and saved to your Photo Library.");
    });
  }

  function addHighlightBox() {
    if (!design) return;
    updateDesign({
      highlight: {
        eyebrow: null,
        title: "",
        lines: [""],
      },
    });
  }

  function updateFeature(index: number, patch: Partial<EmailFeatureItem>) {
    if (!design) return;
    const list = [...(design.features ?? [])];
    list[index] = { ...list[index]!, ...patch };
    updateDesign({ features: list });
  }

  function addFeature() {
    if (!design) return;
    const list = [...(design.features ?? [])];
    if (list.length >= 4) return;
    list.push({ title: "", description: "", imageAssetId: null });
    updateDesign({ features: list });
  }

  function removeFeature(index: number) {
    if (!design) return;
    const list = (design.features ?? []).filter((_, i) => i !== index);
    updateDesign({ features: list });
    if (featurePickerIndex === index) setFeaturePickerIndex(null);
  }

  const busy = aiDesigning || savingDesign || generatingPhoto;
  const placeholderIssues = findEmailPlaceholderIssues({ subject, plainBody, design });
  const normalizedPhotoQuery = photoQuery.trim().toLowerCase();
  const visibleHeroPhotos = normalizedPhotoQuery
    ? photos.filter((p) => p.label.toLowerCase().includes(normalizedPhotoQuery))
    : photos;
  const selectedHeroPhoto = design?.heroAssetId
    ? photos.find((p) => p.id === design.heroAssetId) ?? null
    : null;
  const normalizedFeatureQuery = featurePhotoQuery.trim().toLowerCase();
  const visibleFeaturePhotos = normalizedFeatureQuery
    ? photos.filter((p) => p.label.toLowerCase().includes(normalizedFeatureQuery))
    : photos;

  return (
    <div className="ems-shell">
      <div className="ems-topbar">
        <div className="ems-topbar-left">
          <div className="ems-topbar-title-row">
            <span className="ems-topbar-title">Editorial Email Studio</span>
            <Badge tone={design ? "green" : "neutral"}>{design ? "Designed" : "Plain text"}</Badge>
            {dirtyDesign && campaignId != null && <Badge tone="amber">Unsaved design</Badge>}
          </div>
          <p className="ems-topbar-sub">
            {campaignStatus === "scheduled"
              ? "This email is scheduled. You can refine its design and save directly without rescheduling."
              : !canEditDesign
                ? "This campaign has already been sent — previewing the delivered design."
                : "Uses your Brand Design System, logo, and studio photography. Compiles to inbox-safe HTML for Apple Mail, Gmail, and Outlook."}
          </p>
        </div>

        {canEditDesign && (
          <div className="ems-topbar-actions">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={aiDesigning}
              disabled={busy}
              onClick={handleDesignWithAdonis}
            >
              <Sparkles size={14} /> {design ? "Redesign with Adonis" : "Design with Adonis"}
            </Button>

            {design && campaignId != null && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={savingDesign}
                disabled={busy}
                onClick={() => handleSaveDesign(design)}
              >
                <Save size={14} /> Save design
              </Button>
            )}

            {design && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={handleResetToPlain}
                title="Switch back to the classic plain-text email shell"
              >
                <RotateCcw size={13} /> Plain text
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="ems-grid">
        {/* ── Left: Editorial Controls ─────────────────────────────────── */}
        <div className="ems-controls">
          {!design ? (
            <div className="ems-empty-box">
              <div className="ems-empty-title">Choose a starting layout or let Adonis art-direct it</div>
              <p className="ems-empty-copy">
                Click <strong>Design with Adonis</strong> above to automatically pick the strongest layout, match photos from your Photo Library, and structure your copy — or pick a template below to edit by hand.
              </p>
              <div className="ems-starter-grid">
                {EMAIL_LAYOUT_META.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="ems-layout-card"
                    disabled={!canEditDesign || busy}
                    onClick={() => handleSelectStarter(m.id)}
                  >
                    <LayoutSchematic layout={m.id} />
                    <span className="ems-layout-name">{m.label}</span>
                    <span className="ems-layout-desc">{m.description}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* 1. Layout switcher */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">Layout</span>
                </div>
                <div className="ems-layout-strip">
                  {EMAIL_LAYOUT_META.map((m) => {
                    const active = design.layout === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className="ems-layout-chip"
                        data-active={active}
                        disabled={!canEditDesign}
                        onClick={() => updateDesign({ layout: m.id })}
                        title={m.description}
                      >
                        <LayoutSchematic layout={m.id} />
                        <span>{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Hero Photography */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">
                    Hero photography{photos.length > 0 ? ` (${photos.length})` : ""}
                  </span>
                  {imageGenEnabled && canEditDesign && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowPhotoGen((v) => !v)}
                    >
                      <Wand2 size={13} /> {showPhotoGen ? "Close generator" : "Generate photo"}
                    </Button>
                  )}
                </div>

                {showPhotoGen && canEditDesign && (
                  <div className="ems-photogen-box">
                    <Label htmlFor="ems-photo-scene">Describe the widescreen hero scene</Label>
                    <Input
                      id="ems-photo-scene"
                      value={photoScene}
                      onChange={(e) => setPhotoScene(e.target.value)}
                      placeholder="e.g. Sunlit cedar sauna interior with warm linen towels and soft morning steam"
                      disabled={generatingPhoto}
                    />
                    <div className="ems-photogen-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={generatingPhoto}
                        disabled={generatingPhoto || !photoScene.trim()}
                        onClick={handleGenerateHeroPhoto}
                      >
                        <ImageIcon size={13} /> Generate 16:9 photo
                      </Button>
                      <span className="ems-hint">Saved straight to your Photo Library.</span>
                    </div>
                  </div>
                )}

                {photos.length > 8 && (
                  <Input
                    value={photoQuery}
                    onChange={(e) => setPhotoQuery(e.target.value)}
                    placeholder={`Search ${photos.length} photos in your library...`}
                    aria-label="Search hero photos"
                  />
                )}

                <div className="ems-photo-scroll">
                  <div className="ems-photo-grid">
                    <button
                      type="button"
                      className="ems-photo-tile ems-photo-tile--none"
                      data-selected={!design.heroAssetId && !design.heroImageUrl}
                      disabled={!canEditDesign}
                      onClick={() => updateDesign({ heroAssetId: null, heroImageUrl: null })}
                    >
                      <span>No image</span>
                    </button>
                    {visibleHeroPhotos.map((p) => {
                      const selected = design.heroAssetId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="ems-photo-tile"
                          data-selected={selected}
                          disabled={!canEditDesign}
                          onClick={() =>
                            updateDesign({
                              heroAssetId: p.id,
                              heroImageUrl: null,
                              heroAlt: design.heroAlt || p.label,
                            })
                          }
                          title={p.label}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.thumbUrl} alt={p.label} loading="lazy" />
                          {selected && (
                            <span className="ems-photo-check" aria-hidden>
                              <Check size={12} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {normalizedPhotoQuery && visibleHeroPhotos.length === 0 && (
                    <p className="ems-hint" style={{ padding: "8px 4px" }}>
                      No photos match &ldquo;{photoQuery}&rdquo;.
                    </p>
                  )}
                </div>

                {selectedHeroPhoto && (
                  <p className="ems-hint">Selected: {selectedHeroPhoto.label}</p>
                )}

                {photos.length === 0 && (
                  <p className="ems-hint">
                    No photos in your Photo Library yet. Upload clinic photography in Content Studio or generate a hero photo above.
                  </p>
                )}

                {design.heroAssetId != null && (
                  <label className="ems-check-row">
                    <input
                      type="checkbox"
                      checked={design.applyPhotoGrade !== false}
                      onChange={(e) => updateDesign({ applyPhotoGrade: e.target.checked })}
                      disabled={!canEditDesign}
                    />
                    <span>Apply studio brand photo grade</span>
                  </label>
                )}
              </section>

              {/* 3. Editorial Copy */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">Editorial copy</span>
                </div>

                <div className="ems-field-stack">
                  <div>
                    <Label htmlFor="ems-eyebrow">Eyebrow kicker (optional)</Label>
                    <Input
                      id="ems-eyebrow"
                      value={design.eyebrow ?? ""}
                      onChange={(e) => updateDesign({ eyebrow: e.target.value || null })}
                      placeholder="e.g. CHRISTMAS GIFT GUIDE"
                      disabled={!canEditDesign}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ems-headline">Display headline</Label>
                    <Input
                      id="ems-headline"
                      value={design.headline}
                      onChange={(e) => updateDesign({ headline: e.target.value })}
                      placeholder="Main headline inside the email"
                      disabled={!canEditDesign}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ems-subheadline">Standfirst (optional)</Label>
                    <Input
                      id="ems-subheadline"
                      value={design.subheadline ?? ""}
                      onChange={(e) => updateDesign({ subheadline: e.target.value || null })}
                      placeholder="One crisp introductory line beneath the headline"
                      disabled={!canEditDesign}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ems-body">Body paragraphs</Label>
                    <Textarea
                      id="ems-body"
                      rows={8}
                      value={design.body}
                      onChange={(e) => updateDesign({ body: e.target.value })}
                      placeholder="Separate paragraphs with a blank line."
                      disabled={!canEditDesign}
                    />
                  </div>
                </div>
              </section>

              {/* 4. Highlight Callout Box */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">Highlight callout box</span>
                  {canEditDesign && (
                    design.highlight ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => updateDesign({ highlight: null })}
                      >
                        <Trash2 size={13} /> Remove
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={addHighlightBox}
                      >
                        <Plus size={13} /> Add callout
                      </Button>
                    )
                  )}
                </div>

                {design.highlight && (
                  <div className="ems-field-stack">
                    <div className="ems-two-col">
                      <div>
                        <Label htmlFor="ems-hl-eyebrow">Kicker</Label>
                        <Input
                          id="ems-hl-eyebrow"
                          value={design.highlight.eyebrow ?? ""}
                          onChange={(e) =>
                            updateDesign({
                              highlight: { ...design.highlight!, eyebrow: e.target.value || null },
                            })
                          }
                          placeholder="e.g. VOUCHER DETAILS"
                          disabled={!canEditDesign}
                        />
                      </div>
                      <div>
                        <Label htmlFor="ems-hl-title">Callout heading</Label>
                        <Input
                          id="ems-hl-title"
                          value={design.highlight.title}
                          onChange={(e) =>
                            updateDesign({
                              highlight: { ...design.highlight!, title: e.target.value },
                            })
                          }
                          placeholder="What to know"
                          disabled={!canEditDesign}
                        />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="ems-hl-lines">Key points (one per line)</Label>
                      <Textarea
                        id="ems-hl-lines"
                        rows={4}
                        value={design.highlight.lines.join("\n")}
                        onChange={(e) =>
                          updateDesign({
                            highlight: {
                              ...design.highlight!,
                              lines: e.target.value.split("\n"),
                            },
                          })
                        }
                        placeholder="Valid for any recovery session&#10;Instant email or printed collection"
                        disabled={!canEditDesign}
                      />
                    </div>
                  </div>
                )}
              </section>

              {/* 5. Feature Showcase Cards */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">
                    Feature cards ({design.features?.length ?? 0})
                  </span>
                  {canEditDesign && (design.features?.length ?? 0) < 4 && (
                    <Button type="button" variant="ghost" size="sm" onClick={addFeature}>
                      <Plus size={13} /> Add card
                    </Button>
                  )}
                </div>

                {(design.features?.length ?? 0) > 0 && (
                  <div className="ems-features-list">
                    {design.features!.map((feat, idx) => {
                      const pickedPhoto = feat.imageAssetId
                        ? photos.find((p) => p.id === feat.imageAssetId) ?? null
                        : null;
                      const pickerOpen = featurePickerIndex === idx;
                      return (
                        <div key={idx} className="ems-feature-editor">
                          <div className="ems-feature-editor-head">
                            <span>Card {idx + 1}</span>
                            <div style={{ display: "flex", gap: 6 }}>
                              {canEditDesign && photos.length > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setFeaturePickerIndex(pickerOpen ? null : idx)}
                                >
                                  <ImageIcon size={12} /> {pickedPhoto ? "Change photo" : "Add photo"}
                                </Button>
                              )}
                              {canEditDesign && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => removeFeature(idx)}
                                  aria-label={`Remove card ${idx + 1}`}
                                >
                                  <Trash2 size={12} />
                                </Button>
                              )}
                            </div>
                          </div>

                          {pickerOpen && (
                            <div className="ems-field-stack">
                              {photos.length > 8 && (
                                <Input
                                  value={featurePhotoQuery}
                                  onChange={(e) => setFeaturePhotoQuery(e.target.value)}
                                  placeholder={`Search ${photos.length} photos...`}
                                  aria-label={`Search photo for card ${idx + 1}`}
                                />
                              )}
                              <div className="ems-photo-scroll ems-photo-scroll--compact">
                                <div className="ems-photo-grid ems-photo-grid--compact">
                                  <button
                                    type="button"
                                    className="ems-photo-tile ems-photo-tile--none"
                                    data-selected={!feat.imageAssetId}
                                    onClick={() => {
                                      updateFeature(idx, { imageAssetId: null, imageUrl: null });
                                      setFeaturePickerIndex(null);
                                    }}
                                  >
                                    <span>None</span>
                                  </button>
                                  {visibleFeaturePhotos.map((p) => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      className="ems-photo-tile"
                                      data-selected={feat.imageAssetId === p.id}
                                      onClick={() => {
                                        updateFeature(idx, { imageAssetId: p.id, imageUrl: null });
                                        setFeaturePickerIndex(null);
                                      }}
                                      title={p.label}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={p.thumbUrl} alt={p.label} loading="lazy" />
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}

                          <Input
                            value={feat.title}
                            onChange={(e) => updateFeature(idx, { title: e.target.value })}
                            placeholder="Card title (e.g. Hyperbaric Oxygen)"
                            disabled={!canEditDesign}
                          />
                          <Textarea
                            rows={2}
                            value={feat.description}
                            onChange={(e) => updateFeature(idx, { description: e.target.value })}
                            placeholder="1 to 2 crisp sentences"
                            disabled={!canEditDesign}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 6. Call to action & footnote */}
              <section className="ems-section">
                <div className="ems-section-head">
                  <span className="ems-section-label">Call to action &amp; footnote</span>
                </div>
                <div className="ems-field-stack">
                  <div className="ems-two-col">
                    <div>
                      <Label htmlFor="ems-cta-label">Button text</Label>
                      <Input
                        id="ems-cta-label"
                        value={design.ctaLabel ?? ""}
                        onChange={(e) => updateDesign({ ctaLabel: e.target.value || null })}
                        placeholder="e.g. Buy a gift voucher"
                        disabled={!canEditDesign}
                      />
                    </div>
                    <div>
                      <Label htmlFor="ems-cta-url">Button link</Label>
                      <Input
                        id="ems-cta-url"
                        value={design.ctaUrl ?? ""}
                        onChange={(e) => updateDesign({ ctaUrl: e.target.value || null })}
                        placeholder="https://..."
                        disabled={!canEditDesign}
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="ems-footnote">Footnote or P.S. (optional)</Label>
                    <Input
                      id="ems-footnote"
                      value={design.footnote ?? ""}
                      onChange={(e) => updateDesign({ footnote: e.target.value || null })}
                      placeholder="Optional closing note or phone number"
                      disabled={!canEditDesign}
                    />
                  </div>
                </div>
              </section>
            </>
          )}
        </div>

        {/* ── Right: Live Inbox Preview ────────────────────────────────── */}
        <div className="ems-preview-col">
          <div className="ems-preview-card">
            <div className="ems-preview-bar">
              <div className="cpv-tabs" role="tablist">
                <button
                  type="button"
                  className="cpv-tab"
                  data-on={viewport === "desktop"}
                  onClick={() => setViewport("desktop")}
                >
                  <Monitor size={13} /> Desktop
                </button>
                <button
                  type="button"
                  className="cpv-tab"
                  data-on={viewport === "mobile"}
                  onClick={() => setViewport("mobile")}
                >
                  <Smartphone size={13} /> Mobile
                </button>
              </div>
              <span className="ems-preview-status">
                {previewBusy ? "Updating preview..." : "Live inbox preview"}
              </span>
            </div>

            <div className="ems-preview-meta">
              <div>
                <span>From</span>
                <strong>
                  {fromName || "Your studio"}
                  {fromEmail ? ` <${fromEmail}>` : ""}
                </strong>
              </div>
              <div>
                <span>Subject</span>
                <strong>{subject.trim() || "(No subject line yet)"}</strong>
              </div>
              {preheader.trim() && (
                <div>
                  <span>Preview</span>
                  <span className="ems-preview-preheader">{preheader}</span>
                </div>
              )}
            </div>

            {placeholderIssues.length > 0 && (
              <div
                style={{
                  margin: "0 16px 12px",
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "rgba(248,113,113,0.1)",
                  border: "1px solid rgba(248,113,113,0.32)",
                  color: "var(--danger, #f87171)",
                  fontSize: 12.5,
                  lineHeight: 1.45,
                }}
              >
                <strong>Placeholder text detected:</strong> {placeholderIssues.join(" · ")}. Edit or remove this before scheduling or sending.
              </div>
            )}

            <div className="ems-iframe-stage" data-mobile={viewport === "mobile"}>
              <iframe
                srcDoc={previewHtml}
                sandbox=""
                title="Live editorial email preview"
                className="ems-iframe"
                data-mobile={viewport === "mobile"}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  Eye,
  FileText,
  Gift,
  Globe,
  Heart,
  Image as ImageIcon,
  Mail,
  Megaphone,
  MessageCircle,
  Monitor,
  MoreHorizontal,
  Send,
  Smartphone,
} from "lucide-react";

import { AdPreview, type PreviewAd } from "@/components/ads/builder/AdPreview";
import { CopyAssetButton } from "@/components/campaigns/CopyAssetButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { ParsedAdCopy, ParsedScriptScene } from "@/lib/campaigns/assetPreviewModel";
import type { ParsedLandingBody } from "@/lib/campaigns/assetBody";

export type AssetKind = "offer" | "landing_page" | "blog" | "social" | "email" | "ad_copy" | "video_script";
export type AssetStatus = "pending" | "drafted" | "approved";

export interface SocialSlidePreview {
  index: number;
  imageUrl: string | null;
  heading: string;
  body: string;
}

export interface CampaignAssetPreviewItem {
  id: number;
  kind: AssetKind;
  title: string;
  status: AssetStatus;
  rawBody: string;
  editHref: string | null;
  editLabel: string | null;
  /** Landing page specific */
  landing?: {
    sitePreviewUrl: string | null;
    publicUrl: string | null;
    parsed: ParsedLandingBody | null;
  };
  /** Blog post specific */
  blog?: {
    sitePreviewUrl: string | null;
    publicUrl: string | null;
    publishState: string | null;
    articleHtml: string;
    postTitle: string;
  };
  /** Social post specific */
  social?: {
    caption: string;
    slides: SocialSlidePreview[];
  };
  /** Email specific */
  email?: {
    fromName: string;
    fromEmail: string;
    subject: string;
    plainText: string;
    renderedHtml: string;
    emailStatus: string | null;
  };
  /** Ad copy specific */
  ad?: {
    parsed: ParsedAdCopy;
    creativeImages: string[];
    linkHost: string | null;
  };
  /** Video script specific */
  script?: {
    scenes: ParsedScriptScene[];
  };
}

export interface PreviewBrandContext {
  businessName: string;
  instagramHandle: string | null;
  logoUrl: string | null;
}

const KIND_ICON: Record<AssetKind, typeof Gift> = {
  offer: Gift,
  landing_page: Globe,
  blog: FileText,
  social: ImageIcon,
  email: Mail,
  ad_copy: Megaphone,
  video_script: Clapperboard,
};

const KIND_NAME: Record<AssetKind, string> = {
  offer: "Offer",
  landing_page: "Landing page",
  blog: "Blog post",
  social: "Social post",
  email: "Email",
  ad_copy: "Ad copy",
  video_script: "Video script",
};

const STATUS_TONE: Record<AssetStatus, "neutral" | "amber" | "green"> = {
  pending: "neutral",
  drafted: "amber",
  approved: "green",
};

function summaryHint(item: CampaignAssetPreviewItem): string {
  if (item.status === "pending") return KIND_NAME[item.kind];
  switch (item.kind) {
    case "landing_page":
      return item.landing?.sitePreviewUrl ? "Landing page · Live preview ready" : "Landing page";
    case "blog":
      return item.blog?.sitePreviewUrl
        ? `Blog post · ${item.blog.publishState === "published" ? "Published" : "Site preview ready"}`
        : "Blog post";
    case "social": {
      const n = item.social?.slides.length ?? 0;
      return n > 1 ? `Social carousel · ${n} slides` : "Social post · Single image";
    }
    case "email":
      return item.email?.subject ? `Email · ${item.email.subject}` : "Email";
    case "ad_copy":
      return "Meta ad · Facebook & Instagram preview";
    case "video_script": {
      const n = item.script?.scenes.length ?? 0;
      return n > 0 ? `Video script · ${n} ${n === 1 ? "scene" : "scenes"}` : "Video script";
    }
    default:
      return KIND_NAME[item.kind];
  }
}

export function CampaignAssetList({
  items,
  brand,
}: {
  items: CampaignAssetPreviewItem[];
  brand: PreviewBrandContext;
}) {
  const [openIds, setOpenIds] = useState<Set<number>>(() => new Set());

  function toggle(id: number) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="ch-assets">
      {items.map((item) => {
        const Icon = KIND_ICON[item.kind];
        const hasBody = item.status !== "pending" && Boolean(item.rawBody.trim());
        const isOpen = hasBody && openIds.has(item.id);
        const quickExternalUrl =
          item.kind === "landing_page"
            ? item.landing?.sitePreviewUrl || item.landing?.publicUrl || null
            : item.kind === "blog"
              ? item.blog?.sitePreviewUrl || item.blog?.publicUrl || null
              : null;

        return (
          <div key={item.id} className="ch-asset" data-open={isOpen ? "true" : "false"} data-empty={!hasBody}>
            <div className="ch-asset-row">
              <button
                type="button"
                className="ch-asset-trigger"
                onClick={() => hasBody && toggle(item.id)}
                disabled={!hasBody}
                aria-expanded={isOpen}
              >
                <span className="ch-asset-icon" aria-hidden>
                  <Icon size={15} strokeWidth={1.75} />
                </span>
                <span className="ch-asset-main">
                  <span className="ch-asset-title">{item.title}</span>
                  <span className="ch-asset-kind">{summaryHint(item)}</span>
                </span>
                <Badge tone={STATUS_TONE[item.status]}>
                  {item.status === "pending" ? "Not drafted" : item.status === "drafted" ? "Draft" : "Approved"}
                </Badge>
                {hasBody && (
                  <ChevronDown
                    size={15}
                    className="ch-asset-chev"
                    style={{ transform: isOpen ? "rotate(180deg)" : undefined }}
                    aria-hidden
                  />
                )}
              </button>

              {quickExternalUrl && hasBody && (
                <a
                  href={quickExternalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ch-asset-quick"
                  title={item.kind === "landing_page" ? "Open landing page preview in new tab" : "Preview blog post on site in new tab"}
                >
                  <Eye size={13} />
                  <span>Preview</span>
                </a>
              )}
            </div>

            {isOpen && (
              <div className="ch-asset-body">
                {item.kind === "landing_page" && <LandingAssetPreview item={item} />}
                {item.kind === "blog" && <BlogAssetPreview item={item} />}
                {item.kind === "social" && <SocialAssetPreview item={item} brand={brand} />}
                {item.kind === "email" && <EmailAssetPreview item={item} />}
                {item.kind === "ad_copy" && <AdAssetPreview item={item} brand={brand} />}
                {item.kind === "video_script" && <VideoScriptPreview item={item} />}
                {item.kind === "offer" && <OfferAssetPreview item={item} />}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── 1. Landing Page Preview ──────────────────────────────────────────────── */

function LandingAssetPreview({ item }: { item: CampaignAssetPreviewItem }) {
  const lp = item.landing;
  const hasIframe = Boolean(lp?.sitePreviewUrl);
  const [mode, setMode] = useState<"desktop" | "mobile" | "copy">(hasIframe ? "desktop" : "copy");
  const parsed = lp?.parsed;
  const displayUrl = (lp?.publicUrl || lp?.sitePreviewUrl || "").replace(/^https?:\/\//, "");

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          {hasIframe && (
            <>
              <button type="button" className="cpv-tab" data-on={mode === "desktop"} onClick={() => setMode("desktop")}>
                <Monitor size={13} /> Desktop
              </button>
              <button type="button" className="cpv-tab" data-on={mode === "mobile"} onClick={() => setMode("mobile")}>
                <Smartphone size={13} /> Mobile
              </button>
            </>
          )}
          <button type="button" className="cpv-tab" data-on={mode === "copy"} onClick={() => setMode("copy")}>
            <FileText size={13} /> Page copy &amp; SEO
          </button>
        </div>

        <div className="cpv-actions">
          {lp?.sitePreviewUrl && (
            <a href={lp.sitePreviewUrl} target="_blank" rel="noreferrer">
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> Open full preview
              </Button>
            </a>
          )}
          {lp?.publicUrl && lp.publicUrl !== lp.sitePreviewUrl && (
            <a href={lp.publicUrl} target="_blank" rel="noreferrer">
              <Button variant="ghost" size="sm">
                <Globe size={13} /> Live URL
              </Button>
            </a>
          )}
          {lp?.publicUrl && <CopyAssetButton text={lp.publicUrl} label="Copy URL" />}
        </div>
      </div>

      {hasIframe && (mode === "desktop" || mode === "mobile") ? (
        <div className="cpv-browser" data-mobile={mode === "mobile"}>
          <div className="cpv-browser-bar">
            <span className="cpv-dots" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span className="cpv-address">{displayUrl || lp!.sitePreviewUrl}</span>
            <a href={lp!.sitePreviewUrl!} target="_blank" rel="noreferrer" className="cpv-open-icon" title="Open in new tab">
              <ExternalLink size={13} />
            </a>
          </div>
          <div className="cpv-iframe-stage" data-mobile={mode === "mobile"}>
            <iframe
              src={lp!.sitePreviewUrl!}
              title={`${item.title} live preview`}
              className="cpv-iframe"
              data-mobile={mode === "mobile"}
            />
          </div>
        </div>
      ) : parsed ? (
        <div className="cpv-structured">
          <div className="cpv-landing-hero">
            <h3>{parsed.headline || item.title}</h3>
            {parsed.subhead && <p>{parsed.subhead}</p>}
            {parsed.ctaLabel && <span className="cpv-cta-pill">{parsed.ctaLabel}</span>}
          </div>

          {parsed.benefits.length > 0 && (
            <div className="cpv-benefits">
              {parsed.benefits.map((b, i) => (
                <div key={i} className="cpv-benefit">
                  <strong>{b.title}</strong>
                  <span>{b.text}</span>
                </div>
              ))}
            </div>
          )}

          {parsed.bullets.length > 0 && (
            <div className="cpv-block">
              <div className="cpv-block-label">Good to know</div>
              <ul className="cpv-list">
                {parsed.bullets.filter(Boolean).map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {parsed.faqs.length > 0 && (
            <div className="cpv-block">
              <div className="cpv-block-label">Questions &amp; answers</div>
              <div className="cpv-faqs">
                {parsed.faqs.map((f, i) => (
                  <div key={i} className="cpv-faq">
                    <strong>{f.q}</strong>
                    <span>{f.a}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(parsed.metaTitle || parsed.metaDescription) && (
            <div className="cpv-seo">
              <div className="cpv-block-label">Search snippet</div>
              <div className="cpv-seo-title">{parsed.metaTitle || parsed.headline}</div>
              {displayUrl && <div className="cpv-seo-url">{displayUrl}</div>}
              {parsed.metaDescription && <div className="cpv-seo-desc">{parsed.metaDescription}</div>}
            </div>
          )}
        </div>
      ) : (
        <div className="ch-asset-text">{item.rawBody}</div>
      )}
    </div>
  );
}

/* ── 2. Blog Post Preview ─────────────────────────────────────────────────── */

function BlogAssetPreview({ item }: { item: CampaignAssetPreviewItem }) {
  const b = item.blog;
  const hasSite = Boolean(b?.sitePreviewUrl);
  const [mode, setMode] = useState<"site" | "mobile" | "article" | "markdown">(hasSite ? "site" : "article");
  const displayUrl = (b?.publicUrl || b?.sitePreviewUrl || "").replace(/^https?:\/\//, "");

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          {hasSite && (
            <>
              <button type="button" className="cpv-tab" data-on={mode === "site"} onClick={() => setMode("site")}>
                <Monitor size={13} /> Live on site
              </button>
              <button type="button" className="cpv-tab" data-on={mode === "mobile"} onClick={() => setMode("mobile")}>
                <Smartphone size={13} /> Mobile
              </button>
            </>
          )}
          <button type="button" className="cpv-tab" data-on={mode === "article"} onClick={() => setMode("article")}>
            <FileText size={13} /> Article view
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "markdown"} onClick={() => setMode("markdown")}>
            Markdown
          </button>
        </div>

        <div className="cpv-actions">
          {b?.sitePreviewUrl && (
            <a href={b.sitePreviewUrl} target="_blank" rel="noreferrer">
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> Preview on site
              </Button>
            </a>
          )}
          {item.editHref && (
            <Link href={item.editHref}>
              <Button variant="ghost" size="sm">
                <ExternalLink size={13} /> {item.editLabel || "Edit blog post"}
              </Button>
            </Link>
          )}
          <CopyAssetButton text={item.rawBody} />
        </div>
      </div>

      {hasSite && (mode === "site" || mode === "mobile") ? (
        <div className="cpv-browser" data-mobile={mode === "mobile"}>
          <div className="cpv-browser-bar">
            <span className="cpv-dots" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span className="cpv-address">
              {displayUrl}
              {b?.publishState && b.publishState !== "published" ? ` (${b.publishState} preview)` : ""}
            </span>
            <a href={b!.sitePreviewUrl!} target="_blank" rel="noreferrer" className="cpv-open-icon" title="Open in new tab">
              <ExternalLink size={13} />
            </a>
          </div>
          <div className="cpv-iframe-stage" data-mobile={mode === "mobile"}>
            <iframe
              src={b!.sitePreviewUrl!}
              title={`${item.title} blog preview`}
              className="cpv-iframe"
              data-mobile={mode === "mobile"}
            />
          </div>
        </div>
      ) : mode === "article" && b?.articleHtml ? (
        <article className="cpv-article" dangerouslySetInnerHTML={{ __html: b.articleHtml }} />
      ) : (
        <div className="ch-asset-text">{item.rawBody}</div>
      )}
    </div>
  );
}

/* ── 3. Social Post Preview (Real Carousel / Image Renders) ───────────────── */

function SocialAssetPreview({ item, brand }: { item: CampaignAssetPreviewItem; brand: PreviewBrandContext }) {
  const social = item.social;
  const slides = social?.slides ?? [];
  const [idx, setIdx] = useState(0);
  const [mode, setMode] = useState<"preview" | "text">("preview");
  const cur = slides[Math.min(idx, Math.max(0, slides.length - 1))];
  const handle = brand.instagramHandle || brand.businessName.toLowerCase().replace(/[^a-z0-9._]+/g, "") || "business";

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          <button type="button" className="cpv-tab" data-on={mode === "preview"} onClick={() => setMode("preview")}>
            <Eye size={13} /> Post preview
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "text"} onClick={() => setMode("text")}>
            <FileText size={13} /> Slide copy
          </button>
        </div>

        <div className="cpv-actions">
          {item.editHref && (
            <Link href={item.editHref}>
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> {item.editLabel || "Open in Content Studio"}
              </Button>
            </Link>
          )}
          {social?.caption && <CopyAssetButton text={social.caption} label="Copy caption" />}
        </div>
      </div>

      {mode === "preview" ? (
        <div className="cpv-social-layout">
          <div className="cpv-ig-card">
            <div className="cpv-ig-head">
              {brand.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.logoUrl} alt="" className="cpv-ig-avatar" />
              ) : (
                <span className="cpv-ig-avatar cpv-ig-avatar--fallback">
                  {brand.businessName.trim().charAt(0).toUpperCase() || "A"}
                </span>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="cpv-ig-handle">{handle}</div>
                <div className="cpv-ig-sub">{brand.businessName}</div>
              </div>
              {slides.length > 1 && (
                <span className="cpv-slide-pill">
                  {idx + 1} / {slides.length}
                </span>
              )}
              <MoreHorizontal size={16} style={{ color: "#a8a8a8" }} />
            </div>

            <div className="cpv-ig-stage">
              {cur?.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cur.imageUrl} alt={cur.heading || `Slide ${idx + 1}`} className="cpv-ig-img" />
              ) : (
                <div className="cpv-ig-card-fallback">
                  <span className="cpv-ig-slide-num">Slide {idx + 1}</span>
                  {cur?.heading && <h4>{cur.heading}</h4>}
                  {cur?.body && <p>{cur.body}</p>}
                  {!cur?.heading && !cur?.body && <p>Open in Content Studio to render the design.</p>}
                </div>
              )}

              {slides.length > 1 && (
                <>
                  {idx > 0 && (
                    <button
                      type="button"
                      className="cpv-ig-nav"
                      style={{ left: 10 }}
                      onClick={() => setIdx((n) => Math.max(0, n - 1))}
                      aria-label="Previous slide"
                    >
                      <ChevronLeft size={16} />
                    </button>
                  )}
                  {idx < slides.length - 1 && (
                    <button
                      type="button"
                      className="cpv-ig-nav"
                      style={{ right: 10 }}
                      onClick={() => setIdx((n) => Math.min(slides.length - 1, n + 1))}
                      aria-label="Next slide"
                    >
                      <ChevronRight size={16} />
                    </button>
                  )}
                  <div className="cpv-ig-dots">
                    {slides.map((s, n) => (
                      <button
                        key={s.index}
                        type="button"
                        aria-label={`Go to slide ${n + 1}`}
                        className="cpv-ig-dot"
                        data-on={n === idx}
                        onClick={() => setIdx(n)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="cpv-ig-actions" aria-hidden>
              <Heart size={20} />
              <MessageCircle size={20} />
              <Send size={20} />
              <Bookmark size={20} style={{ marginLeft: "auto" }} />
            </div>

            <div className="cpv-ig-caption">
              <strong>{handle}</strong>{" "}
              <span>{social?.caption || "No caption written."}</span>
            </div>
          </div>

          {slides.length > 1 && (
            <div className="cpv-thumbs-col">
              <div className="cpv-block-label">Slides ({slides.length})</div>
              <div className="cpv-thumbs">
                {slides.map((s, n) => (
                  <button
                    key={s.index}
                    type="button"
                    className="cpv-thumb"
                    data-on={n === idx}
                    onClick={() => setIdx(n)}
                  >
                    {s.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.imageUrl} alt={`Slide ${n + 1}`} />
                    ) : (
                      <span>{n + 1}</span>
                    )}
                  </button>
                ))}
              </div>
              {cur && (cur.heading || cur.body) && (
                <div className="cpv-slide-notes">
                  <div className="cpv-block-label">Slide {idx + 1} copy</div>
                  {cur.heading && <div className="cpv-slide-notes-h">{cur.heading}</div>}
                  {cur.body && <div className="cpv-slide-notes-b">{cur.body}</div>}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="cpv-structured">
          {social?.caption && (
            <div className="cpv-block">
              <div className="cpv-block-label">Caption</div>
              <div className="ch-asset-text">{social.caption}</div>
            </div>
          )}
          {slides.length > 0 && (
            <div className="cpv-block">
              <div className="cpv-block-label">Slides</div>
              <div className="cpv-scenes">
                {slides.map((s, n) => (
                  <div key={s.index} className="cpv-scene">
                    <span className="cpv-scene-num">Slide {n + 1}</span>
                    <div className="cpv-scene-body">
                      {s.heading && <strong>{s.heading}</strong>}
                      {s.body && <p>{s.body}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── 4. Email Preview (Real Branded Email Shell) ──────────────────────────── */

function EmailAssetPreview({ item }: { item: CampaignAssetPreviewItem }) {
  const email = item.email;
  const [mode, setMode] = useState<"desktop" | "mobile" | "plain">("desktop");

  if (!email) return <div className="ch-asset-text">{item.rawBody}</div>;

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          <button type="button" className="cpv-tab" data-on={mode === "desktop"} onClick={() => setMode("desktop")}>
            <Monitor size={13} /> Inbox preview
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "mobile"} onClick={() => setMode("mobile")}>
            <Smartphone size={13} /> Mobile
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "plain"} onClick={() => setMode("plain")}>
            <FileText size={13} /> Plain text
          </button>
        </div>

        <div className="cpv-actions">
          {item.editHref && (
            <Link href={item.editHref}>
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> {item.editLabel || "Open email campaign"}
              </Button>
            </Link>
          )}
          <CopyAssetButton text={`Subject: ${email.subject}\n\n${email.plainText}`} />
        </div>
      </div>

      {mode === "plain" ? (
        <div className="ch-asset-text">{`Subject: ${email.subject}\n\n${email.plainText}`}</div>
      ) : (
        <div className="cpv-email-frame">
          <div className="cpv-email-meta">
            <div>
              <span>From</span>
              <strong>
                {email.fromName}
                {email.fromEmail ? ` <${email.fromEmail}>` : ""}
              </strong>
            </div>
            <div>
              <span>Subject</span>
              <strong>{email.subject}</strong>
            </div>
          </div>
          <div className="cpv-iframe-stage cpv-iframe-stage--email" data-mobile={mode === "mobile"}>
            <iframe
              srcDoc={email.renderedHtml}
              sandbox=""
              title={`Email preview: ${email.subject}`}
              className="cpv-iframe cpv-iframe--email"
              data-mobile={mode === "mobile"}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 5. Ad Copy Preview (Reuses Live Meta <AdPreview />) ──────────────────── */

function AdAssetPreview({ item, brand }: { item: CampaignAssetPreviewItem; brand: PreviewBrandContext }) {
  const ad = item.ad;
  const [mode, setMode] = useState<"preview" | "raw">("preview");

  if (!ad) return <div className="ch-asset-text">{item.rawBody}</div>;

  const previewAd: PreviewAd = {
    pageName: brand.businessName,
    instagramHandle: brand.instagramHandle,
    logoUrl: brand.logoUrl,
    primaryText: ad.parsed.primaryText,
    headline: ad.parsed.headline,
    description: ad.parsed.description || undefined,
    ctaLabel: ad.parsed.ctaLabel,
    images: ad.creativeImages,
    linkHost: ad.linkHost,
  };

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          <button type="button" className="cpv-tab" data-on={mode === "preview"} onClick={() => setMode("preview")}>
            <Eye size={13} /> Meta ad preview
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "raw"} onClick={() => setMode("raw")}>
            <FileText size={13} /> Ad copy text
          </button>
        </div>

        <div className="cpv-actions">
          <Link href="/marketing/ads">
            <Button variant="secondary" size="sm">
              <ExternalLink size={13} /> Open Ads
            </Button>
          </Link>
          <CopyAssetButton text={item.rawBody} />
        </div>
      </div>

      {mode === "preview" ? (
        <div className="cpv-ad-stage">
          <AdPreview ad={previewAd} platforms="both" />
          {ad.creativeImages.length > 0 && (
            <p className="cpv-ad-note">
              Previewing with artwork from this campaign&apos;s social designs. You can choose any image or video when launching in Ads.
            </p>
          )}
        </div>
      ) : (
        <div className="ch-asset-text">{item.rawBody}</div>
      )}
    </div>
  );
}

/* ── 6. Video Script Preview ──────────────────────────────────────────────── */

function VideoScriptPreview({ item }: { item: CampaignAssetPreviewItem }) {
  const scenes = item.script?.scenes ?? [];
  const [mode, setMode] = useState<"scenes" | "raw">(scenes.length > 0 ? "scenes" : "raw");

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          {scenes.length > 0 && (
            <button type="button" className="cpv-tab" data-on={mode === "scenes"} onClick={() => setMode("scenes")}>
              <Clapperboard size={13} /> Scene breakdown
            </button>
          )}
          <button type="button" className="cpv-tab" data-on={mode === "raw"} onClick={() => setMode("raw")}>
            <FileText size={13} /> Full script
          </button>
        </div>
        <div className="cpv-actions">
          <CopyAssetButton text={item.rawBody} />
        </div>
      </div>

      {mode === "scenes" && scenes.length > 0 ? (
        <div className="cpv-scenes">
          {scenes.map((s) => (
            <div key={s.index} className="cpv-scene">
              <span className="cpv-scene-num">Scene {s.index}</span>
              <div className="cpv-scene-body">
                {s.direction && <div className="cpv-scene-dir">{s.direction}</div>}
                {s.spoken && <p>{s.spoken}</p>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="ch-asset-text">{item.rawBody}</div>
      )}
    </div>
  );
}

/* ── 7. Offer Preview ─────────────────────────────────────────────────────── */

function OfferAssetPreview({ item }: { item: CampaignAssetPreviewItem }) {
  return (
    <div className="cpv-wrap">
      <div className="ch-asset-text">{item.rawBody}</div>
      <div className="ch-asset-actions">
        <CopyAssetButton text={item.rawBody} />
      </div>
    </div>
  );
}

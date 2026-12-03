"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Bookmark,
  Check,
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
  LayoutGrid,
  Loader2,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  Monitor,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Tag,
} from "lucide-react";

import {
  addProductStaticAdsAction,
  designCampaignKitEmailAction,
  generateCampaignGooglePostAction,
  generateCampaignStaticAdsAction,
  pollCampaignStaticAdsAction,
  publishCampaignGooglePostAction,
  type StaticAdPollState,
} from "@/app/marketing/campaigns/actions";
import { AdPreview, type PreviewAd } from "@/components/ads/builder/AdPreview";
import { CopyAssetButton } from "@/components/campaigns/CopyAssetButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { ParsedAdCopy, ParsedScriptScene } from "@/lib/campaigns/assetPreviewModel";
import type { GooglePostCtaType, GooglePostType, ParsedLandingBody } from "@/lib/campaigns/assetBody";
import { STATIC_ADS_PER_PRODUCT } from "@/lib/campaigns/plan";

export type AssetKind =
  | "offer"
  | "landing_page"
  | "blog"
  | "social"
  | "google_post"
  | "email"
  | "ad_copy"
  | "video_script";
export type AssetStatus = "pending" | "drafted" | "approved";

export interface SocialSlidePreview {
  index: number;
  imageUrl: string | null;
  heading: string;
  body: string;
}

export interface StaticAdVersionPreview {
  designId: number;
  variant: number;
  angle: string;
  hook: string;
  support: string;
  primaryText: string;
  headline: string;
  description: string;
  ctaLabel: string;
  images: {
    "4:5": string | null;
    "1:1": string | null;
    "9:16": string | null;
  };
}

export interface ProductSuggestion {
  name: string;
  source: "offer" | "service";
  hasAds: boolean;
}

export interface CampaignAssetPreviewItem {
  id: number;
  kind: AssetKind;
  title: string;
  status: AssetStatus;
  rawBody: string;
  editHref: string | null;
  editLabel: string | null;
  /** Optional schedule/sent pill shown alongside status in List view. */
  scheduleBadge?: {
    label: string;
    tone: "info" | "success" | "danger" | "neutral";
  } | null;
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
  /** Dedicated Google Business Profile post */
  googlePost?: {
    topicType: GooglePostType;
    title: string;
    summary: string;
    ctaType: GooglePostCtaType;
    imageUrl: string | null;
    terms: string;
    startsOn: string | null;
    endsOn: string | null;
    ctaUrl: string | null;
    publishedUrl: string | null;
    publishedAt: string | null;
  } | null;
  /** Email specific */
  email?: {
    fromName: string;
    fromEmail: string;
    subject: string;
    plainText: string;
    renderedHtml: string;
    emailStatus: string | null;
    isDesigned?: boolean;
    canDesign?: boolean;
  };
  /** Dedicated static ads (3 versions per product, separate from social posts) */
  ad?: {
    product: string | null;
    parsedVersions: ParsedAdCopy[];
    linkHost: string | null;
    creative: {
      id: number;
      status: "writing" | "failed" | null;
      stage: string | null;
      error: string | null;
      versions: StaticAdVersionPreview[];
    } | null;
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
  google_post: MapPin,
  email: Mail,
  ad_copy: Megaphone,
  video_script: Clapperboard,
};

const KIND_NAME: Record<AssetKind, string> = {
  offer: "Offer",
  landing_page: "Landing page",
  blog: "Blog post",
  social: "Social post",
  google_post: "Google Business post",
  email: "Email",
  ad_copy: "Static ads",
  video_script: "Video script",
};

const STATUS_TONE: Record<AssetStatus, "neutral" | "amber" | "green"> = {
  pending: "neutral",
  drafted: "amber",
  approved: "green",
};

function summaryHint(item: CampaignAssetPreviewItem, poll?: StaticAdPollState): string {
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
    case "google_post": {
      const gp = item.googlePost;
      if (gp?.publishedUrl) return "Google Business Profile · Published on Search & Maps";
      const label = gp?.topicType === "OFFER" ? "Offer post" : "Update post";
      return gp?.title ? `Google Business Profile · ${label} · ${gp.title}` : `Google Business Profile · ${label}`;
    }
    case "email":
      return item.email?.subject ? `Email · ${item.email.subject}` : "Email";
    case "ad_copy": {
      const creative = item.ad?.creative;
      const status = poll ? poll.status : creative?.status;
      const stage = poll ? poll.stage : creative?.stage;
      const readyCount = creative?.versions.length ?? 0;
      if (status === "writing") {
        return `Static ads · ${stage || "Generating 3 versions"}`;
      }
      if (readyCount > 0) {
        return `Static ads · ${readyCount} dedicated ${readyCount === 1 ? "ad" : "ads"} (4:5, 1:1, 9:16)`;
      }
      if (status === "failed") {
        return "Static ads · Design run failed — retry available";
      }
      return "Static ads · Copy ready — generate 3 static designs";
    }
    case "video_script": {
      const n = item.script?.scenes.length ?? 0;
      return n > 0 ? `Video script · ${n} ${n === 1 ? "scene" : "scenes"}` : "Video script";
    }
    default:
      return KIND_NAME[item.kind];
  }
}

export function CampaignAssetList({
  campaignId,
  items,
  brand,
  hasDesignSystem,
  productSuggestions,
  googleConnected,
  googleLocationTitle,
  hasGooglePost,
}: {
  campaignId: number;
  items: CampaignAssetPreviewItem[];
  brand: PreviewBrandContext;
  hasDesignSystem: boolean;
  productSuggestions: ProductSuggestion[];
  googleConnected: boolean;
  googleLocationTitle: string | null;
  hasGooglePost: boolean;
}) {
  const router = useRouter();
  const [openIds, setOpenIds] = useState<Set<number>>(() => new Set());
  const [pollMap, setPollMap] = useState<Record<number, StaticAdPollState>>({});

  const writingCreativeIds = items
    .map((it) => it.ad?.creative)
    .filter((c): c is NonNullable<NonNullable<CampaignAssetPreviewItem["ad"]>["creative"]> => Boolean(c && c.status === "writing"))
    .map((c) => c.id);
  const writingKey = writingCreativeIds.join(",");

  useEffect(() => {
    if (!writingKey) return;
    let active = true;
    const ids = writingKey.split(",").map(Number).filter((n) => n > 0);
    const tick = async () => {
      try {
        const res = await pollCampaignStaticAdsAction(ids);
        if (!active) return;
        setPollMap((prev) => ({ ...prev, ...res }));
        const anyFinished = ids.some((id) => res[id] && res[id].status !== "writing");
        if (anyFinished) router.refresh();
      } catch {
        // ignore transient poll error
      }
    };
    const timer = window.setInterval(tick, 4500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [writingKey, router]);

  function toggle(id: number) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="cpv-assets-stack">
      <ProductStaticAdsBar
        campaignId={campaignId}
        hasDesignSystem={hasDesignSystem}
        suggestions={productSuggestions}
        hasGooglePost={hasGooglePost}
      />

      <div className="ch-assets">
        {items.map((item) => {
          const Icon = KIND_ICON[item.kind];
          const creativeId = item.ad?.creative?.id ?? null;
          const livePoll = creativeId != null ? pollMap[creativeId] : undefined;
          const hasBody =
            item.status !== "pending" && (Boolean(item.rawBody.trim()) || Boolean(item.ad?.creative));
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
                    <span className="ch-asset-kind">{summaryHint(item, livePoll)}</span>
                  </span>
                  {item.scheduleBadge && (
                    <Badge tone={item.scheduleBadge.tone}>{item.scheduleBadge.label}</Badge>
                  )}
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
                  <CampaignAssetPreviewBody
                    campaignId={campaignId}
                    item={item}
                    brand={brand}
                    hasDesignSystem={hasDesignSystem}
                    googleConnected={googleConnected}
                    googleLocationTitle={googleLocationTitle}
                    livePoll={livePoll}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Full rich preview body for one campaign asset (rendered email frame,
 * swipeable social carousel + caption, formatted blog post, Google Business
 * card, landing page, ad gallery, or video script). Shared by List view and
 * the Campaign Calendar detail modal.
 */
export function CampaignAssetPreviewBody({
  campaignId,
  item,
  brand,
  hasDesignSystem,
  googleConnected,
  googleLocationTitle,
  livePoll,
}: {
  campaignId: number;
  item: CampaignAssetPreviewItem;
  brand: PreviewBrandContext;
  hasDesignSystem: boolean;
  googleConnected: boolean;
  googleLocationTitle: string | null;
  livePoll?: StaticAdPollState;
}) {
  return (
    <>
      {item.kind === "landing_page" && <LandingAssetPreview item={item} />}
      {item.kind === "blog" && <BlogAssetPreview item={item} />}
      {item.kind === "social" && <SocialAssetPreview item={item} brand={brand} />}
      {item.kind === "google_post" && (
        <GooglePostAssetPreview
          campaignId={campaignId}
          item={item}
          brand={brand}
          googleConnected={googleConnected}
          googleLocationTitle={googleLocationTitle}
        />
      )}
      {item.kind === "email" && <EmailAssetPreview campaignId={campaignId} item={item} />}
      {item.kind === "ad_copy" && (
        <AdAssetPreview
          campaignId={campaignId}
          item={item}
          brand={brand}
          hasDesignSystem={hasDesignSystem}
          livePoll={livePoll}
        />
      )}
      {item.kind === "video_script" && <VideoScriptPreview item={item} />}
      {item.kind === "offer" && <OfferAssetPreview item={item} />}
    </>
  );
}

function ProductStaticAdsBar({
  campaignId,
  hasDesignSystem,
  suggestions,
  hasGooglePost,
}: {
  campaignId: number;
  hasDesignSystem: boolean;
  suggestions: ProductSuggestion[];
  hasGooglePost: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [googlePending, startGoogleTransition] = useTransition();

  const missingOffers = suggestions.filter((s) => s.source === "offer" && !s.hasAds);
  const available = suggestions.filter((s) => !s.hasAds);

  function toggleProduct(name: string) {
    setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  function addCustom() {
    const clean = customInput.replace(/\s+/g, " ").trim();
    if (!clean) return;
    if (!selected.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      setSelected((prev) => [...prev, clean]);
    }
    setCustomInput("");
  }

  function submit(productsToGenerate: string[]) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await addProductStaticAdsAction(campaignId, productsToGenerate);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSelected([]);
      setOpen(false);
      setNotice(
        res.created > 0
          ? `Started generating ${res.created * STATIC_ADS_PER_PRODUCT} dedicated static ads (${res.created} ${res.created === 1 ? "product" : "products"} × ${STATIC_ADS_PER_PRODUCT}).`
          : "Every selected product already has a static ad set.",
      );
      router.refresh();
    });
  }

  function generateGooglePost() {
    setError(null);
    setNotice(null);
    startGoogleTransition(async () => {
      const res = await generateCampaignGooglePostAction(campaignId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice("Google Business Profile post drafted and added to this campaign.");
      router.refresh();
    });
  }

  return (
    <div className="cpv-prod-bar">
      <div className="cpv-prod-bar-head">
        <div className="cpv-prod-bar-copy">
          <span className="cpv-prod-bar-title">Dedicated static ads ({STATIC_ADS_PER_PRODUCT} per product)</span>
          <span className="cpv-prod-bar-sub">
            Designed separately from organic social posts in Feed (4:5), Square (1:1) and Stories (9:16).
          </span>
        </div>
        <div className="cpv-actions">
          {!hasGooglePost && (
            <Button variant="secondary" size="sm" disabled={googlePending} onClick={generateGooglePost}>
              {googlePending ? <Loader2 size={13} className="cpv-spin" /> : <MapPin size={13} />}
              {googlePending ? "Writing Google post…" : "Add Google Business post"}
            </Button>
          )}
          {missingOffers.length > 0 && hasDesignSystem && !open && (
            <Button
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => submit(missingOffers.map((o) => o.name))}
            >
              {pending ? <Loader2 size={13} className="cpv-spin" /> : <Sparkles size={13} />}
              Generate for {missingOffers.length} {missingOffers.length === 1 ? "offer" : "offers"} (
              {missingOffers.length * STATIC_ADS_PER_PRODUCT} ads)
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => { setOpen((v) => !v); setError(null); }}>
            <Plus size={13} /> {open ? "Close" : "Add product ads"}
          </Button>
        </div>
      </div>

      {notice && <p className="cpv-prod-notice">{notice}</p>}
      {error && (
        <p className="cpv-prod-error">
          <AlertCircle size={13} /> {error}
        </p>
      )}

      {open && (
        <div className="cpv-prod-drawer">
          {!hasDesignSystem ? (
            <p className="cpv-prod-sub-note">
              Static ads are designed in your brand&apos;s style.{" "}
              <Link href="/settings/design" className="ch-link">
                Pick a design direction in Settings
              </Link>{" "}
              first.
            </p>
          ) : (
            <>
              {available.length > 0 && (
                <div className="cpv-prod-chips">
                  {available.map((s) => {
                    const on = selected.includes(s.name);
                    return (
                      <button
                        key={s.name}
                        type="button"
                        className="cpv-prod-chip"
                        data-on={on}
                        onClick={() => toggleProduct(s.name)}
                      >
                        {on ? <Check size={12} /> : <Plus size={12} />}
                        <span>{s.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="cpv-prod-custom">
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustom();
                    }
                  }}
                  placeholder="Or type another product / therapy (e.g. Hyperbaric Oxygen)"
                  className="cpv-prod-input"
                />
                <Button type="button" variant="secondary" size="sm" onClick={addCustom} disabled={!customInput.trim()}>
                  Add
                </Button>
              </div>

              {selected.length > 0 && (
                <div className="cpv-prod-footer">
                  <span className="cpv-prod-count">
                    Selected: {selected.join(", ")} — will generate{" "}
                    <strong>{selected.length * STATIC_ADS_PER_PRODUCT} static ads</strong>
                  </span>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={pending}
                    onClick={() => submit(selected)}
                  >
                    {pending ? <Loader2 size={13} className="cpv-spin" /> : <Sparkles size={13} />}
                    Generate {selected.length * STATIC_ADS_PER_PRODUCT} static ads
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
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

/* ── 3b. Google Business Profile Post Preview (Search & Maps card) ────────── */

const GBP_CTA_LABEL: Record<GooglePostCtaType, string> = {
  BOOK: "Book",
  LEARN_MORE: "Learn more",
  SIGN_UP: "Sign up",
  ORDER: "Order online",
  CALL: "Call now",
};

function formatShortGbpDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function GooglePostAssetPreview({
  campaignId,
  item,
  brand,
  googleConnected,
  googleLocationTitle,
}: {
  campaignId: number;
  item: CampaignAssetPreviewItem;
  brand: PreviewBrandContext;
  googleConnected: boolean;
  googleLocationTitle: string | null;
}) {
  const router = useRouter();
  const gp = item.googlePost;
  const [mode, setMode] = useState<"preview" | "copy">("preview");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!gp) return <div className="ch-asset-text">{item.rawBody}</div>;

  const isOffer = gp.topicType === "OFFER" && Boolean(gp.startsOn && gp.endsOn);
  const startNice = formatShortGbpDate(gp.startsOn);
  const endNice = formatShortGbpDate(gp.endsOn);
  const dateLabel = startNice && endNice ? `Valid ${startNice} – ${endNice}` : null;
  const ctaLabel = isOffer ? "View offer" : GBP_CTA_LABEL[gp.ctaType];
  const copyText = [gp.title, gp.summary, gp.terms ? `Terms: ${gp.terms}` : ""].filter(Boolean).join("\n\n");

  function handlePublish() {
    setError(null);
    startTransition(async () => {
      const res = await publishCampaignGooglePostAction(campaignId, item.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          <button type="button" className="cpv-tab" data-on={mode === "preview"} onClick={() => setMode("preview")}>
            <Eye size={13} /> Google Search &amp; Maps preview
          </button>
          <button type="button" className="cpv-tab" data-on={mode === "copy"} onClick={() => setMode("copy")}>
            <FileText size={13} /> Post copy
          </button>
        </div>

        <div className="cpv-actions">
          {gp.publishedUrl ? (
            <>
              <Badge tone="green">Published on Google</Badge>
              {/^https:\/\//i.test(gp.publishedUrl) && (
                <a href={gp.publishedUrl} target="_blank" rel="noreferrer">
                  <Button variant="secondary" size="sm">
                    <ExternalLink size={13} /> View on Google
                  </Button>
                </a>
              )}
            </>
          ) : googleConnected ? (
            <Button variant="primary" size="sm" disabled={pending} onClick={handlePublish}>
              {pending ? <Loader2 size={13} className="cpv-spin" /> : <MapPin size={13} />}
              {pending ? "Publishing…" : "Publish to Google"}
            </Button>
          ) : (
            <Link href="/settings/integrations/google">
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> Connect Google
              </Button>
            </Link>
          )}
          <CopyAssetButton text={copyText} label="Copy text" />
        </div>
      </div>

      {error && (
        <div className="cpv-ad-banner cpv-ad-banner--error">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {mode === "preview" ? (
        <div className="cpv-gbp-stage">
          <div className="cpv-gbp-card">
            <div className="cpv-gbp-head">
              {brand.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.logoUrl} alt="" className="cpv-gbp-avatar" />
              ) : (
                <span className="cpv-gbp-avatar cpv-gbp-avatar--fallback">
                  {(googleLocationTitle || brand.businessName).trim().charAt(0).toUpperCase() || "G"}
                </span>
              )}
              <div className="cpv-gbp-head-meta">
                <strong>{googleLocationTitle || brand.businessName}</strong>
                <span>Google Business Profile · {isOffer ? "Offer" : "Update"}</span>
              </div>
              {isOffer && (
                <span className="cpv-gbp-offer-pill">
                  <Tag size={11} /> Offer
                </span>
              )}
            </div>

            {gp.imageUrl && (
              <div className="cpv-gbp-media">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={gp.imageUrl} alt={gp.title || brand.businessName} />
              </div>
            )}

            <div className="cpv-gbp-body">
              {gp.title && <h4 className="cpv-gbp-title">{gp.title}</h4>}
              {dateLabel && <div className="cpv-gbp-dates">{dateLabel}</div>}
              <p className="cpv-gbp-text">{gp.summary}</p>
              {gp.terms && <p className="cpv-gbp-terms">{gp.terms}</p>}
              <div className="cpv-gbp-foot">
                <span className="cpv-gbp-cta">{ctaLabel}</span>
                {gp.ctaUrl && (
                  <span className="cpv-gbp-url">{gp.ctaUrl.replace(/^https?:\/\//i, "")}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="ch-asset-text">{copyText}</div>
      )}
    </div>
  );
}

/* ── 4. Email Preview (Real Branded Email Shell) ──────────────────────────── */

function EmailAssetPreview({ campaignId, item }: { campaignId: number; item: CampaignAssetPreviewItem }) {
  const router = useRouter();
  const email = item.email;
  const [mode, setMode] = useState<"desktop" | "mobile" | "plain">("desktop");
  const [designing, startDesign] = useTransition();
  const [designError, setDesignError] = useState<string | null>(null);

  if (!email) return <div className="ch-asset-text">{item.rawBody}</div>;

  function handleDesign() {
    setDesignError(null);
    startDesign(async () => {
      const res = await designCampaignKitEmailAction(campaignId, item.id);
      if (!res.ok) {
        setDesignError(res.error);
        return;
      }
      router.refresh();
    });
  }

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
          {email.isDesigned && <Badge tone="green">Editorial design</Badge>}
          {email.canDesign && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={designing}
              disabled={designing}
              onClick={handleDesign}
            >
              <Sparkles size={13} /> {email.isDesigned ? "Redesign with Adonis" : "Design with Adonis"}
            </Button>
          )}
          {item.editHref && (
            <Link href={item.editHref}>
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> {item.editLabel || "Open in Email Studio"}
              </Button>
            </Link>
          )}
          <CopyAssetButton text={`Subject: ${email.subject}\n\n${email.plainText}`} />
        </div>
      </div>

      {designError && (
        <div className="cpv-ad-banner cpv-ad-banner--error">
          <AlertCircle size={15} />
          <span>{designError}</span>
        </div>
      )}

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

/* ── 5. Dedicated Static Ads Preview (3 versions per product, never social) ─ */

function AdAssetPreview({
  campaignId,
  item,
  brand,
  hasDesignSystem,
  livePoll,
}: {
  campaignId: number;
  item: CampaignAssetPreviewItem;
  brand: PreviewBrandContext;
  hasDesignSystem: boolean;
  livePoll?: StaticAdPollState;
}) {
  const router = useRouter();
  const ad = item.ad;
  const creative = ad?.creative ?? null;
  const versions = creative?.versions ?? [];
  const status = livePoll ? livePoll.status : creative?.status ?? null;
  const stage = livePoll ? livePoll.stage : creative?.stage ?? null;
  const creativeError = livePoll ? livePoll.error : creative?.error ?? null;

  const [mode, setMode] = useState<"preview" | "gallery" | "copy">("preview");
  const [versionIdx, setVersionIdx] = useState(0);
  const [gallerySize, setGallerySize] = useState<"4:5" | "1:1" | "9:16">("4:5");
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!ad) return <div className="ch-asset-text">{item.rawBody}</div>;

  function triggerGenerate() {
    setActionError(null);
    startTransition(async () => {
      const res = await generateCampaignStaticAdsAction(campaignId, item.id);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      router.refresh();
    });
  }

  const activeVersion = versions[Math.min(versionIdx, Math.max(0, versions.length - 1))] ?? null;
  const feedImage = activeVersion?.images["4:5"] || activeVersion?.images["1:1"] || null;
  const storyImage = activeVersion?.images["9:16"] || null;

  const previewAd: PreviewAd | null = activeVersion
    ? {
        pageName: brand.businessName,
        instagramHandle: brand.instagramHandle,
        logoUrl: brand.logoUrl,
        primaryText: activeVersion.primaryText,
        headline: activeVersion.headline,
        description: activeVersion.description || undefined,
        ctaLabel: activeVersion.ctaLabel,
        images: feedImage ? [feedImage] : [],
        story: storyImage ? { kind: "image", url: storyImage } : null,
        linkHost: ad.linkHost,
      }
    : null;

  const copyPayload =
    versions.length > 0
      ? versions
          .map(
            (v) =>
              `Version ${v.variant}${v.angle ? ` — ${v.angle}` : ""}\nImage hook: ${v.hook}\nHeadline: ${v.headline}\nPrimary text:\n${v.primaryText}\nCTA: ${v.ctaLabel}`,
          )
          .join("\n\n---\n\n")
      : item.rawBody;

  return (
    <div className="cpv-wrap">
      <div className="cpv-toolbar">
        <div className="cpv-tabs" role="tablist">
          {versions.length > 0 && (
            <>
              <button type="button" className="cpv-tab" data-on={mode === "preview"} onClick={() => setMode("preview")}>
                <Eye size={13} /> Placement preview
              </button>
              <button type="button" className="cpv-tab" data-on={mode === "gallery"} onClick={() => setMode("gallery")}>
                <LayoutGrid size={13} /> All {versions.length} static ads
              </button>
            </>
          )}
          <button
            type="button"
            className="cpv-tab"
            data-on={versions.length === 0 || mode === "copy"}
            onClick={() => setMode("copy")}
          >
            <FileText size={13} /> Ad copy
          </button>
        </div>

        <div className="cpv-actions">
          {creative && (
            <Link href={`/content-studio/ads/${creative.id}`}>
              <Button variant="secondary" size="sm">
                <ExternalLink size={13} /> Edit static ads
              </Button>
            </Link>
          )}
          <Link href={creative ? `/marketing/ads/use/${creative.id}?campaignId=${campaignId}` : "/marketing/ads"}>
            <Button variant="ghost" size="sm">
              <ExternalLink size={13} /> {creative ? "Run these ads" : "Open Ads"}
            </Button>
          </Link>
          <CopyAssetButton text={copyPayload} label="Copy ad copy" />
        </div>
      </div>

      {actionError && (
        <div className="cpv-ad-banner cpv-ad-banner--error">
          <AlertCircle size={15} />
          <span>{actionError}</span>
        </div>
      )}

      {status === "writing" ? (
        <div className="cpv-ad-banner cpv-ad-banner--writing">
          <Loader2 size={16} className="cpv-spin" />
          <div className="cpv-ad-banner-copy">
            <strong>Generating {STATIC_ADS_PER_PRODUCT} dedicated static ads</strong>
            <span>
              {stage || "Writing 3 distinct ad angles and designing 4:5, 1:1 and 9:16 creatives."} This updates automatically when ready.
            </span>
          </div>
          {creative && (
            <Link href={`/content-studio/ads/${creative.id}`}>
              <Button variant="secondary" size="sm">
                View progress
              </Button>
            </Link>
          )}
        </div>
      ) : status === "failed" ? (
        <div className="cpv-ad-banner cpv-ad-banner--error">
          <AlertCircle size={16} />
          <div className="cpv-ad-banner-copy">
            <strong>Static ad generation stopped</strong>
            <span>{creativeError || "Something went wrong while designing these static ads."}</span>
          </div>
          <Button variant="secondary" size="sm" disabled={pending} onClick={triggerGenerate}>
            {pending ? <Loader2 size={13} className="cpv-spin" /> : <RefreshCw size={13} />} Try again
          </Button>
        </div>
      ) : versions.length === 0 ? (
        <div className="cpv-ad-banner">
          <Sparkles size={16} />
          <div className="cpv-ad-banner-copy">
            <strong>No dedicated static ad designs yet</strong>
            <span>
              Static ads are built separately from organic social posts — {STATIC_ADS_PER_PRODUCT} distinct angles in Feed (4:5), Square (1:1) and Stories (9:16).
            </span>
          </div>
          {hasDesignSystem ? (
            <Button variant="primary" size="sm" disabled={pending} onClick={triggerGenerate}>
              {pending ? <Loader2 size={13} className="cpv-spin" /> : <Sparkles size={13} />}
              Generate {STATIC_ADS_PER_PRODUCT} static ads
            </Button>
          ) : (
            <Link href="/settings/design">
              <Button variant="secondary" size="sm">
                Pick design direction
              </Button>
            </Link>
          )}
        </div>
      ) : null}

      {versions.length > 0 && mode === "preview" && previewAd && activeVersion ? (
        <div className="cpv-static-layout">
          <div className="cpv-static-versions" role="tablist" aria-label="Static ad versions">
            {versions.map((v, i) => {
              const thumb = v.images["4:5"] || v.images["1:1"];
              return (
                <button
                  key={v.designId}
                  type="button"
                  className="cpv-static-ver"
                  data-on={i === versionIdx}
                  onClick={() => setVersionIdx(i)}
                >
                  <span className="cpv-static-ver-thumb">
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb} alt={`Static ad version ${v.variant}`} />
                    ) : (
                      <span>{v.variant}</span>
                    )}
                  </span>
                  <span className="cpv-static-ver-meta">
                    <strong>Version {v.variant}</strong>
                    <span>{v.angle || v.hook || v.headline}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="cpv-ad-stage">
            <AdPreview ad={previewAd} platforms="both" />
          </div>
        </div>
      ) : versions.length > 0 && mode === "gallery" ? (
        <div className="cpv-static-gallery-wrap">
          <div className="cpv-tabs" role="tablist" aria-label="Static ad size">
            {(["4:5", "1:1", "9:16"] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                className="cpv-tab"
                data-on={gallerySize === sz}
                onClick={() => setGallerySize(sz)}
              >
                {sz === "4:5" ? "Feed (4:5)" : sz === "1:1" ? "Square (1:1)" : "Stories (9:16)"}
              </button>
            ))}
          </div>
          <div className="cpv-static-gallery">
            {versions.map((v) => {
              const src = v.images[gallerySize] || v.images["4:5"] || v.images["1:1"];
              return (
                <div key={v.designId} className="cpv-static-card">
                  <div className="cpv-static-card-img" data-ratio={gallerySize}>
                    {src ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={src} alt={`Version ${v.variant}: ${v.headline}`} />
                    ) : (
                      <span className="cpv-static-card-empty">Not rendered for {gallerySize}</span>
                    )}
                  </div>
                  <div className="cpv-static-card-body">
                    <div className="cpv-static-card-kicker">
                      Version {v.variant}
                      {v.angle ? ` · ${v.angle}` : ""}
                    </div>
                    <strong>{v.headline}</strong>
                    <p>{v.hook || v.primaryText.slice(0, 110)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : versions.length > 0 ? (
        <div className="cpv-scenes">
          {versions.map((v) => (
            <div key={v.designId} className="cpv-scene">
              <span className="cpv-scene-num">Version {v.variant}</span>
              <div className="cpv-scene-body">
                {v.angle && <div className="cpv-scene-dir">Angle: {v.angle}</div>}
                {v.hook && <strong>On image: {v.hook}</strong>}
                <strong>
                  Headline: {v.headline} · Button: {v.ctaLabel}
                </strong>
                <p style={{ whiteSpace: "pre-wrap" }}>{v.primaryText}</p>
              </div>
            </div>
          ))}
        </div>
      ) : ad.parsedVersions.length > 0 ? (
        <div className="cpv-scenes">
          {ad.parsedVersions.map((v, i) => (
            <div key={i} className="cpv-scene">
              <span className="cpv-scene-num">Ad {i + 1}</span>
              <div className="cpv-scene-body">
                {v.angle && <div className="cpv-scene-dir">Angle: {v.angle}</div>}
                {v.hook && <strong>On image: {v.hook}</strong>}
                <strong>
                  {v.headline} · {v.ctaLabel}
                </strong>
                <p style={{ whiteSpace: "pre-wrap" }}>{v.primaryText}</p>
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

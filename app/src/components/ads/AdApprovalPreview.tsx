"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { AdPreview, type PreviewAd } from "./builder/AdPreview";
import { CTA_LABEL } from "./ctaLabel";
import { PLATFORM_LABEL, platformsOf, usesCampaignBudget, type AdSpec, type CampaignSpec } from "@/lib/ads/spec";

type Brand = { pageName: string; instagramHandle: string | null; logoUrl: string | null };

/** The ads an approval card is about to save or add, with the context each runs in. */
function adsOf(name: string, input: Record<string, unknown>, money: (n: number) => string): Array<{ ad: AdSpec; where: string; objective: string | null; platforms: "both" | "facebook" | "instagram" }> {
  if (name === "draft_ad_campaign") {
    const spec = (input.spec ?? {}) as Partial<CampaignSpec>;
    const p = platformsOf(spec as CampaignSpec);
    const platforms = PLATFORM_LABEL[p];
    const shared = usesCampaignBudget(spec as CampaignSpec) ? `${money(Number(spec.campaignBudget))} a day, shared by the campaign` : null;
    return (spec.adSets ?? []).flatMap((set) => {
      const a = set.audience;
      const places = (a?.locations ?? []).map((l) => (l.kind === "country" ? l.name : `${l.name} + ${l.radiusKm} km`)).join(", ");
      const who = a?.genders?.length === 1 ? (a.genders[0] === "female" ? "Women" : "Men") : "Everyone";
      const where = [platforms, shared ?? (set.dailyBudget ? `${money(set.dailyBudget)} a day` : null), places || null, a ? `${who} ${a.ageMin}–${a.ageMax >= 65 ? "65+" : a.ageMax}` : null].filter(Boolean).join(" · ");
      return (set.ads ?? []).map((ad) => ({ ad, where, objective: spec.objective ?? null, platforms: p }));
    });
  }
  if (name === "add_ad_to_campaign" && input.ad) {
    return [{ ad: input.ad as AdSpec, where: `Ad set ${Number(input.adSetIndex ?? 0) + 1} of campaign #${String(input.campaignId ?? "?")}`, objective: null, platforms: "both" }];
  }
  if (name === "add_video_ad_to_ad_set") {
    // The texts and button come from the copied ad when the ad is made; only what Adonis gave is known here.
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const set = str(input.adSetName) ? `"${str(input.adSetName)}"` : `#${str(input.adSetId) || "?"}`;
    const from = str(input.copyFromAdName) ? `"${str(input.copyFromAdName)}"` : str(input.copyFromAdId) ? `#${str(input.copyFromAdId)}` : "";
    const ad: AdSpec = {
      name: str(input.name) || "Video ad",
      creative: {
        source: "library_video",
        videoAssetId: Number(input.videoAssetId),
        designId: 0,
        format: "single",
        primaryText: str(input.primaryText),
        headline: str(input.headline),
        description: str(input.description) || undefined,
        cta: (str(input.cta) || "LEARN_MORE") as AdSpec["creative"]["cta"],
        linkUrl: str(input.linkUrl) || undefined,
      },
    };
    return [{ ad, where: `Ad set ${set}${from ? `. Link, button and text copied from ${from}` : ""}`, objective: null, platforms: "both" }];
  }
  return [];
}

const hostOf = (url?: string) => {
  try {
    return url ? new URL(url).host.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/**
 * The ad itself inside Adonis's approval card: the same Facebook / Instagram
 * mock-up the ads builder shows, built from the plan Adonis wants to save, so
 * the operator approves what people will actually see.
 */
export function AdApprovalPreview({ name, input }: { name: string; input: Record<string, unknown> }) {
  const [data, setData] = useState<{ brand: Brand; designs: Record<number, string[]>; currency: string; socialPosts: number[]; versions: Record<number, { feed: string | null; tall: string | null }>; photos?: Record<number, string>; videos?: Record<number, string> } | null>(null);
  const currency = data?.currency ?? "EUR";
  const ads = useMemo(
    () => adsOf(name, input, (n) => new Intl.NumberFormat("en-IE", { style: "currency", currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n)),
    [name, input, currency],
  );
  const designIds = useMemo(() => [...new Set(ads.map((a) => Number(a.ad.creative?.designId)).filter((n) => n > 0))], [ads]);
  const designKey = designIds.join(",");
  // Library photos an ad uses as-is (creative.source "library").
  const photoKey = useMemo(
    () => [...new Set(ads.flatMap((a) => (a.ad.creative?.source === "library" ? (a.ad.creative.imageAssetIds ?? []).map(Number) : [])).filter((n) => n > 0))].join(","),
    [ads],
  );
  // Library videos an ad runs as uploaded (creative.source "library_video").
  const videoKey = useMemo(
    () => [...new Set(ads.map((a) => (a.ad.creative?.source === "library_video" ? Number(a.ad.creative.videoAssetId) : 0)).filter((n) => n > 0))].join(","),
    [ads],
  );
  const account = typeof input.adAccountId === "string" ? input.adAccountId : "";
  const [i, setI] = useState(0);

  useEffect(() => {
    if (!designKey && !photoKey && !videoKey && name !== "draft_ad_campaign" && name !== "add_ad_to_campaign") return;
    let live = true;
    fetch(`/api/ads/preview?designs=${designKey}&photos=${photoKey}&videos=${videoKey}&account=${encodeURIComponent(account)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [designKey, photoKey, videoKey, account, name]);

  if (!ads.length) return null;
  const cur = ads[Math.min(i, ads.length - 1)];
  const c = cur.ad.creative;
  const fromLibrary = c?.source === "library";
  const isVideo = c?.source === "library_video";
  const video = isVideo ? data?.videos?.[Number(c?.videoAssetId)] ?? null : null;
  const images = isVideo
    ? []
    : fromLibrary
      ? (c?.imageAssetIds ?? []).map((id) => data?.photos?.[Number(id)]).filter((u): u is string => Boolean(u))
      : (data?.designs[Number(c?.designId)] ?? []);
  // A Content Studio ad version: the 4:5 feed image in feeds and the 9:16 one in
  // Stories and Reels, as the campaign will run it. A design shows its slides.
  const version = fromLibrary || isVideo ? undefined : data?.versions[Number(c?.designId)];
  const shown = version?.feed ? [version.feed] : fromLibrary ? images : c?.format === "single" ? images.slice(0, 1) : images;
  const preview: PreviewAd = {
    pageName: data?.brand.pageName ?? "Your Page",
    instagramHandle: data?.brand.instagramHandle ?? null,
    logoUrl: data?.brand.logoUrl ?? null,
    primaryText: c?.primaryText ?? "",
    headline: c?.headline ?? "",
    description: c?.description,
    ctaLabel: cur.objective === "messages" ? "Send message" : CTA_LABEL[c?.cta ?? "LEARN_MORE"] ?? "Learn more",
    images: shown,
    video,
    linkHost: cur.objective === "leads" || cur.objective === "messages" ? null : hostOf(c?.linkUrl),
    story: version?.tall ? { kind: "image", url: version.tall } : null,
  };

  return (
    <div className="aap">
      <div className="aap-head">
        <span>
          {ads.length > 1 ? `Ad ${i + 1} of ${ads.length}: ` : ""}
          {cur.ad.name}
        </span>
        {ads.length > 1 && (
          <span className="aap-nav">
            <button type="button" onClick={() => setI((i + ads.length - 1) % ads.length)} aria-label="Previous ad">
              <ChevronLeft size={15} />
            </button>
            <button type="button" onClick={() => setI((i + 1) % ads.length)} aria-label="Next ad">
              <ChevronRight size={15} />
            </button>
          </span>
        )}
      </div>
      <div className="aap-where">{cur.where}</div>
      <div className="aap-mock">{data ? <AdPreview ad={preview} platforms={cur.platforms} /> : <div className="aap-loading">Loading the ad…</div>}</div>
      {data && isVideo && !video && <div className="aap-warn">That video is no longer in your library. Attach it again, or the ad can&apos;t launch.</div>}
      {data && !isVideo && images.length === 0 && (
        <div className="aap-warn">
          {fromLibrary ? "That photo is no longer in your library. Pick another, or the ad can't launch." : "This design has no images yet. Generate it in Content Studio first, or the ad can't launch."}
        </div>
      )}
      {data && images.length > 0 && data.socialPosts.includes(Number(c?.designId)) && (
        <div className="aap-warn">
          This picture was made as a social post, not an ad, so its words can be wrong for an ad (for example &ldquo;link in bio&rdquo;). Ask Adonis to make a new ad instead.
        </div>
      )}
    </div>
  );
}

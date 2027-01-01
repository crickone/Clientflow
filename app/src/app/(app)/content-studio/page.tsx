import { getCurrentMembership } from "@/lib/auth";
import { listRecentWork, type ContentKind } from "@/lib/content-studio/recentWork";
import { listLibraryAssets } from "@/lib/image/library";
import { parsePhotoAssetIds } from "@/lib/image/photoAssetIds";
import { getBrandFontIds } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getChromeLogoSrc } from "@/lib/branding";
import { ContentStudioHome } from "@/components/content-studio/ContentStudioHome";
import { getDesignSystem } from "@/lib/design/system";

export const dynamic = "force-dynamic";

const VALID_TYPES = new Set<ContentKind>(["video", "image", "blog", "ad"]);

export default async function ContentStudioIndex(props: {
  searchParams?: Promise<{ type?: string }>;
}) {
  const sp = await props.searchParams;
  const isAdmin = getCurrentMembership()?.role === "admin";
  const initialFilter =
    sp?.type && VALID_TYPES.has(sp.type as ContentKind)
      ? (sp.type as ContentKind)
      : "all";
  const items = listRecentWork({ isAdmin });

  // Trim the library payload to only assets referenced by visible carousel cover slides
  // instead of shipping hundreds of unused media rows in the RSC payload.
  const referencedAssetIds = new Set<number>();
  for (const item of items) {
    const slide = item.firstSlide;
    if (!slide) continue;
    if (slide.backgroundAssetId != null) referencedAssetIds.add(slide.backgroundAssetId);
    for (const id of parsePhotoAssetIds(slide.photoAssetIds, slide.backgroundAssetId)) {
      if (id != null) referencedAssetIds.add(id);
    }
  }
  const library = referencedAssetIds.size > 0
    ? listLibraryAssets().filter((a) => referencedAssetIds.has(a.id))
    : [];

  const brandFonts = getBrandFontIds();
  const bp = getBusinessProfile();
  return (
    <ContentStudioHome
      initialItems={items}
      library={library}
      initialFilter={initialFilter}
      brand={{
        businessName: bp.businessName,
        website: bp.website,
        location: bp.location,
        phone: bp.phone,
      }}
      defaultHeadingFontId={brandFonts.heading}
      defaultBodyFontId={brandFonts.body}
      logoUrl={getChromeLogoSrc()}
      designSystem={getDesignSystem()}
    />
  );
}

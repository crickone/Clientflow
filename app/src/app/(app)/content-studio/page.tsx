import { getCurrentMembership } from "@/lib/auth";
import { listRecentWork, countByKind, type ContentKind } from "@/lib/content-studio/recentWork";
import { listLibraryAssets } from "@/lib/image/library";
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
  const counts = countByKind(items);
  const library = listLibraryAssets();
  const brandFonts = getBrandFontIds();
  const bp = getBusinessProfile();
  return (
    <ContentStudioHome
      items={items}
      counts={counts}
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

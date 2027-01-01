import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/PageHeader";
import { MediaManager, type MediaItem } from "@/components/cms/MediaManager";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { listLibraryAssets, libraryUrl } from "@/lib/cms/library";
import { getSiteBySlug } from "@/lib/cms/sites";
import { listMedia, mediaUrl } from "@/lib/cms/media";

export const dynamic = "force-dynamic";

export default async function SiteMediaPage(
  props: {
    params: Promise<{ siteSlug: string }>;
  }
) {
  const params = await props.params;
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;
  const site = await getSiteBySlug(params.siteSlug);
  if (!site) notFound();

  // Primary website media library (cms_library_assets) — the exact pool used by
  // Visual Studio's MediaDrawer and the Blog ImagePicker.
  const libraryItems: MediaItem[] = listLibraryAssets(tenantId).map((a) => ({
    id: a.id,
    url: libraryUrl(a.id),
    originalName: a.originalName,
    alt: a.alt ?? "",
    mimeType: a.mimeType,
    source: "library",
  }));

  // Legacy per-site media_assets rows (referenced by numeric ID in raw PageEditor).
  const legacyItems: MediaItem[] = listMedia(site.id).map((m) => ({
    id: m.id,
    url: mediaUrl(site.slug, m.id),
    originalName: m.originalName,
    alt: m.alt ?? "",
    mimeType: m.mimeType,
    source: "legacy",
  }));

  return (
    <div className="app-page">
      <PageHeader
        eyebrow={`Website · ${site.name}`}
        title="Media library"
        subtitle="Images uploaded here appear immediately in the Visual Studio media drawer and website blog editor."
        actions={
          <Link
            href="/content-studio/library"
            style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
          >
            Content Studio media
          </Link>
        }
      />
      <MediaManager siteSlug={site.slug} items={libraryItems} legacyItems={legacyItems} />
    </div>
  );
}

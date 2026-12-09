import Link from "next/link";

import { PageHeader } from "@/components/layout/PageHeader";
import { getCurrentMembership } from "@/lib/auth";
import { listSites } from "@/lib/cms/sites";
import { listLibraryAssets, listLibraryFolders } from "@/lib/image/library";
import { LibraryManager } from "@/components/content-studio/LibraryManager";

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  const assets = listLibraryAssets();
  const folders = listLibraryFolders();
  const isAdmin = getCurrentMembership()?.role === "admin";
  const primarySite = isAdmin ? (await listSites())[0] ?? null : null;
  return (
    <>
      <PageHeader
        eyebrow="Media"
        title="Content Studio library"
        subtitle="Photos, videos, and files organised into folders for social posts, email blasts, ads, and reels."
        actions={
          primarySite ? (
            <Link
              href={`/cms/${primarySite.slug}/media`}
              style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
            >
              Website media library
            </Link>
          ) : undefined
        }
      />
      <LibraryManager initialAssets={assets} initialFolders={folders} />
    </>
  );
}

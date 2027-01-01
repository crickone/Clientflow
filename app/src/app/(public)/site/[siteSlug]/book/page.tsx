import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";

import { PublicBookingWidget, type PublicBookTherapy } from "@/components/booking/PublicBookingWidget";
import { groupTreatments } from "@/lib/booking/treatmentGroups";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { resolvePublicSite, siteUrl } from "@/lib/cms/resolveHost";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { CHROME_CONTENT_CSS, getSiteChrome } from "@/lib/cms/siteChrome";
import { SiteBeacon } from "@/components/cms/SiteBeacon";
import { SiteTracking } from "@/components/cms/SiteTracking";
import { resolvePageContext, siteVerificationMeta } from "@/lib/cms/render";
import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { getSchedulingMode, getThemeForTenant } from "@/lib/settings";
import { hasAppointments } from "@/lib/scheduling/mode";

import PublicSitePage, { generateMetadata as pageMetadata } from "../[...slug]/page";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ siteSlug: string }>;
  searchParams: Promise<{ site?: string; embed?: string; therapy?: string }>;
};

const PATH = ["book"];

function ownsBookPage(siteSlug: string, site?: string): boolean {
  const pc = resolvePageContext({ siteSlug, slug: PATH }, { site });
  return Boolean(pc && pc.template);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const host = siteRequestHost();
  const resolved = resolvePublicSite({ host, siteParam: searchParams.site ?? params.siteSlug });
  if (!resolved) return { title: "Not found" };

  const hasDirectBooking = runWithTenant(resolved.tenantId, () => hasAppointments(getSchedulingMode()));
  if (!hasDirectBooking) {
    if (ownsBookPage(params.siteSlug, searchParams.site)) {
      return pageMetadata({
        params: Promise.resolve({ siteSlug: params.siteSlug, slug: PATH }),
        searchParams: Promise.resolve({ site: searchParams.site }),
      });
    }
    return { title: "Not found" };
  }

  const profile = getBusinessProfileForTenant(resolved.tenantId);
  const title = `Book Online | ${profile.businessName || resolved.site.name}`;
  const description = `Book your appointment directly online at ${profile.businessName || resolved.site.name}. Live room and therapist availability with zero booking fees.`;
  const canonical = siteUrl(resolved, "/book", host);

  return {
    title,
    description,
    alternates: { canonical },
    verification: siteVerificationMeta(resolved.site),
    openGraph: { title, description, url: canonical, siteName: resolved.site.name, type: "website" },
    robots: searchParams.embed === "1" ? { index: false, follow: false } : { index: true, follow: true },
  };
}

export default async function PublicClinicBookPage(props: Props) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const host = siteRequestHost();
  const resolved = resolvePublicSite({ host, siteParam: searchParams.site ?? params.siteSlug });
  if (!resolved) notFound();

  const hasDirectBooking = runWithTenant(resolved.tenantId, () => hasAppointments(getSchedulingMode()));
  if (!hasDirectBooking) {
    if (ownsBookPage(params.siteSlug, searchParams.site)) {
      return PublicSitePage({
        params: Promise.resolve({ siteSlug: params.siteSlug, slug: PATH }),
        searchParams: Promise.resolve({ site: searchParams.site }),
      });
    }
    notFound();
  }

  const profile = getBusinessProfileForTenant(resolved.tenantId);
  const theme = getThemeForTenant(resolved.tenantId);
  const therapyRows: PublicBookTherapy[] = runWithTenant(resolved.tenantId, () => {
    const raw = db
      .select({
        id: therapies.id,
        name: therapies.name,
        defaultDurationMinutes: therapies.defaultDurationMinutes,
        defaultPriceEur: therapies.defaultPriceEur,
        description: therapies.description,
      })
      .from(therapies)
      .where(eq(therapies.isActive, true))
      .orderBy(asc(therapies.id))
      .all();
    return groupTreatments(raw).flatMap((g) =>
      g.families.flatMap((f) =>
        f.options.map((t) => ({
          id: t.id,
          name: t.name,
          group: g.name,
          durationMinutes: t.defaultDurationMinutes,
          priceEur: t.defaultPriceEur,
          description: t.description ? t.description.replace(/[—–]/g, "·") : null,
        })),
      ),
    );
  });

  const initialTherapyId = searchParams.therapy ? Number(searchParams.therapy) : undefined;
  const isEmbed = searchParams.embed === "1";

  const widget = (
    <PublicBookingWidget
      siteSlug={resolved.site.slug}
      businessName={profile.businessName || resolved.site.name}
      location={profile.location || null}
      phone={profile.phone || null}
      accentHex={theme.accent || "#111827"}
      therapies={therapyRows}
      initialTherapyId={Number.isFinite(initialTherapyId) ? initialTherapyId : undefined}
    />
  );

  if (isEmbed) {
    return <main style={{ minHeight: "100vh", background: "#ffffff" }}>{widget}</main>;
  }

  const chrome = getSiteChrome(
    resolved.db,
    resolved.site.id,
    resolved.resolvedVia === "host" ? resolved.site.slug : null,
  );
  return (
    <>
      <SiteTracking
        siteSlug={resolved.site.slug}
        pixelId={resolved.site.metaPixelId}
        googleTagId={resolved.site.googleTagId}
      />
      <SiteBeacon />
      {chrome.head && <div dangerouslySetInnerHTML={{ __html: chrome.head }} />}
      <style dangerouslySetInnerHTML={{ __html: CHROME_CONTENT_CSS }} />
      {chrome.header && <div dangerouslySetInnerHTML={{ __html: chrome.header }} />}
      <main style={{ minHeight: "70vh", paddingTop: 24, paddingBottom: 48 }}>{widget}</main>
      {chrome.footer && <div dangerouslySetInnerHTML={{ __html: chrome.footer }} />}
      {chrome.tail && <div dangerouslySetInnerHTML={{ __html: chrome.tail }} />}
    </>
  );
}

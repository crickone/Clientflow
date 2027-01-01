import Link from "next/link";

import { PageHeader } from "@/components/layout/PageHeader";
import { requireAdminPage } from "@/lib/auth";
import { getBrandingLogoFilename, getBrandFontIds, getBrandImageStyle, getTheme } from "@/lib/settings";
import { resolveLogoPath } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { defaultImageStyle } from "@/lib/ai/image/prompt";
import { BrandingForm } from "@/components/settings/BrandingForm";

export const dynamic = "force-dynamic";

export default async function BrandingSettingsPage() {
  await requireAdminPage();
  const filename = getBrandingLogoFilename();
  const hasLogo = filename !== null && resolveLogoPath() !== null;
  const brandFonts = getBrandFontIds();
  const accentColor = getTheme().accent;
  const imageStyle = getBrandImageStyle() ?? "";
  const imageStyleDefault = defaultImageStyle(getBusinessProfile());

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Settings"
        title="Branding"
        subtitle="Your business logo, content fonts, and the AI image style used for AI-generated post imagery."
        actions={
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
            <Link href="/settings/design" style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}>
              Design direction
            </Link>
            <Link href="/my-app" style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}>
              Brand accent & Client app
            </Link>
          </div>
        }
      />
      <BrandingForm
        hasLogo={hasLogo}
        filename={filename ?? null}
        accentColor={accentColor}
        headingFontId={brandFonts.heading}
        bodyFontId={brandFonts.body}
        imageStyle={imageStyle}
        imageStyleDefault={imageStyleDefault}
      />
    </div>
  );
}

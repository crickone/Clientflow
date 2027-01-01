import { PageHeader } from "@/components/layout/PageHeader";
import { ClientAppThemeStudio } from "@/components/clientapp/ClientAppThemeStudio";
import { STUDIO_FONT_VARS } from "@/app/studioFonts";
import { requireUser } from "@/lib/auth";
import { getChromeLogoSrc } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getBrandDirectionAppPalette, getTheme, getVenueType } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function MyAppPage() {
  const user = await requireUser();
  const theme = getTheme();
  const business = getBusinessProfile();
  const venueType = getVenueType();
  const logoSrc = getChromeLogoSrc();
  const brandDirection = getBrandDirectionAppPalette();

  return (
    <div className={`app-page ${STUDIO_FONT_VARS}`} style={{ maxWidth: 1080 }}>
      <PageHeader
        eyebrow="Client app"
        title="Your client app"
        subtitle="Customise the colours, display font, body font, corner style and logo for your branded member app."
      />
      <ClientAppThemeStudio
        initialTheme={theme}
        canEdit={user.role === "admin"}
        businessName={business.businessName}
        venueType={venueType}
        initialLogoSrc={logoSrc}
        brandDirection={brandDirection}
      />
    </div>
  );
}

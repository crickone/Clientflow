import { PageHeader } from "@/components/layout/PageHeader";
import { ClientAppThemeStudio } from "@/components/clientapp/ClientAppThemeStudio";
import { requireUser } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getTheme } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function MyAppPage() {
  const user = await requireUser();
  const theme = getTheme();
  const business = getBusinessProfile();

  return (
    <div className="app-page" style={{ maxWidth: 1040 }}>
      <PageHeader
        eyebrow="Client app"
        title="Your client app"
        subtitle="A branded mobile app where your members book sessions, log training and nutrition, sync wearables and track real progress."
      />
      <ClientAppThemeStudio
        initialTheme={theme}
        canEdit={user.role === "admin"}
        businessName={business.businessName}
      />
    </div>
  );
}

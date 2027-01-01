import { getChromeLogoSrcForTenant } from "@/lib/branding";
import { inspectRebookToken } from "@/lib/classes/missedRecovery";
import { getThemeForTenant } from "@/lib/settings";
import { DEFAULT_HEADING_FONT, themeCss } from "@/lib/theme";
import { ClientResetMessage } from "@/components/clientapp/ClientResetForm";
import { OneTapRebookCard } from "@/components/clientapp/OneTapRebookCard";

export const dynamic = "force-dynamic";

export default async function ClientOneTapRebookPage(props: {
  searchParams: Promise<{ token?: string }>;
}) {
  const searchParams = await props.searchParams;
  const token = (searchParams.token ?? "").trim();

  if (!token) {
    return (
      <ClientResetMessage
        logoSrc={null}
        businessName=""
        title="Link missing"
        body="This rebook link is incomplete. Open your timetable in the app to book a class."
      />
    );
  }

  const view = inspectRebookToken(token);
  if (view.status === "invalid") {
    return (
      <ClientResetMessage
        logoSrc={null}
        businessName=""
        title="Link expired"
        body="This 1-tap rebook link has expired or the class is no longer scheduled. Open the app to pick another time."
      />
    );
  }

  const logoSrc = getChromeLogoSrcForTenant(view.tenantId);
  const theme = themeCss({ ...getThemeForTenant(view.tenantId), headingFont: DEFAULT_HEADING_FONT });

  return (
    <>
      <style id="rebook-tenant-theme" dangerouslySetInnerHTML={{ __html: theme }} />
      <OneTapRebookCard
        token={token}
        logoSrc={logoSrc}
        businessName={view.businessName}
        firstName={view.firstName}
        status={view.status}
        sessionName={view.sessionName}
        date={view.date}
        startTime={view.startTime}
        endTime={view.endTime}
        instructor={view.instructor}
        spotsLeft={view.spotsLeft}
      />
    </>
  );
}

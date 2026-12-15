import { getChromeLogoSrc, getChromeLogoSrcForTenant } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { resolveCurrentTenant } from "@/lib/db/tenant";
import { verifyClientResetToken } from "@/lib/clientapp/identity";
import { getThemeForTenant } from "@/lib/settings";
import { DEFAULT_HEADING_FONT, themeCss } from "@/lib/theme";
import { ClientResetForm, ClientResetMessage } from "@/components/clientapp/ClientResetForm";

export const dynamic = "force-dynamic";

export default async function ClientResetPage(
  props: {
    searchParams: Promise<{ token?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const token = (searchParams.token ?? "").trim();
  // Pre-session page: tenant resolution is fail-closed, so there is usually no
  // tenant to brand for here. The valid-token branch below still shows the
  // link's own business name (resolved from the token, not the session).
  const tenant = resolveCurrentTenant();
  const logoSrc = tenant ? getChromeLogoSrc() : null;
  const businessName = tenant ? getBusinessProfile().businessName : "";

  if (!token) {
    return (
      <ClientResetMessage
        logoSrc={logoSrc}
        businessName={businessName}
        title="Invalid link"
        body="This link is missing its token. Request a new password reset from the sign-in screen."
      />
    );
  }

  const view = verifyClientResetToken(token);
  if (view.status === "valid") {
    // The link resolves the tenant + business itself, so show that business's
    // name, logo, and colours rather than whatever the current host resolves to.
    const tokenLogo = getChromeLogoSrcForTenant(view.tenantId);
    const tokenTheme = themeCss({ ...getThemeForTenant(view.tenantId), headingFont: DEFAULT_HEADING_FONT });
    return (
      <>
        <style id="reset-tenant-theme" dangerouslySetInnerHTML={{ __html: tokenTheme }} />
        <ClientResetForm
          logoSrc={tokenLogo}
          businessName={view.businessName}
          token={token}
          email={view.email}
        />
      </>
    );
  }

  const messages: Record<"expired" | "used" | "invalid", { title: string; body: string }> = {
    expired: {
      title: "Link expired",
      body: "This link has expired. Request a new one from the sign-in screen.",
    },
    used: {
      title: "Already used",
      body: "This link has already been used. Sign in with your new password, or request another reset.",
    },
    invalid: {
      title: "Invalid link",
      body: "We couldn't find this link. It may have been superseded by a newer one — request a fresh reset.",
    },
  };
  const msg = messages[view.status];
  return (
    <ClientResetMessage
      logoSrc={logoSrc}
      businessName={businessName}
      title={msg.title}
      body={msg.body}
    />
  );
}

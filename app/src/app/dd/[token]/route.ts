import { NextResponse, type NextRequest } from "next/server";

import { getTenantById } from "@/lib/db/tenant";
import {
  finalizeDirectDebitMandate,
  readDirectDebitSetupToken,
  startDirectDebitSetupFlow,
} from "@/lib/gocardless/memberships";
import {
  deriveRequestOrigin,
  loadTenantStatusPageBranding,
  renderBillingStatusPage,
} from "@/lib/memberships/setupStatusPage";

export const dynamic = "force-dynamic";

function invalidLinkPage(): NextResponse {
  return renderBillingStatusPage({
    status: 400,
    title: "Link expired",
    heading: "This Direct Debit link has expired",
    body: "The link is invalid or no longer active. Please contact your venue for a fresh Direct Debit setup link.",
  });
}

/**
 * Public self-authorizing Direct Debit setup route (`/dd/<token>`).
 * - Default visit: creates a GoCardless Billing Request + Flow and redirects
 *   the member to GoCardless's hosted IBAN / Sort Code mandate page.
 * - `?done=1`: verifies mandate fulfilment, attaches the recurring Subscription
 *   anchored to `nextBillingDate` (zero double-billing), and confirms setup.
 * - `?cancelled=1`: offers a one-tap retry back into GoCardless.
 */
export async function GET(
  req: NextRequest,
  props: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await props.params;
  const claim = readDirectDebitSetupToken(token);
  if (!claim) return invalidLinkPage();

  const tenant = getTenantById(claim.tenantId);
  if (!tenant || !tenant.isActive) return invalidLinkPage();

  const { businessName, accent } = loadTenantStatusPageBranding(claim.tenantId, tenant.name);
  const origin = deriveRequestOrigin(req);
  const selfUrl = `${origin}/dd/${encodeURIComponent(token)}`;
  const appUrl = `${origin}/app/membership`;
  const sp = req.nextUrl.searchParams;

  if (sp.get("cancelled") === "1") {
    return renderBillingStatusPage({
      status: 200,
      title: "Direct Debit paused",
      businessName,
      accent,
      heading: "Direct Debit setup was paused",
      body: "No bank mandate was created and nothing was charged. You can resume Direct Debit setup whenever you are ready.",
      primaryCta: { label: "Resume Direct Debit setup", href: selfUrl },
      secondaryCta: { label: "Open member app", href: appUrl },
    });
  }

  if (sp.get("done") === "1") {
    const done = await finalizeDirectDebitMandate(claim.tenantId, claim.clientMembershipId);
    if (!done.ok) {
      return renderBillingStatusPage({
        status: 200,
        title: "Almost done",
        businessName,
        accent,
        heading: "Finishing your Direct Debit",
        body: done.error,
        primaryCta: { label: "Check status again", href: `${selfUrl}?done=1` },
        secondaryCta: { label: "Open member app", href: appUrl },
      });
    }
    const scheduleNote = done.nextBillingDate
      ? ` Your next automatic Direct Debit collection stays scheduled for ${done.nextBillingDate}, so you are never double-billed.`
      : " Your automatic Direct Debit renewals are now active.";
    return renderBillingStatusPage({
      status: 200,
      title: "Direct Debit confirmed",
      businessName,
      accent,
      heading: "Direct Debit is all set",
      body: `Your Direct Debit mandate for ${done.membershipName} is authorised via GoCardless.${scheduleNote}`,
      primaryCta: { label: "Open member app", href: appUrl },
    });
  }

  const started = await startDirectDebitSetupFlow(claim.tenantId, claim.clientMembershipId, {
    redirectUri: `${selfUrl}?done=1`,
    exitUri: `${selfUrl}?cancelled=1`,
  });

  if (!started.ok) {
    if (started.code === "already_active" || started.code === "already_billed_on_other_rail") {
      return renderBillingStatusPage({
        status: 200,
        title: "Automatic renewals already active",
        businessName,
        accent,
        heading:
          started.code === "already_active"
            ? "Your Direct Debit is already set up"
            : "Card renewals already active",
        body:
          started.code === "already_active"
            ? "Automatic Direct Debit renewals are already active on your membership. You do not need to do anything else."
            : "Automatic card renewals are already active on your membership, so you do not need to set up Direct Debit.",
        primaryCta: { label: "Open member app", href: appUrl },
      });
    }
    return renderBillingStatusPage({
      status: started.code === "not_found" ? 404 : started.code === "gocardless_error" ? 502 : 400,
      title: "Unable to start Direct Debit",
      businessName,
      accent,
      heading: "We could not open Direct Debit setup",
      body: started.error,
      secondaryCta: { label: "Open member app", href: appUrl },
    });
  }

  return NextResponse.redirect(started.authorisationUrl);
}

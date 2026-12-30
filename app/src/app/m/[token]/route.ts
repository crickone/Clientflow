import { NextResponse, type NextRequest } from "next/server";

import { getTenantById } from "@/lib/db/tenant";
import {
  deriveRequestOrigin,
  loadTenantStatusPageBranding,
  renderBillingStatusPage,
} from "@/lib/memberships/setupStatusPage";
import {
  createMembershipSwitchCheckout,
  readMembershipSwitchToken,
} from "@/lib/stripe/memberships";

export const dynamic = "force-dynamic";

function invalidLinkPage(): NextResponse {
  return renderBillingStatusPage({
    status: 400,
    title: "Link expired",
    heading: "This card-setup link has expired",
    body: "The link is invalid or no longer active. Please contact your gym for a fresh card-setup link.",
  });
}

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await props.params;
  const claim = readMembershipSwitchToken(token);
  if (!claim) return invalidLinkPage();

  const tenant = getTenantById(claim.tenantId);
  if (!tenant || !tenant.isActive) return invalidLinkPage();

  const { businessName, accent } = loadTenantStatusPageBranding(claim.tenantId, tenant.name);
  const origin = deriveRequestOrigin(req);
  const cleanToken = encodeURIComponent(token);

  if (req.nextUrl.searchParams.get("done") === "1") {
    return renderBillingStatusPage({
      status: 200,
      title: "Card saved",
      businessName,
      accent,
      heading: "Card saved",
      body: "Your membership renewals are now set up. No payment was taken today, and your next renewal stays on your existing schedule.",
      primaryCta: { label: "Open my membership", href: `${origin}/app/membership` },
    });
  }

  if (req.nextUrl.searchParams.get("cancelled") === "1") {
    return renderBillingStatusPage({
      status: 200,
      title: "Card setup cancelled",
      businessName,
      accent,
      heading: "Card setup was not completed",
      body: "No card was saved and no charge was made. You can finish confirming your card whenever you are ready.",
      primaryCta: { label: "Try again", href: `${origin}/m/${cleanToken}` },
      secondaryCta: { label: "Back to member app", href: `${origin}/app/membership` },
    });
  }

  const res = await createMembershipSwitchCheckout(claim.tenantId, claim.clientMembershipId, {
    successUrl: `${origin}/m/${cleanToken}?done=1`,
    cancelUrl: `${origin}/m/${cleanToken}?cancelled=1`,
  });

  if (res.ok) {
    return NextResponse.redirect(res.url, 303);
  }

  if (res.code === "already_migrated" || res.code === "already_billed_on_other_rail") {
    return renderBillingStatusPage({
      status: 200,
      title: "Automatic renewals already active",
      businessName,
      accent,
      heading: res.code === "already_migrated" ? "Card already on file" : "Direct Debit already active",
      body:
        res.code === "already_migrated"
          ? "Your card is already on file for automatic renewals."
          : "Your membership is already set up on automatic Direct Debit renewals, so you do not need to add a card.",
      primaryCta: { label: "Open my membership", href: `${origin}/app/membership` },
    });
  }

  const status = res.code === "not_found" ? 404 : res.code === "stripe_error" ? 502 : 400;
  return renderBillingStatusPage({
    status,
    title: "Card setup unavailable",
    businessName,
    accent,
    heading: "Unable to open card setup",
    body: res.error,
    secondaryCta: { label: "Back to member app", href: `${origin}/app/membership` },
  });
}

import "server-only";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getDesignSystemForTenant } from "@/lib/design/system";
import { escapeHtml, renderEmailShell, textToParagraphs } from "@/lib/email";
import { emailBrandForTenant } from "@/lib/emailBrand";
import { getThemeForTenant } from "@/lib/settings";
import {
  renderDesignedEmail,
  renderDesignedEmailText,
  resolveEmailPalette,
  type EmailDesign,
} from "./emailDesignModel";
import { emailMediaUrl } from "./emailMediaToken";

export interface CompileCampaignEmailArgs {
  tenantId: number;
  /** Public app origin (e.g. "https://app.adonisagent.ie") for delivered sends, or null for relative in-app preview URLs. */
  baseUrl: string | null;
  subject: string;
  preheader?: string | null;
  /** Plain-text fallback body stored on email_campaigns.body_html. */
  plainBody: string;
  /** Optional saved Editorial Email Studio design. When null, compiles the classic plain-text shell. */
  design: EmailDesign | null;
  unsubscribeUrl: string;
}

/**
 * Single shared email compiler used by BOTH real outbound delivery (send.ts)
 * and in-app Desktop/Mobile previews (Broadcasts + Campaign Kits + Calendar),
 * so what the admin sees in preview is identical to what hits the inbox.
 */
export function compileCampaignEmail(args: CompileCampaignEmailArgs): {
  html: string;
  text: string;
  isDesigned: boolean;
} {
  const profile = getBusinessProfileForTenant(args.tenantId);
  const businessName = profile.businessName || "Your studio";
  const theme = getThemeForTenant(args.tenantId);

  if (args.design) {
    const ds = getDesignSystemForTenant(args.tenantId);
    const brand = emailBrandForTenant(args.tenantId);
    const palette = resolveEmailPalette(ds, brand.accent || theme.accent);
    const logoUrl =
      args.baseUrl == null && brand.logoUrl
        ? brand.logoUrl.replace(/^https?:\/\/[^/]+/, "")
        : brand.logoUrl;
    const ctx = {
      businessName,
      preheader: args.preheader,
      palette,
      logoUrl,
      contactLine: brand.contactLine || [businessName, profile.location].filter(Boolean).join(" · "),
      unsubscribeUrl: args.unsubscribeUrl,
      resolveAssetUrl: (assetId: number, width: 1200 | 640, graded: boolean) =>
        emailMediaUrl(args.baseUrl, { tenantId: args.tenantId, assetId, width, graded }),
    };
    return {
      html: renderDesignedEmail(args.design, ctx),
      text: renderDesignedEmailText(args.design, ctx),
      isDesigned: true,
    };
  }

  const bodyHtml =
    textToParagraphs(args.plainBody) +
    `<p style="margin:20px 0 0;font-size:12px;color:#9ca3af;">` +
    `Don't want to receive these emails? <a href="${escapeHtml(args.unsubscribeUrl)}" style="color:#9ca3af;">Unsubscribe</a>.` +
    `</p>`;
  const footer =
    `${escapeHtml(businessName)}` +
    `${profile.location ? ` — ${escapeHtml(profile.location)}` : ""}` +
    `<br/><a href="${escapeHtml(args.unsubscribeUrl)}" style="color:#9ca3af;">Unsubscribe from these emails</a>`;
  const html = renderEmailShell({
    businessName,
    accent: theme.accent,
    bodyHtml,
    footer,
  });
  const text =
    `${args.plainBody}\n\n` +
    `${businessName}${profile.location ? ` — ${profile.location}` : ""}\n` +
    `Unsubscribe: ${args.unsubscribeUrl}`;
  return { html, text, isDesigned: false };
}

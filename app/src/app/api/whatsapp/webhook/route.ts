import { NextResponse, type NextRequest } from "next/server";

import { runWithTenant } from "@/lib/db/tenant";
import { listTenants } from "@/lib/tenants";
import { getWhatsAppConfig, isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import { getWhatsAppBridge, isWhatsAppConfigured } from "@/lib/whatsapp";
import { phoneSentFromWebhook } from "@/lib/whatsapp/historyModel";
import { deliveryUpdated, messageArrived } from "@/lib/chat";

export const dynamic = "force-dynamic";

/**
 * Inbound + delivery-status webhook from the WhatsApp bridge provider. Public
 * (in middleware) but secret-verified here. Always 200 on a verified call so the
 * provider doesn't retry on our no-ops; 401 only for an unverified caller.
 * It only parses: what a message means (whose it is, the lead card, STOP,
 * notify, triage) is Chat messages (lib/chat).
 *
 * TENANCY: this is a PUBLIC server-to-server callback (no session cookie), so it
 * must NOT touch the request-scoped `db` proxy directly — that silently falls
 * back to the default tenant. Unlike the inbound-leads webhook (now per-tenant
 * API-keyed), the WhatsApp bridge is a SINGLE GLOBAL instance by design: its
 * credentials live in one tenant's settings (see lib/whatsapp/config.ts —
 * "single instance for now; per-tenant in the tenancy phase"), the provider
 * calls ONE webhook URL with ONE shared secret, and the inbound payload carries
 * no tenant identifier to route on. So we bind the whole handler EXPLICITLY via
 * runWithTenant to the one active tenant that holds a WhatsApp token — the
 * tenant that connected the bridge is the tenant its messages belong to. This
 * used to be hardcoded to the original tenant's slug, which kept routing the
 * clinic's WhatsApp into a retired account after the business moved tenants.
 * Every `db` access below — and the fire-and-forget triage it spawns — then
 * resolves to that one tenant deterministically.
 *
 * TODO(per-tenant WhatsApp): when the bridge becomes per-tenant, resolve the
 * owning tenant from the inbound channel/number → tenant mapping here (e.g. a
 * control-plane whatsapp_channels table) instead of the single configured one.
 */
function whatsAppTenant(slug: string | null) {
  // Per business: the webhook address carries the business (?t=<slug>), so
  // each gym's WhatsApp lands in its own account. Without it, the old single
  // connection: the one business holding a WhatsApp token.
  if (slug) {
    const t = listTenants().find((x) => x.slug === slug && x.isActive !== false);
    if (!t) return undefined;
    // The token is stored sealed (tokenEnc) since 2026-10-22; read it through
    // the config module, never the raw settings row.
    return isWhatsAppConfiguredForTenant(t.id) ? t : undefined;
  }
  return listTenants().find((t) => t.isActive !== false && isWhatsAppConfiguredForTenant(t.id));
}

export async function POST(req: NextRequest) {
  const tenant = whatsAppTenant(new URL(req.url).searchParams.get("t"));
  if (!tenant) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  return runWithTenant(tenant.id, async () => {
    if (!isWhatsAppConfigured()) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }
    const bridge = getWhatsAppBridge();

    const url = new URL(req.url);
    // The secret comes in the x-webhook-secret header. In the address only
    // until the business moves it (Settings > WhatsApp); after that an
    // address secret is refused, so one leaked from a log is useless.
    const headerSecret = req.headers.get("x-webhook-secret");
    const secret = headerSecret ?? (getWhatsAppConfig().webhookHeaderMode ? null : url.searchParams.get("secret"));
    if (!bridge.verifyWebhook(secret)) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ ok: true, ignored: "non-json" });
    }

    // A person's message: threaded on its Conversation, never dropped.
    const inbound = bridge.parseInboundWebhook(body);
    if (inbound) {
      await messageArrived({
        channel: "whatsapp",
        from: inbound.fromPhone,
        profileName: inbound.fromName ?? null,
        text: inbound.text,
        providerMessageId: inbound.providerMessageId,
        at: inbound.timestamp,
        media: inbound.media,
        ...(inbound.referral ? { referral: inbound.referral } : {}),
      });
    }

    // Sent from the business's own WhatsApp (the phone, WhatsApp Web, another
    // tool): onto the person's record, so their conversation is whole. Never
    // what Adonis sent itself (those carry source "api").
    try {
      for (const m of phoneSentFromWebhook(body)) {
        await messageArrived({ channel: "whatsapp", echo: true, to: m.toPhoneDigits, text: m.text, providerMessageId: m.id, at: m.at, source: m.source });
      }
    } catch (err) {
      console.error("[whatsapp] recording a phone-sent message failed:", err);
    }

    // Delivery/read status: onto the matching outbound row.
    const status = bridge.parseStatusWebhook(body);
    if (status) await deliveryUpdated(status);

    return NextResponse.json({ ok: true });
  });
}

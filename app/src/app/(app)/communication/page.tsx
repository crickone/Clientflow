import { UnifiedInbox } from "@/components/inbox/UnifiedInbox";
import { requireUserPage, getCurrentMembership } from "@/lib/auth";
import { listFacebookPages } from "@/lib/facebook/pages";
import { isWhatsAppConfigured } from "@/lib/whatsapp/config";
import { getGmailConnection } from "@/lib/gmail";
import { getImapConnection } from "@/lib/imapEmail";
import { listInboxItems } from "@/lib/inbox/unified";
import { conversationOwner } from "@/lib/messaging/conversationOwner";
import { isGoogleProfileConnected, syncGoogleReviewsIfStale } from "@/lib/google/business";
import { INBOX_OPEN_SYNC_GAP_MS, syncEmailInboxIfStale } from "@/lib/email/autoSync";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import { runWithTenant } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

/** "conv:lead-<id>" for a lead whose chat its client owns becomes "conv:client-<id>". */
function ownerKey(key: string | null): string | null {
  const m = key ? /^conv:lead-(\d+)$/.exec(key) : null;
  if (!m) return key;
  const owner = conversationOwner({ type: "lead", id: Number(m[1]) });
  return `conv:${owner.type}-${owner.id}`;
}

export default async function CommunicationPage(
  props: { searchParams?: Promise<{ c?: string; open?: string; view?: string }> }
) {
  const searchParams = await props.searchParams;
  await requireUserPage();
  const vocab = getVocab(getVenueType());
  const locale = getTenantLocale();
  const membership = getCurrentMembership()!;
  const tenantId = membership.tenant.id;
  // With Gmail or IMAP connected the inbox is two-way; otherwise email is the
  // log of what was sent from client profiles.
  const emailConn = getGmailConnection(tenantId) ?? getImapConnection(tenantId);
  // Kick off stale email & Google review syncs in the background so opening
  // Inbox renders immediately from SQLite instead of stalling up to 4s on IMAP/HTTP.
  void runWithTenant(tenantId, async () => {
    await Promise.all([
      syncGoogleReviewsIfStale(tenantId).catch(() => undefined),
      emailConn
        ? syncEmailInboxIfStale(tenantId, { minGapMs: INBOX_OPEN_SYNC_GAP_MS, timeoutMs: 15_000, days: 7, max: 25 }).catch(() => undefined)
        : Promise.resolve(),
    ]);
  });
  const items = listInboxItems(emailConn ? "two-way" : "sent-log", tenantId);
  // ?c=<kind>-<id> is the older link to a conversation (a lead's "Open chat").
  // A lead linked to a client opens the client's conversation (it owns the chat).
  const initialOpen = ownerKey(searchParams?.open ?? (searchParams?.c ? `conv:${searchParams.c}` : null));

  return (
    <div className="app-page inbox-page">
      <header className="inbox-page-head">
        <h1 className="dash-greeting">Inbox</h1>
        <p className="inbox-page-sub">Email, WhatsApp, Messenger, Instagram and Google reviews in one place.</p>
      </header>
      <UnifiedInbox
        items={items}
        memberLabel={vocab.member}
        connectedEmail={emailConn?.email ?? null}
        emailMode={emailConn ? "two-way" : "sent-log"}
        initialOpen={initialOpen}
        initialView={searchParams?.view ?? null}
        connected={{ whatsapp: isWhatsAppConfigured(), meta: listFacebookPages(tenantId).length > 0, google: isGoogleProfileConnected(tenantId) }}
        isAdmin={membership.role === "admin"}
        timeZone={locale.timeZone}
      />
    </div>
  );
}

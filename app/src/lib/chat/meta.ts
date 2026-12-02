import "server-only";

import { getAppBaseUrl } from "@/lib/appUrl";
import { publicFileUrl } from "@/lib/attachments/publicLink";
import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { graph, MetaApiError } from "@/lib/facebook/graph";
import { notePageRefusal } from "@/lib/facebook/health";
import { getPageTokenForTenant } from "@/lib/facebook/pages";
import {
  dmAttachmentForm,
  dmAttachmentUrlBody,
  dmLabel,
  dmMessagingFields,
  dmSendRefusal,
  DM_FILE_TIMEOUT_MS,
  fetchDmProfile,
  humanAgentApproved,
  lateReplyMessage,
} from "@/lib/social/dm";
import type { MetaTransport } from "./transport";

/**
 * The Meta adapter at the Chat messages transport seam: Messenger and
 * Instagram replies through the Meta Graph client (lib/facebook/graph, whose
 * own fake adapter the adapter tests use). Meta only lets a business reply:
 * opening a line refuses a send outside the reply window (lib/social/dm
 * dmSendRefusal) or to a Page that is no longer connected.
 */
export const metaTransport: MetaTransport = {
  open(address, send) {
    if (address.channel === "whatsapp") throw new Error("Not a Messenger or Instagram address.");
    const label = dmLabel(address.channel);
    const refusal = dmSendRefusal(address.window, { label, aiGenerated: send.aiGenerated, humanAgentApproved: humanAgentApproved() });
    if (refusal) throw new Error(refusal);
    const tenantId = boundTenantId() ?? getCurrentTenant().id;
    const token = getPageTokenForTenant(tenantId, address.pageId);
    if (!token) throw new Error("The Facebook Page for this conversation is no longer connected.");

    const messagesPath = `${encodeURIComponent(address.pageId)}/messages`;
    /** One message: a JSON body, or a file as multipart. Either may take up to DM_FILE_TIMEOUT_MS. */
    const post = async (body: { json: unknown } | { form: FormData }, isFile: boolean): Promise<string> => {
      // An answer without a message id is a failed send, with Meta's real status.
      const opts = { timeoutMs: DM_FILE_TIMEOUT_MS, requireField: "message_id", fallback: (status: number) => `${label} send failed (${status}).` };
      let json: { message_id?: string };
      try {
        json = "json" in body ? await graph.postJson(messagesPath, token, body.json, opts) : await graph.upload(messagesPath, token, body.form, opts);
      } catch (err) {
        if (!(err instanceof MetaApiError)) throw err;
        if (err.kind === "timeout") {
          throw new Error(`${label} took more than a minute to take the ${isFile ? "file" : "message"}. Check the conversation before you send it again.`);
        }
        if (err.kind !== "refused") throw err.cause ?? err;
        if (/HUMAN_AGENT/.test(err.message)) throw new Error(lateReplyMessage(label));
        // A refused token marks the Page for reconnect and tells the admins. Not
        // the Graph client's `connection` option: a closed HUMAN_AGENT window
        // above must not mark the Page.
        if (await notePageRefusal(address.pageId, err).catch(() => false)) {
          throw new Error(`Facebook stopped accepting this Page's connection. Reconnect Facebook in Settings, then send again. (${err.message})`);
        }
        throw err;
      }
      return json.message_id as string;
    };

    return {
      sendText: (text) => post({ json: { recipient: { id: address.externalId }, message: { text }, ...dmMessagingFields(address.window) } }, false),
      sendFile: async (f) => {
        if (address.channel === "instagram") {
          // Instagram fetches the file from a URL; Messenger takes the upload.
          const link = publicFileUrl(getAppBaseUrl(), { tenantId, file: f.media.file });
          if (!link) throw new Error("Files can't be sent on Instagram from this server yet.");
          return post({ json: dmAttachmentUrlBody({ recipientId: address.externalId, window: address.window, kind: f.media.kind, url: link }) }, true);
        }
        const form = dmAttachmentForm({ recipientId: address.externalId, window: address.window, file: { kind: f.media.kind, mime: f.media.mime, name: f.media.name, bytes: f.bytes } });
        return post({ form }, true);
      },
    };
  },
  profile: (channel, customerId, page) => fetchDmProfile(channel, customerId, page),
};

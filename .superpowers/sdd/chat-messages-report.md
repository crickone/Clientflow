# Task C: Chat messages (lib/chat/) report

Status: DONE (commits on the worktree branch; not pushed, not deployed).
Branch: `worktree-agent-ad984f7147ba403aa` (at main 3d3bd0ef when started).

## Commits

| Hash | What |
|------|------|
| bfd5e614 | refactor(chat): one reply path (sendReply) for every page, Adonis and the automations; Whapi + Meta adapters and a fake at one transport seam; replyTarget gains `phoneOf` and `dm` (getDmTarget moved into lib/conversation); deleted lib/whatsapp/send.ts, lib/messaging/reply.ts, sendDm/getDmTarget. Each entry point kept its own follow-ons in this commit. |
| af8f9849 | feat(chat): every staff or Adonis reply has the same follow-ons (allowed change); new lib/chat/chat.test.ts |
| 9731de80 | refactor(chat): one path for every message that arrives (messageArrived) + deliveryUpdated; both webhooks only parse and call; deleted recordDmEvent and lib/whatsapp/inboundMedia.ts |
| 0ddb5f2a | feat(chat): STOP on Messenger or Instagram withdraws a lead's consent too (allowed change); arrival tests |
| 99127881 | chore: CONTEXT.md points at lib/chat; recordPhone / lastWhatsAppWriter made private |

## The interface (lib/chat/index.ts)

Three entry points; everything else is behind them.

- `messageArrived(arrival)`: a message arrived. `arrival` is one of
  - `{ channel: "whatsapp", from, profileName?, text, providerMessageId, at, media? }` (a person's WhatsApp),
  - `{ channel: "whatsapp", echo: true, to, text, providerMessageId, at, source }` (sent from the business's own phone / WhatsApp Web),
  - `{ channel: "messenger" | "instagram", page, customerId, echo, text, providerMessageId, at, attachments }` (a DM or the business's echo).

  Returns `{ ownerType, ownerId, messageId, cardLeadId, created, formCopy }` for a person's message, null for an echo, a duplicate DM, or nowhere to go.
- `sendReply({ to, text?, attachments?, on?, aiGenerated?, by })`: someone replied. `to` is any record of the person. `on` is `"reply"` (default: the channel they last wrote on), `"whatsapp"` (to the number that wrote) or `"dm"`. `by` is `"staff" | "adonis" | "automation"`. Returns `{ messageId, providerMessageId, channel, failed, failedFiles, storedOn }`; throws a plain reason when nothing went (the caller keeps the draft).
- `deliveryUpdated({ providerMessageId, status })`: a WhatsApp delivery/read/failed status onto its row, plus the lead-flow undelivered step. A third entry point because a status is neither an arrival nor a reply; it lets the WhatsApp webhook be parse-and-call.

Behind `messageArrived` (arrived.ts): the owner rule (client with the number, else the lead, else a new Inbox-only conversation via Enquiry intake; a DM contact resolves to its Conversation owner), store once with `via_lead_id` = the lead that wrote, files fetched after the row exists, the lead card (the lead that wrote, else the client's one open pre-visit lead, else none), then one `followOns` for every channel: card replied, STOP, activity, the card's pipeline move (or, on WhatsApp, the same-number lead when the client has no linked lead), notify, triage in the background. DM-only steps (dedupe by provider id, the social contact, Meta profile lookups, the lead-ad form join, `last_inbound_at`) stay in the DM branch.

Behind `sendReply` (reply.ts): where it goes from `lib/conversation` `replyTarget` (channel, number and whose number, DM conversation), the transport's refusal (not connected, Meta's window), text then each file with the waiting-failures rule, storing on the Conversation owner, the activity entry, and for staff/Adonis the follow-ons.

Transport seam (transport.ts): `ChatTransport.open(address, { aiGenerated, withFiles }) -> ChatLine { sendText, sendFile }`, plus `inboundAttachments` (WhatsApp) and `profile` (Meta). Adapters: `whapi.ts` (over the WhatsApp bridge), `meta.ts` (over the Meta Graph client; all the error mapping that was in sendDm), `fake.ts` (tests: records sends, scripted refusals/failures/profiles). `transports.ts` picks them; `setChatTransportsForTests` swaps them.

lib/social/dm.ts is now Meta's pure DM rules and lookups only (window, refusal, bodies, `fetchDmProfile`, the nightly name fill).

## Allowed behaviour changes (each tested in lib/chat/chat.test.ts)

1. Every reply from staff or Adonis, whichever page or tool, now: marks the chat read, resolves the waiting AI suggestion (drafted -> approved on every record of the Conversation), sets the lead `contacted`, rescores it (awaited, 3 s limit, failures swallowed). Before: the inbox did not rescore; the lead page did not clear the suggestion; the client page and Adonis's tools only marked read.
   - "The lead" for a reply to a lead is that lead. For a reply to a client it is the lead whose number or DM contact the reply went to, else the client's one open lead, else none (the inbound card rule). So a client-page or inbox reply to a client can now set a linked lead `contacted`.
   - Automations (the triage auto-reply, lead flows: `by: "automation"`) only send and store, as before (nobody has read the chat; the triage marks its own `auto_sent`).
2. An unsent lead-page draft (outbound, AI-written, no sent time) on any lead record of the Conversation is deleted when a staff/Adonis chat reply goes out with exactly the same words (trimmed). A draft with other words is left. The lead page's own `replaceMessageId` delete is unchanged.
3. STOP and the same-number fallback, by channel:
   - Lead marketing consent withdrawn on STOP: WhatsApp, Messenger, Instagram (new on the DM channels).
   - Client opted out of WhatsApp news and offers + the confirmation message: WhatsApp only (broadcasts and the confirmation are WhatsApp).
   - Same-number lead fallback (client with no linked lead, a lead sharing the number hears about it): WhatsApp only (a DM carries no number).

## Kept identical (checked against the old code)

Owner rule and `via_lead_id`; reply to the number/DM that wrote; which card moves (via-lead, else one open pre-visit lead, else none); never a card for a lead-ad form copy; DMs are not leads (new WhatsApp/Messenger/IG senders are Inbox-only through Enquiry intake); media after the row; notification shape and dedupe key; triage arguments (`viaLeadId` only for client rows); Meta's 24-hour / 7-day refusal and HUMAN_AGENT handling; Page-refusal marking; Instagram file links; the "nothing went: nothing stored" rule; activity entry texts. All existing tests keep their meaning.

## Tests

- New `lib/chat/chat.test.ts` (47 checks, fake transport, stubbed triage): the follow-ons per `by`, the client card rule, same-text draft clearing, the send loop (text, files, a refused file, nothing went, transport refusal, empty, no number, no DM), a DM reply; arrivals: client number with linked lead, unknown number (Inbox-only), STOP on WhatsApp (opt-out + confirmation to the number that wrote), STOP on Messenger (consent withdrawn, nothing sent), same-number fallback, new Messenger sender named from the profile, DM dedupe, DM echo, phone echo (and unknown number ignored), delivery status.
- Updated because they reached a removed interface (meaning unchanged):
  - `lib/whatsapp/send.test.ts`, `lib/social/dmSend.test.ts`: call `sendReply({ on: "whatsapp" | "dm", by: "automation" })` instead of `sendWhatsApp` / `sendDm` (they now test the Whapi and Meta adapters through the interface).
  - `lib/messaging/conversationOwner.test.ts`: `sendReply({ by: "staff" })`, `messageArrived` instead of `recordDmEvent` (`viaLeadId` -> `cardLeadId`), `replyTarget(..).dm` instead of `getDmTarget`.
  - `lib/messaging/mergeDuplicateChats.test.ts`: `replyTarget(..).dm`.
  - `app/api/whatsapp/webhook/linkedLead.test.ts`: imports `sendReply` from lib/chat.
  - `lib/leads.inboxOnly.test.ts`, `lib/leads/mergeDmLead.test.ts`, `lib/ads/campaignLink.test.ts`: `messageArrived` instead of `recordDmEvent`.
  - Comment-only: attachmentActions, specialistToolSlice, tools.sales, tools.operations tests.
- Kept (not redundant): `linkedLead.test.ts` (real route + Whapi parse + the Thinking-about-it reply check), `send.test.ts` (Whapi adapter specifics), `dmSend.test.ts` (Meta adapter: multipart, Instagram links, window, timeouts).

Results: `npm run typecheck` clean after each commit. Full `npm test`: 597/598 files pass; the one failure is `src/lib/programs/memberPrograms.test.ts`, the known worktree seed-data failure, in a file not touched. `npx next build` compiled successfully (exit 0); `next-env.d.ts` left unchanged.

## Deleted

- `lib/whatsapp/send.ts` (sendWhatsApp), `lib/messaging/reply.ts` (sendReply), `lib/whatsapp/inboundMedia.ts`.
- From `lib/social/dm.ts`: `recordDmEvent`, `getDmTarget` (now inside `replyTarget`), `sendDm`, `storeMessage`, `findContact`, `RecordedInbound`, `SendDmInput`, `DmTarget` (now in lib/conversation).
- From `lib/messaging/conversationOwner.ts`: `replyPhoneFor` (now `replyNumber`, which also says whose number).
- The WhatsApp webhook's two hand-written branches (about 180 lines) and the Meta webhook's pipeline/triage block; each page's and tool's own follow-on lines.

## Concerns / not identical beyond the allowed list

1. Step order inside an arrival is now one order for every channel (replied, STOP, activity, pipeline move, notify, triage). Before, the activity entry came first on the WhatsApp client branch and later on the lead branch; only the activity row order can differ.
2. sendReply on WhatsApp now resolves the address (lead/client not found, no number) before the file-count/size check and before "WhatsApp is not connected". Only the message differs, and only when two of these fail at once.
3. The inbox reply now waits for the rescore (up to 3 s, only when Jev is set up), as the lead page already did.
4. Lead page: the rescore now runs before the action deletes `replaceMessageId`. The score's facts already skip unsent drafts, so the score is the same.
5. WhatsApp arrivals still have no provider-id dedupe (DMs keep theirs). Adding it would skip notify and triage when the history fill stored the message first; left as before.
6. Four tests that called `recordDmEvent` alone now get the full follow-ons (pipeline move, background triage). Their assertions are unchanged and pass; they print "[triage] ... ANTHROPIC_API_KEY is not set" from the background triage, as linkedLead.test always did. `mergeDmLead.test.ts` still calls `onInboundFromLead` by hand after one arrival (now twice; harmless, left to keep the test unchanged).
7. The lead page's email send keeps its own follow-ons (email is not a chat channel; out of scope).
8. Not moved, out of scope: WhatsApp broadcasts and voucher delivery send through the bridge directly (they are not replies to a Conversation). `sendWhatsApp`'s unused `phone` override was dropped.
9. Log-only text changes: "[pipeline] <channel> inbound hook failed", "[triage] <channel> <owner> inbound ...", "[chat] follow-ons after a reply failed".
10. lib/chat/reply.ts imports `clearConversationDraft` from lib/inbox/triagePipeline, which imports `sendReply` from lib/chat (and arrived.ts imports `runTriage`): an import cycle used only at call time, fine in tsx and Next; moving `clearConversationDraft` into lib/chat would break it if wanted.

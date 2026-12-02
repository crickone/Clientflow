# AdonisAgent domain glossary

Terms the code and architecture reviews use. One meaning each.

## Money recording
The one module every money event goes through: a payment taken (cash, card, bank transfer), an online order paid, a gift voucher sold, a prepaid session or voucher redeemed, a refund. It writes the record and runs everything that must follow: the receipt number, the lead's move to won, the Meta conversion-lead stage, the activity entry and the receipt email. Callers never write a payment row themselves.

## Money received
Payments by cash, card or bank transfer plus gift vouchers sold, on Europe/Dublin days (`lib/money/received.ts`). Redemptions of vouchers and prepaid sessions are not money received.

## Enquiry intake
The one module that takes "an enquiry arrived from channel X" (lead-ad form, website form, campaign sign-up, online checkout, WhatsApp/Messenger/Instagram message, inbound integration) and decides everything that follows: the marketing-campaign link, whether this is the same person as an existing lead, creating or reopening the lead card, joining a Messenger copy of a lead-ad form, the activity entry and the Meta Lead event.

## Same person
Two records are the same person when they share an email or phone AND their first names are compatible (`lib/people/samePersonModel.ts`). Household members with different first names are different people.

## Booking rules
The one module that answers both "what times can this treatment be offered on this day" and "is this time allowed", from one day plan: opening hours, block-outs, existing bookings and their turnaround, rooms and machines, staff on the rota, daily limits, the treatment's start pattern and the closing rule.

## Tool definition
One Adonis tool, defined in one module: its schema, what it does, and for a write tool its approval card and freeze step, plus its category and step label. The tool registry, dispatch and the approval gate are derived from the list of tool definitions.

## Meta Graph client
The one module that talks to Meta's Graph API: transport, timeouts, error mapping, paging and noting a revoked grant. An HTTP adapter in production and a fake Meta adapter in tests sit at its seam.

## Conversation
One person's chat with the business, across WhatsApp, Messenger, Instagram and email, whichever of their records (a lead, a client, or a lead linked to a client on the same number) holds each message. Each message appears once. Its state: the last real message (not a staff note, a system row or an unsent AI draft), whether a reply is owed (the last real message is theirs), whether it is unread, its current priority (only while a reply is owed), the waiting suggested reply (only while a reply is owed) and where a reply goes. One module answers all of it (`lib/conversation/`).

## Chat messages
The one write path for a Conversation: "a message arrived from this channel identity" (who owns it, store it once, which lead card it moves, STOP consent, notify, triage) and "staff or Adonis replied to this person" (which number or DM, send, store, mark read, clear the suggestion, lead status, rescore). WhatsApp (Whapi) and Meta (Messenger, Instagram) are two transport adapters behind it (`lib/chat/`: `messageArrived`, `sendReply`, `deliveryUpdated`). An automation's reply (the triage auto-reply, a lead flow) only sends and stores.

## First contact
When a lead was first contacted: a message sent to the lead, a message sent to its linked client since the lead came in (unless both have a phone number and the numbers differ: a different chat, such as a household member), or a sent lead-flow message. A lead is waiting until first contact. One rule for the board, the tiles, the dashboard and Adonis (`lib/firstContact/`).

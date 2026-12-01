# Deepening #3: Enquiry intake

Status: DONE.
Branch: worktree-agent-abc21973e031cbc17 (base main fc137551).

## The module

`app/src/lib/leads/intake.ts` is the Enquiry intake module (CONTEXT.md).
Interface:

- `enquiryArrived(enquiry) -> Promise<{ lead, outcome, joined? }>`.
  `enquiry` is a discriminated union on `channel`: `lead_ad` (metaLeadId),
  `inbound_integration` (source, providerRef), `website_form` (site, adContext),
  `campaign_signup` (campaignId, adContext), `checkout` (offerId),
  `online_order` (orderId, client), `dm` (platform, providerRef, or
  `conversation` for a form sent inside one), `manual`, `adonis` (source),
  `contacts` (from), `inbox`, `demo_request` (business). Common fields:
  `person {firstName,lastName,fullName,email,phone}`, `campaign`,
  `campaignId`, `therapyInterest`, `notes`, `consent`, `arrival`, `raw`,
  `actor`, `at`.
  `outcome`: `created` | `reopened` | `same_person` | `repeat_delivery` |
  `inbox_only`. `joined` is set when a DM form copy joined another lead.
- `conversationToBoard(leadId, { channel: "inbox" | "contacts" })`: staff put
  an Inbox conversation on the board (addToPipeline + the one lead.new entry).
- `importedEnquiry(row, { followUps, place, findLead })`: the bulk entry point
  for a lead-list CSV row (sync, inside the caller's transaction). Same
  same-person rule (lib/people personIndex over the import's own index), no
  per-lead alerts, follow-ups switch. `importPlacement` is re-exported.

Behind the interface: the channel's source and source id (`website:<contact>`,
`landing:<campaign>:<contact>`, `checkout:<offer>:<contact>`, `offer:<order>`,
`wa:<phone>`, `email:<email>`, the Meta leadgen id, `<page>:<psid>`); the
marketing-campaign link of a lead ad (D7, formerly campaignLink
`withMarketingCampaign` + `inboundCampaign.ts`); create or reopen through the
lead store (`upsertLead`: same person, lead_source_refs, welcome, alerts,
flows, AI call flow); the Messenger copy join both ways (lead-ad side
`joinRecentDmLead`; DM side `joinFormCopyToEnquiry` (24h pairing) then
`joinFormCopyToSamePerson`); the website repeat note and `reopenLostLead`;
the online order's same-board buyer card; the one lead.new wording per
channel; the Meta Lead event rule (created || same person, per-enquiry
event id via `queueWebsiteLead`); Inbox-only DMs.

The lead-ad / Messenger ordering coupling is now local: the intake decides
"this is a lead ad" once, passes `skipRecentDmLeads` to `upsertLead` and runs
`joinRecentDmLead` right after. `upsertLead` no longer reads it off
`source === "facebook"`.

### The lead store (lib/leads.ts), narrowed

`upsertLead(input, { skipRecentDmLeads })` stays as the store's
create-or-reopen step (tests use it as a fixture; app code reaches it only
through the intake, enforced by a structural check in intake.test.ts).
Removed from `NormalizedLeadInput`: `bulk`, `stageId` (unused), `createdAt`,
`clientId`. The bulk path is its own function, `upsertImportedLead(input,
bulk)`, called only by `importedEnquiry`; both share `namesOf` and
`insertLead`. `mergeDmLead.ts` and `sameEnquiryModel.ts` are internal to the
intake (their only app caller now).

### One normaliser

`lib/people/samePersonModel.ts` owns `emailKey` and `personPhoneKey`
(normalizePhone, at least 7 digits, filler numbers rejected).
`sameEnquiryModel.ts` uses them; its own `emailKey` and `phoneKey` are gone.

## Callers migrated (no app code calls upsertLead or writes lead.new itself)

| Caller | Now |
|---|---|
| lib/facebook/leadQueue.ts | `enquiryArrived(await fetchLeadAsInput(...))` (fetchLeadAsInput returns a lead_ad enquiry) |
| app/api/leads/inbound/route.ts | `inbound_integration` |
| app/api/site/enquiry/route.ts | `website_form` |
| app/api/campaigns/signup/route.ts | `campaign_signup` |
| lib/offers/fulfil.ts online order (recordMoney afterWrite) | one `online_order` call; the money module still moves the lead |
| lib/offers/fulfil.ts recoverAbandonedCheckout | `checkout` (its sequence and activity stay in fulfil) |
| lib/social/dm.ts | `dm` (new conversation, and a form inside one) |
| app/api/whatsapp/webhook/route.ts | `dm` platform whatsapp |
| app/leads/actions.ts manual add | `manual` |
| app/contacts/actions.ts | `contacts` / `conversationToBoard` |
| app/communication/actions.ts (x2) | `inbox` / `conversationToBoard` |
| app/api/site-demo-lead/route.ts | `demo_request` |
| lib/agents/tools.clients.ts create_lead | `adonis` |
| lib/leads/importList.ts | `importedEnquiry` |

Not migrated: `lib/ghlImport/apply.ts`. It never called upsertLead (its
writes are deliberately direct: no alerts, sequences, calls or Meta) and its
same-person decision is made in `ghlImport/plan.ts` with the same
`personIndex` rule. It keeps its own idempotency (ghl_import_people) rather
than lead_source_refs; unchanged.

## lead.new wordings (one per channel, all kept word for word)

- lead_ad: `New lead via facebook: <name>` (new only)
- inbound_integration: `New lead via <source>: <name>[ · <therapy>]` (new only)
- website_form: `Website enquiry: <name>` / `Repeat website enquiry reopened the lead|a lost lead: <name>` / `Repeat website enquiry: <name>` (every enquiry, same meta)
- manual: `Lead added manually: <first> <last>`
- contacts: `Lead added from Contacts: <label>`; inbox: `Lead added from the inbox: <label>`
- demo_request: `Demo request via adonisagent.ie: <name>[ (<business>)]`
- campaign_signup, checkout, online_order, dm, adonis: none (as before)

No wording changed. lead_ad and inbound_integration differ (source, therapy
suffix), so they stay two.

## Deleted

- `app/src/lib/leads/inboundCampaign.ts`
- `withMarketingCampaign` in `lib/ads/campaignLink.ts` (moved into the intake)
- `phoneKey` / `emailKey` in `lib/leads/sameEnquiryModel.ts`
- the bulk branch and `stageId`/`createdAt`/`clientId` inputs of `upsertLead`
- the repeated sequences in 14 callers (campaign link try/catch, lead.new
  logging, Messenger join try/catch, Meta Lead rule, reopenLostLead, the
  online-order card lookup with its own firstNamesCompatible + email query)

## Tests

New: `app/src/lib/leads/intake.test.ts` (31 checks): created, repeat delivery,
household member, same person open, same person reopened from a parked card
with the Meta Lead event under a per-enquiry id, website repeat (noted, no
event), new website lead event, Inbox-only DM, lead ad then Messenger copy,
Messenger copy then lead ad, campaign-linked lead ad on the campaign board,
each channel's lead.new wording, conversationToBoard logged once, and a
structural check that no app file outside lib/leads.ts and the intake calls
upsertLead or logs lead.new.

Tests updated, and why:
- `lib/ads/campaignLink.test.ts`: used `withMarketingCampaign` and
  `inboundWithMarketingCampaign` (removed). Same checks through `enquiryArrived`
  (lead_ad, inbound_integration); the Messenger-first case no longer calls
  joinRecentDmLead by hand (the intake does).
- `lib/leads/mergeDmLead.test.ts`: the lead-ad side called `upsertLead({source:
  "facebook"})`, relying on the source-coupled skip that moved into the intake.
  Those calls now go through `enquiryArrived` lead_ad; the join is asserted on
  the result.
- `lib/leads/sameEnquiryModel.test.ts`: imported `phoneKey`/`emailKey` from
  sameEnquiryModel (removed); now from samePersonModel, plus one filler-number check.
- `lib/social/dm.test.ts`: stubs `next/navigation`; dm.ts now reaches lib/auth
  through the intake's campaign link (campaigns/store -> cms/sites -> auth).

Nothing deleted as redundant: the scattered tests (noDuplicates, mergeDmLead,
importList, campaignLink) cover the lead store and the join edge cases below
the intake; the intake test covers the channel decisions they never did.

Results: `npm run typecheck` clean after every step. Full `npm test`: 581/582
files pass; the one failure is `src/lib/programs/memberPrograms.test.ts`
(needs local seed data, not touched). `npx next build`: succeeds.

## Behaviour changes (all small; everything else identical)

1. A filler phone number (one repeated digit, "000 000 0000") no longer pairs
   a lead ad with a Messenger copy within 24 hours (the brief's one
   normaliser). It already never made two records the same person.
2. `/api/leads/inbound`: the marketing-campaign link is applied when the
   trimmed source is "facebook" (was the exact string), the same test the
   Messenger join already used.
3. Console lines only: the marketing-campaign and Messenger-join failure logs
   now start `[intake]`; a campaign sign-up that is a repeat from a contact
   already on the board now logs the same "no Lead event" line the website
   form did.
4. A Messenger form copy that did not join another lead: the conversation's
   status is set to "replied" after it is put on the board instead of before
   (nothing on the welcome path reads the status).

## Review minors and merge (after approval)

- 5bf4c3e7: `lib/ads/metaCampaignLinks.ts` holds the read side of the Meta
  campaign link (no campaign store), so the intake, dm.ts and the webhooks no
  longer load lib/auth; dm.test.ts is back to main's version.
- 1ba20c00: a joined DM form copy always returns the joined lead and never
  fills or boards the card it left; lead.new logging never throws; a Meta Lead
  event with no bound business is warned about.
- f7e4ca05: the structural guard catches any mention in code (calls, imports,
  aliases) of upsertLead, upsertImportedLead, the three Messenger joins,
  queueWebsiteLead and reopenLostLead outside their defining modules and the
  intake; .test.tsx excluded.
- 2f01f1bf: merged main 7322f369 (conversationOwner) with no conflicts; both
  the intake calls and the owner routing are kept. Full npm test 585/586
  (memberPrograms.test.ts only), typecheck clean, next build succeeds.

## Concerns

- `upsertLead` stays exported because ~40 test files use it as a fixture; the
  structural check keeps app code off it.
- `lib/ghlImport/apply.ts` and its local `phoneKey` (plan.ts), plus
  `adonisMap/person.ts` and `contacts/directoryModel.ts` phone keys, are other
  normalisers outside this brief's two; not merged.

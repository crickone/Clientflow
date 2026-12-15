# Dynamic Custom Fields & Spreadsheet Import Implementation Plan

> **For agentic workers:** Implement task-by-task with TDD and frequent verification.

**Goal:** Build tenant-scoped dynamic custom fields (auto-captured from Facebook Lead Ads and CSV/XLS/XLSX imports, editable on Leads & Clients, with `Staff only` AI privacy controls) and dry-run Optimal Health's 729-row `.xls` import on Railway.

**Architecture:** Two tenant SQLite tables (`custom_fields`, `custom_field_values`) backed by a pure model (`lib/customFields/model.ts`) and DB store (`lib/customFields/store.ts`), wired into Meta lead intake, Lead→Client linking, the upgraded `/clients/import` wizard (with SheetJS `.xls`/`.xlsx` parsing), Lead/Client/Settings UI, and `get_client` AI tool (excluding sensitive fields).

**Tech Stack:** Next.js 15 App Router, React 19, Drizzle ORM + better-sqlite3, `xlsx` (SheetJS), Node `tsx` test runner.

## Global Constraints

- Tenant schema parity: every table/index added to `app/src/lib/db/schema.ts` must have a matching `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` in `app/src/lib/db/tenant.ts` so `schemaParity.test.ts` passes.
- Privacy: `sensitive = true` custom fields must NEVER be returned by Adonis AI tools (`get_client`), Adonis Map, or outbound messages.
- Deduplication: All client imports go through `lib/people/clients.ts` (`clientIndex`, `findSamePerson`, `fillClientBlanks`, `insertClient`) so duplicates are prevented without merging distinct household members.
- Pure/DB separation: Pure helpers (`*Model.ts` / `model.ts`) have no `server-only` or DB imports so they run in browser previews and unit tests.

---

### Task 1: Schema, Tenant Parity, and Custom Fields Model & Store

**Files:**
- Modify: `app/src/lib/db/schema.ts`
- Modify: `app/src/lib/db/tenant.ts`
- Create: `app/src/lib/customFields/model.ts`
- Create: `app/src/lib/customFields/model.test.ts`
- Create: `app/src/lib/customFields/store.ts`
- Create: `app/src/lib/customFields/store.test.ts`

**Steps:**
- [ ] Add `customFields` and `customFieldValues` Drizzle tables to `schema.ts` and matching SQL DDL/indexes to `tenant.ts`.
- [ ] Implement pure model helpers: `normalizeFieldKey`, `humanizeFieldLabel`, `cleanCustomFieldValue`, `isLikelySensitiveField`, `shouldOverwriteValue`.
- [ ] Implement DB store helpers: `ensureCustomField`, `listCustomFields`, `updateCustomField`, `saveEntityCustomFields`, `getEntityCustomFields`, `getClientCustomFieldsWithLeads`, `copyLeadCustomFieldsToClient`, `getPublicClientCustomFields` (non-sensitive only).
- [ ] Run `schemaParity.test.ts`, `model.test.ts`, and `store.test.ts`.

### Task 2: Facebook Lead Ads Capture & Lead→Client Handoff

**Files:**
- Modify: `app/src/lib/leads/intake.ts`
- Modify: `app/src/lib/scheduling/bookConsultation.ts`
- Modify: `app/src/lib/leads/importList.ts`
- Create: `app/src/lib/customFields/leadSync.test.ts`

**Steps:**
- [ ] Extract `answers` from Meta lead `rawPayload` during `enquiryArrived`, auto-register fields, save on lead, and sync to linked client if present.
- [ ] Call `copyLeadCustomFieldsToClient` whenever a lead links to a client (`bookConsultation.ts`, `intake.ts`, `importList.ts`).
- [ ] Add tests verifying Meta lead `field_data` → `custom_fields` + `custom_field_values` (including medical auto-sensitivity and placeholder stripping) and carryover on conversion without overwriting manual staff edits.

### Task 3: Spreadsheet Parsing (`.xls`/`.xlsx`/`.csv`) & Client Importer Upgrade

**Files:**
- Modify: `app/package.json` (add `xlsx`)
- Create: `app/src/lib/spreadsheet.ts`
- Create: `app/src/lib/spreadsheet.test.ts`
- Modify: `app/src/lib/memberImport.ts` (support full-name splitting, Excel leading-quote phone strip, smart header detection)
- Create: `app/src/app/api/clients/import/parse/route.ts` (server-side parser for `.xls`/`.xlsx`/`.csv` upload preview)
- Modify: `app/src/app/clients/import/actions.ts` (accept custom field mappings + save custom fields on create/fill-blanks)
- Modify: `app/src/components/clients/ImportWizard.tsx` (support `.xls`/`.xlsx` upload + custom field column toggles with label & `Staff only` switch)

**Steps:**
- [ ] Install `xlsx` and verify it parses Optimal Health's `.xls` cleanly (all 729 rows, header row 2 detected, leading `'` stripped).
- [ ] Update `memberImport.ts` for full `Name` column support and phone normalization.
- [ ] Update `importMembersAction` and `ImportWizard.tsx` to map unmapped columns as dynamic custom fields and persist them during deduped import.
- [ ] Test with unit tests + Optimal Health `.xls` fixture parsing test.

### Task 4: Staff UI (Leads, Clients & Settings)

**Files:**
- Create: `app/src/app/custom-fields/actions.ts`
- Create: `app/src/components/people/CustomFieldsCard.tsx`
- Modify: `app/src/app/leads/[id]/page.tsx`
- Modify: `app/src/app/clients/[id]/page.tsx`
- Create: `app/src/app/settings/custom-fields/page.tsx`
- Create: `app/src/components/settings/CustomFieldsSettings.tsx`
- Modify: `app/src/app/settings/page.tsx`

**Steps:**
- [ ] Build `CustomFieldsCard` (display + inline edit + add field + `Staff only` shield indicator).
- [ ] Mount `CustomFieldsCard` on `/leads/[id]` and `/clients/[id]`.
- [ ] Build `/settings/custom-fields` admin management page and link it in `/settings`.

### Task 5: Adonis AI Visibility (`get_client`)

**Files:**
- Modify: `app/src/lib/agents/tools.clients.ts`
- Create/Update: `app/src/lib/customFields/aiVisibility.test.ts`

**Steps:**
- [ ] Include `customFields` (filtered strictly to `sensitive === false`) in `get_client` tool output.
- [ ] Write test proving non-sensitive fields appear in `get_client` and `sensitive === true` fields are omitted.

### Task 6: Verification, Build, Deploy & Optimal Health Dry-Run

**Files:**
- Create: `app/scripts/import-optimal-health.ts`

**Steps:**
- [ ] Run `npm test`, `npm run typecheck`, and `npm run build` in `app/`.
- [ ] Commit and push, deploy `clientflow` to Railway.
- [ ] Run Optimal Health `.xls` dry-run against Railway tenant and present exact preview numbers to the user for go-ahead.

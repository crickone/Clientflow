# Dynamic Custom Fields & Optimal Health Import — Design Spec

**Date:** 2026-12-15
**Status:** Approved

## Goal

Enable AdonisAgent to dynamically capture, store, display, edit, and carry over arbitrary questions/columns from Facebook Lead Ads and spreadsheet imports (`.csv`, `.xls`, `.xlsx`) on both Leads and Clients, while protecting sensitive medical/health data from AI exposure and avoiding duplicate client records.

## Data Model (Tenant DB)

Add two tables to `app/src/lib/db/schema.ts` and `app/src/lib/db/tenant.ts` (maintaining full `schemaParity.test.ts` parity):

1. `custom_fields`
   - `id`: integer primary key autoincrement
   - `key`: text not null unique — normalized snake_case slug (e.g. `pain_scale`, `any_medical_issues_we_should_know_about`, `reason_for_treatment`)
   - `label`: text not null — human-readable label (e.g. `"Pain Scale"`)
   - `source`: text not null default `"manual"` — `"facebook" | "import" | "manual"`
   - `sensitive`: integer boolean not null default `false` — when `true` ("Staff only"), never passed to Adonis AI, Adonis Map, or outbound messages
   - `archived`: integer boolean not null default `false`
   - `position`: integer not null default `0`
   - `created_at`: timestamp_ms not null default `(unixepoch() * 1000)`
   - `updated_at`: timestamp_ms not null default `(unixepoch() * 1000)`

2. `custom_field_values`
   - `id`: integer primary key autoincrement
   - `entity_type`: text not null — `"lead" | "client"`
   - `entity_id`: integer not null
   - `field_id`: integer not null references `custom_fields.id` on delete cascade
   - `value`: text not null
   - `source`: text not null default `"manual"` — `"facebook" | "import" | "manual" | "lead_copy"`
   - `updated_at`: timestamp_ms not null default `(unixepoch() * 1000)`
   - Unique index `idx_cfv_entity_field` on `(entity_type, entity_id, field_id)`
   - Index `idx_cfv_entity` on `(entity_type, entity_id)`

## Pure Model Rules (`app/src/lib/customFields/model.ts`)

- **Key normalization (`normalizeFieldKey`)**: Lowercase, trim, strip punctuation/question marks, collapse whitespace/hyphens/slashes to `_`, cap at 64 chars.
- **Label humanization (`humanizeFieldLabel`)**: If the raw header/slug is already readable mixed-case prose (e.g. `"Pain Scale"`, `"Reason for treatment"`), tidy spacing and trim trailing whitespace. If it's a Meta snake_case slug (e.g. `how_did_you_hear_about_us?`), replace `_` with spaces and sentence-case.
- **Placeholder filtering (`cleanCustomFieldValue`)**: Trim whitespace, collapse internal newlines sensibly. Strip known form placeholders case-insensitively: `"type here"`, `"if yes, please let us know."`, `"if yes, please let us know"`, `"enter your answer"`, `"n/a"`, `"-"`, `"—"`. Empty result returns `null` (not stored).
- **Auto-sensitivity detection (`isLikelySensitiveField`)**: Matches medical/health terms in key or label (`medical`, `health`, `condition`, `injury`, `injuries`, `medication`, `allergy`, `allergies`, `surgery`, `pregnant`, `pregnancy`, `doctor`, `gp`, `illness`, `diagnosis`, `contraindication`, `health issue`, `medical issue`, `medication`, `chronic`, `prescription`). Defaults `sensitive = true`.
- **Overwrite precedence (`shouldOverwriteValue`)**:
  - `"manual"` always overwrites.
  - `"facebook"` overwrites empty or prior `"facebook"` / `"import"` / `"lead_copy"`, never overwrites `"manual"`.
  - `"import"` and `"lead_copy"` fill empty values only (never overwrite existing values).

## Dynamic Capture & Handoff

1. **Facebook Lead Ads (`app/src/lib/leads/intake.ts` & `app/src/lib/leads.ts`)**:
   - `fetchLeadAsInput` already extracts every non-standard `field_data` question into `raw.answers: Record<string, string>`.
   - During `enquiryArrived` (and `upsertLead`), whenever `rawPayload` contains a non-empty `answers` object (or `customFields` map), call `saveEntityCustomFields("lead", lead.id, answers, "facebook")`.
   - If the lead is already linked to a client (`lead.clientId`), also sync those values to the client (`"facebook"` precedence — fills blanks and refreshes earlier form answers without clobbering manual staff edits).
2. **Lead → Client Handoff (`copyLeadCustomFieldsToClient`)**:
   - Called whenever a lead is linked to a client:
     - `app/src/lib/scheduling/bookConsultation.ts`
     - `app/src/lib/leads/intake.ts` (`online_order` / `voucher_sale` / linked lead)
     - `app/src/lib/leads/importList.ts`
   - Also, when loading a Client profile (`/clients/[id]`), display the client's own `custom_field_values` merged with any linked leads' `custom_field_values` (client values take precedence) so pre-existing linked leads immediately surface their answers too.
3. **Spreadsheet Import (`/clients/import` + `app/src/lib/spreadsheet.ts` + `app/src/lib/memberImport.ts`)**:
   - Accept `.csv`, `.tsv`, `.txt`, `.xls`, and `.xlsx` files.
   - Server-side parsing of `.xls`/`.xlsx` (via `xlsx`/SheetJS or a dedicated server action/route so the browser bundle stays light and handles legacy BIFF8 `.xls` exports including minor FAT quirks).
   - Smart header-row detection: skips title/banner rows (like `"Clients\nOptimal Health At Inspire Ltd\nReport date: ..."`) and blank rows before the real header row (`Name`, `E-mail`, `Phone`, ...).
   - Strip leading single-quote Excel text prefixes (e.g. `'+353873362655` → `+353873362655`).
   - Support mapping `"Name"` (single full-name column) cleanly by splitting into `firstName` / `lastName`.
   - Any unmapped columns are offered in the mapping step as **"Custom fields"** (pre-checked for non-empty columns, with editable label + `Staff only` checkbox, auto-detected via `isLikelySensitiveField`).
   - On import, `findSamePerson` deduplication fills blank standard fields AND blank custom fields on matched clients, and inserts new clients + their custom fields in chunked transactions.

## Staff UI & AI Visibility

1. **Reusable `CustomFieldsCard` (`app/src/components/people/CustomFieldsCard.tsx`)**:
   - Rendered in the right sidebar of `/leads/[id]` (via `LeadDetail` `extras`) and `/clients/[id]` (right next to the Care card).
   - Shows all populated fields; `Staff only` fields render with the shield indicator and `"Hidden from AI"` label.
   - Inline Edit mode lets staff edit existing values or add values for any defined tenant custom field via server actions (`saveEntityCustomFieldsAction`).
2. **Settings (`/settings/custom-fields` linked from `/settings`)**:
   - Lists all tenant custom fields with their source badge (`Facebook`, `Import`, `Manual`), usage count, editable label, `Staff only` toggle, archive toggle, and a "+ Add field" form.
3. **Adonis AI (`app/src/lib/agents/tools.clients.ts`)**:
   - `get_client` includes a `customFields: Record<string, string>` object containing **only** non-sensitive (`sensitive === false`) non-empty values for that client.
   - `sensitive === true` fields are strictly excluded from `get_client`, `adonisMap`, and outbound messages.

## Optimal Health Live Import

- Provide an idempotent CLI script `app/scripts/import-optimal-health.ts` (reusing the exact same `spreadsheet`, `memberImport`, `findOrCreateClient`, and `customFields` modules) supporting `--dry-run` and `--apply`.
- Run `--dry-run` against Optimal Health's live Railway tenant first, share the exact counts and edge cases with the user, and apply only after confirmation.

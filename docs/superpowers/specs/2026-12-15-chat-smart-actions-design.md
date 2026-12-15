# Chat Smart Actions — Design Spec

**Date:** 2026-12-15
**Status:** Approved

## Goal

Surface contextual, one-click booking actions right above the chat composer whenever a client or lead asks to book, reschedule, cancel, or confirm an appointment, with live slot availability checking and an optional pre-drafted confirmation reply.

## Architecture

1. **Pure Model (`app/src/lib/chatActions/model.ts`)**:
   - `mightHaveBookingIntent(messages, therapyNames)`: zero-cost pre-filter over recent inbound/outbound chat turns so casual conversations never invoke the LLM.
   - `parseSmartActionsJson(raw, context)`: strictly validates LLM JSON output against real `therapyId`s, valid `YYYY-MM-DD` dates, `HH:mm` times, and real upcoming `appointmentId`s.
   - `pickNearestFreeSlots(slots, wantedTime, count)`: returns up to 4 nearest free start times when a requested slot is full or unspecified.
   - `buildConfirmationReply(action)`: generates a friendly, plain-English reply dropped into the composer (never auto-sent).

2. **Server Extractor & Live Availability (`app/src/lib/chatActions/extract.ts`)**:
   - Uses `meteredBudgetFailSoft` (`BUDGET_OPEN_MODEL` — DeepSeek V4.1 Flash) over the last 10 messages + Dublin date/weekday + active therapies + contact's upcoming appointments.
   - Enriches each `book` / `reschedule` suggestion with live slot availability via `dayPlan` + `offer` + `check` (`lib/scheduling/bookingRules.ts`), including nearest free slots if taken or ambiguous.
   - In-memory TTL cache keyed by `(tenantId, kind, contactId, lastMessageId, upcomingApptSignature)` so re-opening a chat costs zero extra AI calls until messages or appointments change.

3. **API Routes**:
   - `POST /api/chat-actions/suggest`: returns `{ ok: true, enabled, actions, therapies, upcomingAppointments }` (automatically `enabled: false` for gym/timetable tenants).
   - `POST /api/chat-actions/execute`: executes `book` (converting/matching lead via `findOrCreateClient` + `copyLeadCustomFieldsToClient`, using `bookAppointment`), `reschedule` (with `bookingRules` check + optional soft override), `cancel` (with `appointmentStatusDates` + `recordBookingCancelled`), or `confirm`, returning `{ ok: true, summary, replyDraft, appointmentId }`.

4. **UI (`app/src/components/messaging/SmartActionsBar.tsx`)**:
   - Mounted directly above the composer in `ConversationReader.tsx` (Inbox), `ClientConversation.tsx` (Client profile), and `LeadDetail.tsx` (Lead detail).
   - Compact suggestion pills; clicking opens an inline confirm strip with editable Therapy / Date / Time, live slot badge + 1-click nearest free slot chips, checked-by-default `"Drop confirmation reply in message box"`, and Confirm / Dismiss.

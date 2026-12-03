# Campaign Calendar View Design

Date: 2026-12-03
Route: `/marketing/campaigns/[id]`

## Goal
Let studio admins switch the **"What Adonis made"** section on a campaign detail page between **List** and **Calendar** views so they can see which dates every email, social post, blog post, Google Business post, and linked Meta ad goes out on, preview any item, and schedule or reschedule upcoming items directly in place (in Irish time).

## Architecture & Isolation
1. **Pure Calendar Model (`app/src/lib/campaigns/calendarModel.ts` + `calendarModel.test.ts`):**
   - Zero DB or React dependencies.
   - Converts timestamps to `Europe/Dublin` local dates (`YYYY-MM-DD`), times (`HH:mm`), and `datetime-local` values.
   - Computes initial month (campaign `startsOn`, else earliest scheduled item, else today in Dublin), month navigation, Monday-first month grid cells, active campaign window highlights (`startsOn`..`endsOn`), and unscheduled vs. evergreen partitioning.
2. **Social Reschedule Primitive (`app/src/lib/social/schedule.ts`):**
   - Adds `rescheduleScheduledPost(id, scheduledFor, channels?)` alongside `schedulePost` and `cancelScheduledPost` for rows still in `"scheduled"` status.
3. **Admin Server Actions (`app/src/app/marketing/campaigns/actions.ts`):**
   - `scheduleCampaignAssetAction`: re-checks `requireAdmin()`, parses Irish local `YYYY-MM-DDTHH:mm` via `parseWhen`, verifies the asset belongs to `campaignId`, and dispatches to `scheduleEmailCampaign`, `schedulePost` / `rescheduleScheduledPost`, or blog `setPublishState(..., "scheduled", when)`.
   - `unscheduleCampaignAssetAction`: re-checks `requireAdmin()`, verifies ownership, and calls `unscheduleEmailCampaign`, `cancelScheduledPost`, or blog `setPublishState(..., "draft", null)`.
   - Both revalidate `/marketing/campaigns/${campaignId}`.
4. **Data Assembly (`app/src/app/marketing/campaigns/[id]/page.tsx`):**
   - Loads scheduled/sent/posted dates for emails (`email_campaigns`), social posts (`scheduled_posts`), blog posts (`blog_posts`), Google Business posts (`publishedAt`), and linked Meta ad campaigns (`ad_campaigns`).
   - Attaches a formatted `scheduleBadge` string onto each `CampaignAssetPreviewItem` (shown in List view too) and passes normalized `CampaignCalendarItem[]` into a lightweight `CampaignAssetsWorkspace` switcher wrapping `CampaignAssetList` and `CampaignCalendar`.
5. **UI (`app/src/components/campaigns/CampaignAssetsWorkspace.tsx` + `CampaignCalendar.tsx` + `globals.css`):**
   - Segmented `List | Calendar` toggle using the existing `.ch-seg` styling in the `"What Adonis made"` header.
   - Clean monochrome Mon–Sun month grid highlighting the campaign window, clickable event chips, inline asset preview + Irish-time schedule/reschedule panel, and an unscheduled strip for emails/social/blog assets without a date yet.
   - Strictly adheres to single-primary-button emphasis budget, `<Button loading={...}>` feedback, and zero emojis.

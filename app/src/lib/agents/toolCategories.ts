/**
 * User-facing grouping of Adonis's tools by what they DO, for the tool-access
 * toggles on the Agent detail page (/agents/[key]). This is presentation
 * metadata only — it does not affect what tools an agent has (that's
 * `ORCHESTRATOR_SPECIALIST.toolNames`, specialists/orchestrator.ts) or the
 * write-approval gate (WRITE_TOOLS, @/lib/assistant/tools).
 *
 * `toolCategories.test.ts` pins that these categories cover EXACTLY Adonis's
 * tool set — every tool in one category, no duplicates, nothing listed that
 * Adonis doesn't have — so a tool added to (or removed from) Adonis without a
 * category here is caught by the test, not silently dumped into "Other".
 */
import { MAP_TOOL_NAMES } from "@/lib/adonisMap/names";

export interface ToolCategory {
  key: string;
  label: string;
  tools: string[];
}

export const TOOL_CATEGORIES: ToolCategory[] = [
  {
    key: "leads",
    label: "Leads & follow-up",
    tools: ["list_leads", "get_lead_health", "create_lead", "draft_lead_reply", "set_lead_stage", "log_lead_touch"],
  },
  {
    key: "booking",
    label: "Booking",
    tools: ["offer_slots", "book_consultation"],
  },
  {
    key: "messaging",
    label: "Messaging",
    tools: ["list_recent_messages", "search_messages", "send_client_email", "send_whatsapp", "send_client_whatsapp", "send_dm_reply"],
  },
  {
    key: "ads",
    label: "Ads & social numbers",
    tools: ["get_social_metrics", "get_google_metrics", "list_google_reviews", "reply_to_google_review", "list_ad_campaigns", "search_ad_audience", "get_ad_results", "get_ad_account_performance", "draft_ad_campaign", "launch_ad_campaign", "set_ad_campaign_status", "set_ad_budget", "add_ad_to_campaign", "add_video_ad_to_ad_set", "set_ad_placements", "create_ad", "list_campaign_ads", "set_ads_status", "set_ad_end_date", "set_ad_set_conversion_event", "link_ad_campaign", "list_campaign_offers", "set_offer_sale_dates", "set_offers_on_sale"],
  },
  {
    key: "clients",
    label: "Clients",
    tools: ["get_client", "find_gift_vouchers", "create_client", "update_client"],
  },
  {
    key: "money",
    label: "Money & invoices",
    tools: ["list_invoices", "bundle_invoices", "upload_invoices_to_drive", "financial_summary", "log_payment", "list_client_receipts", "email_receipt"],
  },
  {
    key: "appointments",
    label: "Appointments",
    tools: ["list_appointments", "create_calendar_event", "create_appointment", "cancel_appointment", "reschedule_appointment", "update_therapies"],
  },
  {
    key: "classes",
    label: "Classes & attendance",
    tools: ["list_classes", "create_class", "book_client_into_class", "cancel_class", "cancel_booking", "list_no_shows", "list_lapsed_members"],
  },
  {
    key: "memberships",
    label: "Memberships & packages",
    tools: ["assign_membership", "cancel_membership", "assign_package"],
  },
  {
    key: "coaching",
    label: "Nutrition & workouts",
    tools: ["get_client_nutrition", "add_food", "create_nutrition_plan", "assign_nutrition_plan", "add_exercise", "create_workout_program", "draft_program_from_file", "assign_workout_program"],
  },
  {
    key: "content",
    label: "Content & campaigns",
    tools: [
      "list_blog_posts", "draft_blog_post", "save_blog_post", "publish_blog_post", "draft_carousel",
      "plan_campaign", "create_campaign", "draft_campaign_asset", "approve_campaign_asset", "launch_campaign", "get_campaign", "get_campaign_results",
      "create_social_post", "list_social_posts", "export_social_posts",
      "schedule_social_post", "publish_social_post", "schedule_email_campaign", "schedule_blog_post", "cancel_scheduled_item", "list_schedule",
      "list_website_pages", "read_website_page", "list_website_images", "edit_website_text", "replace_website_image",
      "create_website_page", "publish_website_page",
    ],
  },
  {
    key: "map",
    label: "Business map",
    tools: [...MAP_TOOL_NAMES],
  },
  {
    key: "general",
    label: "General",
    // load_skill sits here rather than in its own category: one read-only
    // tool does not earn a heading in the operator's tool list.
    tools: ["business_overview", "create_form", "load_skill", "read_attached_file"],
  },
];

/**
 * Groups a specific agent's tool names into the categories above, preserving
 * category order and dropping empty categories. Any tool NOT in a category
 * falls into a trailing "Other" bucket so nothing is ever silently lost — the
 * coverage test keeps that bucket empty for Adonis, but it makes the grouping
 * safe for any tool set.
 */
export function groupToolsByCategory(
  toolNames: readonly string[],
): { key: string; label: string; tools: string[] }[] {
  const present = new Set(toolNames);
  const groups = TOOL_CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    tools: c.tools.filter((t) => present.has(t)),
  })).filter((c) => c.tools.length > 0);

  const categorized = new Set(TOOL_CATEGORIES.flatMap((c) => c.tools));
  const other = [...toolNames].filter((t) => !categorized.has(t));
  if (other.length > 0) groups.push({ key: "other", label: "Other", tools: other });
  return groups;
}

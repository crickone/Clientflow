/**
 * Dashboard presets: named starting layouts a user adds as a tab. Plain
 * data, one layout per venue. Slice 1 ships Overview only; slices 3 and 4
 * append the domain presets here.
 *
 * Pure: no DB, no server imports.
 */
import type { Venue, WidgetRef } from "./types";

export type PresetIcon =
  | "LayoutDashboard"
  | "Receipt"
  | "Search"
  | "TrendingUp"
  | "Megaphone"
  | "Mail"
  | "MessagesSquare"
  | "CalendarCheck"
  | "Dumbbell"
  | "Wallet"
  | "Gift"
  | "Images"
  | "Globe"
  | "Binoculars"
  | "Cpu"
  | "Heart";

export interface Preset {
  key: string;
  name: string;
  description: string;
  icon: PresetIcon;
  /** Venues this preset applies to; omitted means both. Its list is empty for any other venue. */
  venues?: readonly Venue[];
  widgets: Record<Venue, WidgetRef[]>;
}

export const ALL_VENUES: readonly Venue[] = ["clinic", "gym"];

export function presetAppliesTo(p: Preset, venue: Venue): boolean {
  return (p.venues ?? ALL_VENUES).includes(venue);
}

export const OVERVIEW_PRESET_KEY = "overview";

/**
 * The Overview widget sets before the 2026-10 dashboard redesign. A saved
 * Overview tab still holding exactly one of these (order and sizes aside) was
 * never customised, so it is moved onto the current preset (see tabs.ts).
 */
/**
 * The Social preset's widgets before Instagram views was added (2026-10-22).
 * A Social tab with exactly these was never customised, so it gets the
 * current preset; anyone's own changes are left alone. Same for both venues.
 */
export const LEGACY_SOCIAL_KEYS: readonly (readonly string[])[] = [
  ["social.fbFollowers", "social.igFollowers", "social.igReach", "social.engagement", "social.followerTrend", "social.topPosts", "social.fbViews", "social.byChannel"],
];

/**
 * The Email preset's widgets before automated & follow-up email widgets were
 * added (2026-12-02). An untouched Email tab holding this exact set moves onto
 * the current preset automatically; customised tabs are left alone.
 */
export const LEGACY_EMAIL_KEYS: readonly (readonly string[])[] = [
  [
    "email.subscribers", "email.openRate", "email.clickRate", "email.credits",
    "email.listGrowth", "email.sendsThisMonth", "email.campaignTable", "email.engagementTrend",
    "email.topLinks", "email.sendTimeHeatmap", "email.deliverability", "email.statusMix",
    "email.suppressions", "email.contactSources",
  ],
];

/**
 * The Sales preset's widgets before the 2026-12-31 split into real customer
 * Sales (orders.*) and Leads & Pipeline (sales.*). An untouched Sales tab
 * holding the old 15 lead-pipeline widgets upgrades cleanly onto the new
 * Sales preset; customised tabs are left alone.
 */
export const LEGACY_SALES_KEYS: readonly (readonly string[])[] = [
  [
    "sales.newLeads", "sales.conversionRate", "sales.wonThisPeriod", "sales.openPipeline",
    "sales.funnel", "sales.stageDistribution", "sales.timeInStage", "sales.leadsBySource",
    "sales.conversionBySource", "sales.conversionByService", "sales.leadsByCampaign",
    "sales.staleLeads", "sales.slaBreaches", "sales.wonLostTrend", "sales.velocity",
  ],
];

/**
 * The Marketing preset's widgets before landing-page views were merged into
 * Campaign scoreboard (2026-12-05) and before ratingGap moved to Competitors
 * in favour of adSpend (2026-12-31). An untouched Marketing tab holding either
 * set upgrades cleanly without losing anyone's customisations.
 */
export const LEGACY_MARKETING_KEYS: readonly (readonly string[])[] = [
  [
    "marketing.activeCampaigns", "marketing.campaignLeads", "marketing.blendedCac", "marketing.roas",
    "marketing.scoreboard", "marketing.landingFunnel", "marketing.formSubmissions",
    "marketing.visitorsTrend", "marketing.ratingGap", "marketing.trafficSources",
    "marketing.upcomingSends", "marketing.seasonalDates",
  ],
  [
    "marketing.activeCampaigns", "marketing.campaignLeads", "marketing.blendedCac", "marketing.roas",
    "marketing.scoreboard", "marketing.visitorsTrend", "marketing.formSubmissions",
    "marketing.trafficSources", "marketing.upcomingSends", "marketing.seasonalDates",
    "marketing.ratingGap",
  ],
];

/**
 * The Finance preset's widgets before the 2026-12-31 alignment (gyms gained
 * total payments received & trend; clinics moved top-buyer ranking to Sales).
 */
export const LEGACY_FINANCE_KEYS: Record<Venue, readonly (readonly string[])[]> = {
  clinic: [
    [
      "finance.revenue", "overview.cashToday", "overview.deferredRevenue", "finance.avgSpend",
      "finance.revenueTrend", "finance.byMethod", "finance.byService", "finance.topClients",
      "finance.packages", "finance.vouchers",
    ],
  ],
  gym: [
    [
      "overview.mrr", "overview.activeMembers", "finance.churn",
      "finance.membersGainedLost", "finance.renewals", "finance.vouchers",
    ],
  ],
};

/**
 * The Competitors preset's widgets before activeAdsCount joined the top KPI
 * row and researchSpend moved beside activeAds (2026-12-31).
 */
export const LEGACY_COMPETITORS_KEYS: readonly (readonly string[])[] = [
  [
    "marketing.ratingGap", "competitors.reviewGap", "competitors.newAds", "competitors.researchSpend",
    "competitors.ratingTrend", "competitors.reviewVelocity", "competitors.recentReviews",
    "competitors.activity", "competitors.activeAds",
  ],
];

export const LEGACY_OVERVIEW_KEYS: Record<Venue, readonly (readonly string[])[]> = {
  clinic: [
    [
      "overview.todaysBookings", "overview.todaysEarnings", "overview.cashToday", "overview.deferredRevenue",
      "overview.activeClients", "overview.plansExpiring", "overview.newLeads", "overview.unreadMessages",
      "overview.todaysSchedule", "overview.recentActivity", "overview.revenueTrend", "overview.pipelineSnapshot",
      "overview.upcomingPosts",
    ],
    // The clinic Overview from the 2026-10 redesign until 2026-12.
    [
      "overview.todaysSchedule", "overview.money", "overview.needsYou", "overview.people",
      "overview.revenueTrend", "overview.pipelineSnapshot", "overview.upcomingPosts",
    ],
  ],
  gym: [
    [
      "overview.activeMembers", "overview.mrr", "overview.classesThisWeek", "overview.attendance",
      "overview.newLeads", "overview.unreadMessages", "overview.pipelineSnapshot", "overview.todaysClasses",
      "overview.recentActivity", "overview.revenueTrend", "overview.upcomingPosts",
    ],
    // The gym Overview from the 2026-10 redesign until 2026-12.
    [
      "overview.activeMembers", "overview.mrr", "overview.classesThisWeek", "overview.attendance",
      "overview.needsYou", "overview.newLeads", "overview.unreadMessages", "overview.pipelineSnapshot",
      "overview.todaysClasses", "overview.recentActivity", "overview.revenueTrend", "overview.upcomingPosts",
    ],
  ],
};

export const PRESETS: Preset[] = [
  {
    key: OVERVIEW_PRESET_KEY,
    name: "Overview",
    description: "Today at a glance: bookings, leads, messages, revenue.",
    icon: "LayoutDashboard",
    widgets: {
      // Clinics (2026-12), the same shape as the gym: Appointments today
      // beside Needs attention, today's money in one strip under them, then
      // the rest in their old order (People beside Revenue trend so the row
      // is full). The strip replaces the money tile; Needs attention replaces
      // needsYou. Saved clinic Overview tabs were moved onto this once
      // (migration 0015, resetClinicOverview below).
      clinic: [
        { key: "overview.todaysSchedule", size: "M" },
        { key: "overview.attention", size: "M" },
        { key: "overview.moneyToday", size: "XL" },
        { key: "overview.people", size: "S" },
        { key: "overview.revenueTrend", size: "L" },
        { key: "overview.pipelineSnapshot", size: "M" },
        { key: "overview.upcomingPosts", size: "M" },
      ],
      // Gyms (2026-12): the day first. Classes today beside Needs attention,
      // the month's figures in one strip under them, then the rest in their
      // old order. The strip replaces the activeMembers, mrr and attendance
      // tiles; Needs attention replaces needsYou. Saved gym Overview tabs were
      // moved onto this once (migration 0014, resetGymOverview below).
      gym: [
        { key: "overview.todaysClasses", size: "M" },
        { key: "overview.attention", size: "M" },
        { key: "overview.thisMonth", size: "XL" },
        { key: "overview.newLeads", size: "S" },
        { key: "overview.unreadMessages", size: "S" },
        { key: "overview.pipelineSnapshot", size: "M" },
        { key: "overview.classesThisWeek", size: "S" },
        { key: "overview.recentActivity", size: "L" },
        { key: "overview.revenueTrend", size: "XL" },
        { key: "overview.upcomingPosts", size: "M" },
      ],
    },
  },
  {
    key: "sales",
    name: "Sales",
    description: "Real customer sales: who bought, what they bought, how they paid and payment types.",
    icon: "Receipt",
    widgets: {
      clinic: [
        { key: "orders.totalSales", size: "S" },
        { key: "orders.transactionCount", size: "S" },
        { key: "orders.buyers", size: "S" },
        { key: "orders.avgSale", size: "S" },
        { key: "orders.trend", size: "XL" },
        { key: "orders.byCategory", size: "M" },
        { key: "orders.byMethod", size: "M" },
        { key: "orders.byPaymentType", size: "M" },
        { key: "orders.topCustomers", size: "M" },
        { key: "orders.recentSales", size: "XL" },
      ],
      gym: [
        { key: "orders.totalSales", size: "S" },
        { key: "orders.transactionCount", size: "S" },
        { key: "orders.buyers", size: "S" },
        { key: "orders.avgSale", size: "S" },
        { key: "orders.trend", size: "XL" },
        { key: "orders.byCategory", size: "M" },
        { key: "orders.byMethod", size: "M" },
        { key: "orders.byPaymentType", size: "M" },
        { key: "orders.topCustomers", size: "M" },
        { key: "orders.recentSales", size: "XL" },
      ],
    },
  },
  {
    key: "leads",
    name: "Leads & Pipeline",
    description: "Pipeline health, conversion, speed to reply and where your best leads come from.",
    icon: "TrendingUp",
    widgets: {
      clinic: [
        { key: "sales.newLeads", size: "S" },
        { key: "sales.conversionRate", size: "S" },
        { key: "sales.wonThisPeriod", size: "S" },
        { key: "sales.openPipeline", size: "S" },
        { key: "sales.funnel", size: "XL" },
        { key: "sales.stageDistribution", size: "M" },
        { key: "sales.timeInStage", size: "M" },
        { key: "sales.leadsBySource", size: "M" },
        { key: "sales.conversionBySource", size: "M" },
        { key: "sales.conversionByService", size: "M" },
        { key: "sales.leadsByCampaign", size: "M" },
        { key: "sales.staleLeads", size: "L" },
        { key: "sales.slaBreaches", size: "S" },
        { key: "sales.wonLostTrend", size: "L" },
        { key: "sales.velocity", size: "S" },
      ],
      gym: [
        { key: "sales.newLeads", size: "S" },
        { key: "sales.conversionRate", size: "S" },
        { key: "sales.wonThisPeriod", size: "S" },
        { key: "sales.openPipeline", size: "S" },
        { key: "sales.funnel", size: "XL" },
        { key: "sales.stageDistribution", size: "M" },
        { key: "sales.timeInStage", size: "M" },
        { key: "sales.leadsBySource", size: "M" },
        { key: "sales.conversionBySource", size: "M" },
        { key: "sales.conversionByService", size: "M" },
        { key: "sales.leadsByCampaign", size: "M" },
        { key: "sales.staleLeads", size: "L" },
        { key: "sales.slaBreaches", size: "S" },
        { key: "sales.wonLostTrend", size: "L" },
        { key: "sales.velocity", size: "S" },
      ],
    },
  },
  {
    key: "marketing",
    name: "Marketing",
    description: "Campaign returns, ad spend, website traffic and what is coming up.",
    icon: "Megaphone",
    widgets: {
      clinic: [
        { key: "marketing.activeCampaigns", size: "S" },
        { key: "marketing.campaignLeads", size: "S" },
        { key: "marketing.blendedCac", size: "S" },
        { key: "marketing.roas", size: "S" },
        { key: "marketing.scoreboard", size: "XL" },
        { key: "marketing.visitorsTrend", size: "L" },
        { key: "marketing.formSubmissions", size: "S" },
        { key: "marketing.trafficSources", size: "M" },
        { key: "marketing.upcomingSends", size: "M" },
        { key: "marketing.adSpend", size: "M" },
        { key: "marketing.seasonalDates", size: "M" },
      ],
      gym: [
        { key: "marketing.activeCampaigns", size: "S" },
        { key: "marketing.campaignLeads", size: "S" },
        { key: "marketing.blendedCac", size: "S" },
        { key: "marketing.roas", size: "S" },
        { key: "marketing.scoreboard", size: "XL" },
        { key: "marketing.visitorsTrend", size: "L" },
        { key: "marketing.formSubmissions", size: "S" },
        { key: "marketing.trafficSources", size: "M" },
        { key: "marketing.upcomingSends", size: "M" },
        { key: "marketing.adSpend", size: "M" },
        { key: "marketing.seasonalDates", size: "M" },
      ],
    },
  },
  {
    key: "email",
    name: "Email",
    description: "Automated follow-ups, list health, campaign results and deliverability.",
    icon: "Mail",
    widgets: {
      clinic: [
        { key: "email.subscribers", size: "S" },
        { key: "email.automatedSent", size: "S" },
        { key: "email.openRate", size: "S" },
        { key: "email.clickRate", size: "S" },
        { key: "email.automatedActivity", size: "XL" },
        { key: "email.automatedByFlow", size: "M" },
        { key: "email.sendsThisMonth", size: "S" },
        { key: "email.credits", size: "S" },
        { key: "email.listGrowth", size: "XL" },
        { key: "email.campaignTable", size: "XL" },
        { key: "email.engagementTrend", size: "XL" },
        { key: "email.topLinks", size: "M" },
        { key: "email.sendTimeHeatmap", size: "M" },
        { key: "email.deliverability", size: "M" },
        { key: "email.statusMix", size: "M" },
        { key: "email.suppressions", size: "M" },
        { key: "email.contactSources", size: "M" },
      ],
      gym: [
        { key: "email.subscribers", size: "S" },
        { key: "email.automatedSent", size: "S" },
        { key: "email.openRate", size: "S" },
        { key: "email.clickRate", size: "S" },
        { key: "email.automatedActivity", size: "XL" },
        { key: "email.automatedByFlow", size: "M" },
        { key: "email.sendsThisMonth", size: "S" },
        { key: "email.credits", size: "S" },
        { key: "email.listGrowth", size: "XL" },
        { key: "email.campaignTable", size: "XL" },
        { key: "email.engagementTrend", size: "XL" },
        { key: "email.topLinks", size: "M" },
        { key: "email.sendTimeHeatmap", size: "M" },
        { key: "email.deliverability", size: "M" },
        { key: "email.statusMix", size: "M" },
        { key: "email.suppressions", size: "M" },
        { key: "email.contactSources", size: "M" },
      ],
    },
  },
  {
    key: "communication",
    name: "Communication",
    description: "Inbox volume, how fast you reply and what people ask about.",
    icon: "MessagesSquare",
    widgets: {
      clinic: [
        { key: "communication.unread", size: "S" },
        { key: "communication.inbound", size: "S" },
        { key: "communication.firstResponse", size: "S" },
        { key: "communication.autoReplyRate", size: "S" },
        { key: "communication.inOutTrend", size: "L" },
        { key: "communication.priorityMix", size: "S" },
        { key: "communication.byChannel", size: "M" },
        { key: "communication.responseByChannel", size: "M" },
        { key: "communication.triageCategories", size: "M" },
        { key: "communication.busiestHours", size: "M" },
        { key: "communication.awaitingReply", size: "XL" },
        { key: "communication.topTags", size: "M" },
        { key: "communication.automations", size: "M" },
      ],
      gym: [
        { key: "communication.unread", size: "S" },
        { key: "communication.inbound", size: "S" },
        { key: "communication.firstResponse", size: "S" },
        { key: "communication.autoReplyRate", size: "S" },
        { key: "communication.inOutTrend", size: "L" },
        { key: "communication.priorityMix", size: "S" },
        { key: "communication.byChannel", size: "M" },
        { key: "communication.responseByChannel", size: "M" },
        { key: "communication.triageCategories", size: "M" },
        { key: "communication.busiestHours", size: "M" },
        { key: "communication.awaitingReply", size: "XL" },
        { key: "communication.topTags", size: "M" },
        { key: "communication.automations", size: "M" },
      ],
    },
  },
  {
    key: "frontdesk",
    name: "Front desk",
    description: "Today's diary, no-shows, busy times and what needs a nudge.",
    icon: "CalendarCheck",
    venues: ["clinic"],
    widgets: {
      clinic: [
        { key: "overview.todaysBookings", size: "S" },
        { key: "frontdesk.weekBookings", size: "S" },
        { key: "frontdesk.noShowRate", size: "S" },
        { key: "frontdesk.cancellationRate", size: "S" },
        { key: "overview.todaysSchedule", size: "L" },
        { key: "frontdesk.birthdays", size: "S" },
        { key: "frontdesk.utilisation", size: "M" },
        { key: "frontdesk.busiestTimes", size: "M" },
        { key: "frontdesk.sessionsByService", size: "M" },
        { key: "frontdesk.newVsReturning", size: "M" },
        { key: "frontdesk.cancelLeadTime", size: "M" },
        { key: "frontdesk.creditsExpiring", size: "M" },
      ],
      gym: [],
    },
  },
  {
    key: "classes",
    name: "Classes",
    description: "Fill, attendance and who has gone quiet.",
    icon: "Dumbbell",
    venues: ["gym"],
    widgets: {
      clinic: [],
      gym: [
        { key: "overview.classesThisWeek", size: "S" },
        { key: "classes.avgFill", size: "S" },
        { key: "classes.attendanceRate", size: "S" },
        { key: "classes.noShows", size: "S" },
        { key: "overview.todaysClasses", size: "L" },
        { key: "classes.newBookings", size: "S" },
        { key: "classes.fillByType", size: "M" },
        { key: "classes.fillBySlot", size: "M" },
        { key: "classes.instructors", size: "M" },
        { key: "classes.fullClasses", size: "M" },
        { key: "classes.inactiveMembers", size: "M" },
      ],
    },
  },
  {
    key: "finance",
    name: "Finance",
    description: "Cashflow, deferred liabilities, service accounting, recurring memberships, churn and renewals.",
    icon: "Wallet",
    widgets: {
      clinic: [
        { key: "finance.revenue", size: "S" },
        { key: "overview.cashToday", size: "S" },
        { key: "overview.deferredRevenue", size: "S" },
        { key: "finance.avgSpend", size: "S" },
        { key: "finance.revenueTrend", size: "XL" },
        { key: "finance.byService", size: "M" },
        { key: "finance.packages", size: "M" },
        { key: "finance.vouchers", size: "M" },
        { key: "finance.byMethod", size: "M" },
      ],
      gym: [
        { key: "finance.revenue", size: "S" },
        { key: "overview.mrr", size: "S" },
        { key: "overview.activeMembers", size: "S" },
        { key: "finance.churn", size: "S" },
        { key: "finance.revenueTrend", size: "XL" },
        { key: "finance.membersGainedLost", size: "XL" },
        { key: "finance.renewals", size: "M" },
        { key: "finance.vouchers", size: "M" },
      ],
    },
  },
  {
    key: "vouchers",
    name: "Gift Vouchers",
    description: "Total bought vs redeemed, live outstanding balances, redemption rate and recent voucher activity.",
    icon: "Gift",
    widgets: {
      clinic: [
        { key: "vouchers.sold", size: "S" },
        { key: "vouchers.redeemed", size: "S" },
        { key: "vouchers.outstanding", size: "S" },
        { key: "vouchers.redemptionRate", size: "S" },
        { key: "vouchers.boughtVsRedeemedTrend", size: "XL" },
        { key: "vouchers.byChannel", size: "M" },
        { key: "vouchers.statusMix", size: "M" },
        { key: "vouchers.recentActivity", size: "XL" },
      ],
      gym: [
        { key: "vouchers.sold", size: "S" },
        { key: "vouchers.redeemed", size: "S" },
        { key: "vouchers.outstanding", size: "S" },
        { key: "vouchers.redemptionRate", size: "S" },
        { key: "vouchers.boughtVsRedeemedTrend", size: "XL" },
        { key: "vouchers.byChannel", size: "M" },
        { key: "vouchers.statusMix", size: "M" },
        { key: "vouchers.recentActivity", size: "XL" },
      ],
    },
  },
  {
    key: "content",
    name: "Content Studio",
    description: "Publishing cadence, scheduled posts, failures, designs and blog pipeline.",
    icon: "Images",
    widgets: {
      clinic: [
        { key: "content.published", size: "S" },
        { key: "content.scheduled", size: "S" },
        { key: "content.failed", size: "S" },
        { key: "content.blogPublished", size: "S" },
        { key: "content.calendar", size: "XL" },
        { key: "content.byPlatform", size: "M" },
        { key: "content.failedList", size: "M" },
        { key: "content.recentDesigns", size: "L" },
        { key: "content.library", size: "S" },
        { key: "content.blogPipeline", size: "M" },
      ],
      gym: [
        { key: "content.published", size: "S" },
        { key: "content.scheduled", size: "S" },
        { key: "content.failed", size: "S" },
        { key: "content.blogPublished", size: "S" },
        { key: "content.calendar", size: "XL" },
        { key: "content.byPlatform", size: "M" },
        { key: "content.failedList", size: "M" },
        { key: "content.recentDesigns", size: "L" },
        { key: "content.library", size: "S" },
        { key: "content.blogPipeline", size: "M" },
      ],
    },
  },
  {
    key: "website",
    name: "Website",
    description: "Visitors, top pages, sources and enquiries.",
    icon: "Globe",
    widgets: {
      clinic: [
        { key: "website.visitors", size: "S" },
        { key: "website.pageViews", size: "S" },
        { key: "website.submissions", size: "S" },
        { key: "website.enquiryRate", size: "S" },
        { key: "website.trafficTrend", size: "XL" },
        { key: "website.topPages", size: "M" },
        { key: "website.sources", size: "M" },
        { key: "website.submissionsByForm", size: "M" },
        { key: "website.blogViews", size: "M" },
        { key: "website.recentEdits", size: "L" },
        { key: "website.requests", size: "S" },
      ],
      gym: [
        { key: "website.visitors", size: "S" },
        { key: "website.pageViews", size: "S" },
        { key: "website.submissions", size: "S" },
        { key: "website.enquiryRate", size: "S" },
        { key: "website.trafficTrend", size: "XL" },
        { key: "website.topPages", size: "M" },
        { key: "website.sources", size: "M" },
        { key: "website.submissionsByForm", size: "M" },
        { key: "website.blogViews", size: "M" },
        { key: "website.recentEdits", size: "L" },
        { key: "website.requests", size: "S" },
      ],
    },
  },
  {
    key: "competitors",
    name: "Competitors",
    description: "How you compare locally, and what competitors are doing.",
    icon: "Binoculars",
    widgets: {
      clinic: [
        { key: "marketing.ratingGap", size: "S" },
        { key: "competitors.reviewGap", size: "S" },
        { key: "competitors.newAds", size: "S" },
        { key: "competitors.activeAdsCount", size: "S" },
        { key: "competitors.ratingTrend", size: "XL" },
        { key: "competitors.reviewVelocity", size: "M" },
        { key: "competitors.recentReviews", size: "M" },
        { key: "competitors.activity", size: "XL" },
        { key: "competitors.activeAds", size: "L" },
        { key: "competitors.researchSpend", size: "S" },
      ],
      gym: [
        { key: "marketing.ratingGap", size: "S" },
        { key: "competitors.reviewGap", size: "S" },
        { key: "competitors.newAds", size: "S" },
        { key: "competitors.activeAdsCount", size: "S" },
        { key: "competitors.ratingTrend", size: "XL" },
        { key: "competitors.reviewVelocity", size: "M" },
        { key: "competitors.recentReviews", size: "M" },
        { key: "competitors.activity", size: "XL" },
        { key: "competitors.activeAds", size: "L" },
        { key: "competitors.researchSpend", size: "S" },
      ],
    },
  },
  {
    key: "google",
    name: "Google",
    description: "Your Google listing, reviews, the searches that find you, and visits to your website.",
    icon: "Search",
    widgets: {
      clinic: [
        { key: "google.profileViews", size: "S" },
        { key: "google.calls", size: "S" },
        { key: "google.websiteClicks", size: "S" },
        { key: "google.rating", size: "S" },
        { key: "google.viewsTrend", size: "XL" },
        { key: "google.actions", size: "M" },
        { key: "google.searchTerms", size: "M" },
        { key: "google.reviewsToAnswer", size: "S" },
        { key: "google.directions", size: "S" },
        { key: "google.recentReviews", size: "M" },
        { key: "google.searchClicks", size: "S" },
        { key: "google.siteSessions", size: "S" },
        { key: "google.searchQueries", size: "L" },
        { key: "google.siteChannels", size: "M" },
        { key: "google.siteTrend", size: "XL" },
      ],
      gym: [
        { key: "google.profileViews", size: "S" },
        { key: "google.calls", size: "S" },
        { key: "google.websiteClicks", size: "S" },
        { key: "google.rating", size: "S" },
        { key: "google.viewsTrend", size: "XL" },
        { key: "google.actions", size: "M" },
        { key: "google.searchTerms", size: "M" },
        { key: "google.reviewsToAnswer", size: "S" },
        { key: "google.directions", size: "S" },
        { key: "google.recentReviews", size: "M" },
        { key: "google.searchClicks", size: "S" },
        { key: "google.siteSessions", size: "S" },
        { key: "google.searchQueries", size: "L" },
        { key: "google.siteChannels", size: "M" },
        { key: "google.siteTrend", size: "XL" },
      ],
    },
  },
  {
    key: "social",
    name: "Social Media",
    description: "Facebook and Instagram: followers, reach, engagement and your best posts.",
    icon: "Heart",
    widgets: {
      clinic: [
        { key: "social.fbFollowers", size: "S" },
        { key: "social.igFollowers", size: "S" },
        { key: "social.igReach", size: "S" },
        { key: "social.engagement", size: "S" },
        { key: "social.followerTrend", size: "XL" },
        { key: "social.topPosts", size: "L" },
        { key: "social.fbViews", size: "S" },
        { key: "social.igViews", size: "S" },
        { key: "social.byChannel", size: "M" },
      ],
      gym: [
        { key: "social.fbFollowers", size: "S" },
        { key: "social.igFollowers", size: "S" },
        { key: "social.igReach", size: "S" },
        { key: "social.engagement", size: "S" },
        { key: "social.followerTrend", size: "XL" },
        { key: "social.topPosts", size: "L" },
        { key: "social.fbViews", size: "S" },
        { key: "social.igViews", size: "S" },
        { key: "social.byChannel", size: "M" },
      ],
    },
  },
  {
    key: "ai",
    name: "AI & Usage",
    description: "What AI costs this month and where it goes.",
    icon: "Cpu",
    widgets: {
      clinic: [
        { key: "ai.spendVsCap", size: "M" },
        { key: "ai.projected", size: "S" },
        { key: "ai.agentRuns", size: "S" },
        { key: "ai.byAgent", size: "M" },
        { key: "ai.byModel", size: "M" },
        { key: "ai.dailySpend", size: "XL" },
        { key: "ai.topDrivers", size: "M" },
        { key: "ai.mediaSpend", size: "M" },
      ],
      gym: [
        { key: "ai.spendVsCap", size: "M" },
        { key: "ai.projected", size: "S" },
        { key: "ai.agentRuns", size: "S" },
        { key: "ai.byAgent", size: "M" },
        { key: "ai.byModel", size: "M" },
        { key: "ai.dailySpend", size: "XL" },
        { key: "ai.topDrivers", size: "M" },
        { key: "ai.mediaSpend", size: "M" },
      ],
    },
  },
];

export const PRESET_BY_KEY: Map<string, Preset> = new Map(PRESETS.map((p) => [p.key, p]));

/** A fresh copy of a preset's layout for a venue, or null for an unknown preset. */
export function presetWidgets(key: string, venue: Venue): WidgetRef[] | null {
  const p = PRESET_BY_KEY.get(key);
  return p && presetAppliesTo(p, venue) ? p.widgets[venue].map((r) => ({ ...r })) : null;
}

/**
 * Widgets the 2026-12 gym Overview replaced: the This month strip shows the
 * first three, Needs attention the last. Moving a saved gym Overview onto the
 * current preset drops these rather than keeping them as extras.
 */
export const GYM_OVERVIEW_REPLACED: readonly string[] = [
  "overview.activeMembers",
  "overview.mrr",
  "overview.attendance",
  "overview.needsYou",
];

/**
 * A saved gym Overview moved onto the current preset: the preset's widgets in
 * its order and sizes, then every other widget the business had added, in its
 * saved order with its saved size. Replaced widgets (GYM_OVERVIEW_REPLACED)
 * and keys `known` rejects (no longer in the catalog) are dropped, and the
 * result holds at most `max` widgets. Running it on its own output changes
 * nothing. Pure.
 */
export function resetGymOverview(saved: readonly WidgetRef[], known: (key: string) => boolean, max: number): WidgetRef[] {
  return resetOverview("gym", GYM_OVERVIEW_REPLACED, saved, known, max);
}

/**
 * Widgets the 2026-12 clinic Overview replaced: the Today strip shows the
 * money tile's figures, Needs attention the daily brief.
 */
export const CLINIC_OVERVIEW_REPLACED: readonly string[] = ["overview.money", "overview.needsYou"];

/** resetGymOverview for a clinic: the clinic preset first, CLINIC_OVERVIEW_REPLACED dropped. Pure. */
export function resetClinicOverview(saved: readonly WidgetRef[], known: (key: string) => boolean, max: number): WidgetRef[] {
  return resetOverview("clinic", CLINIC_OVERVIEW_REPLACED, saved, known, max);
}

function resetOverview(
  venue: Venue,
  replaced: readonly string[],
  saved: readonly WidgetRef[],
  known: (key: string) => boolean,
  max: number,
): WidgetRef[] {
  const preset = presetWidgets(OVERVIEW_PRESET_KEY, venue)!;
  const inPreset = new Set(preset.map((r) => r.key));
  const extras = saved
    .filter((r) => !!r && typeof r.key === "string" && !inPreset.has(r.key) && !replaced.includes(r.key) && known(r.key))
    .map((r) => ({ ...r }));
  return [...preset, ...extras].slice(0, Math.max(max, preset.length));
}

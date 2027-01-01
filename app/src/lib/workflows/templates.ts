import {
  defaultSettingsForTrigger,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "./model";

export interface WorkflowTemplate {
  id: string;
  name: string;
  category: "Leads" | "Appointments" | "Sales" | "Retention" | "Integrations";
  description: string;
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  settings: WorkflowSettings;
  steps: WorkflowStep[];
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "new_lead_speed_to_lead",
    name: "New lead instant follow-up",
    category: "Leads",
    description: "Text new enquiries right away on WhatsApp (or email if no phone), create a call task for staff, and follow up 24 hours later.",
    triggerType: "lead.created",
    triggerConfig: { source: "any" },
    settings: defaultSettingsForTrigger("lead.created"),
    steps: [
      {
        id: "tpl_branch_phone",
        type: "branch",
        label: "Has phone number?",
        config: {
          match: "all",
          conditions: [{ id: "c1", field: "has_phone", operator: "is_true" }],
          yesLabel: "Has phone",
          noLabel: "Email only",
          yesSteps: [
            {
              id: "tpl_wa_1",
              type: "send_whatsapp",
              label: "Instant WhatsApp hello",
              config: {
                message:
                  "Hi {{first_name}}, thanks for enquiring with {{business_name}}! Would you like to pop in for a quick visit or have a 5-minute chat about getting started?",
                fallbackToEmail: true,
                fallbackSubject: "Thanks for getting in touch with {{business_name}}",
                respectSendingHours: true,
              },
            },
          ],
          noSteps: [
            {
              id: "tpl_email_1",
              type: "send_email",
              label: "Instant welcome email",
              config: {
                subject: "Thanks for reaching out, {{first_name}}",
                body: "Hi {{first_name}},\n\nThanks for getting in touch with {{business_name}}. Reply directly to this email with the best time to reach you and we will get you sorted.\n\nTalk soon,\n{{business_name}}",
                requireMarketingConsent: false,
                includeUnsubscribe: false,
              },
            },
          ],
        },
      },
      {
        id: "tpl_task_1",
        type: "create_task",
        label: "Create callback task",
        config: {
          title: "Call new lead: {{full_name}}",
          description: "Source: {{lead_source}}\nInterest: {{therapy_interest}}\nPhone: {{phone}}",
          priority: "high",
          dueInDays: 0,
          assigneeUserId: null,
          tags: ["lead", "call"],
        },
      },
      {
        id: "tpl_delay_1",
        type: "delay",
        label: "Wait 1 day",
        config: { mode: "after", value: 1, unit: "days", respectSendingHours: true },
      },
      {
        id: "tpl_wa_2",
        type: "send_whatsapp",
        label: "Day 1 check-in",
        config: {
          message: "Hi {{first_name}}, just checking in from {{business_name}} in case yesterday was busy. Happy to answer any questions whenever suits.",
          fallbackToEmail: true,
          fallbackSubject: "Quick check-in from {{business_name}}",
          respectSendingHours: true,
        },
      },
    ],
  },
  {
    id: "missed_call_recovery",
    name: "No answer follow-up",
    category: "Leads",
    description: "When a lead moves to No answer, send a polite WhatsApp, wait 2 days, nudge once more, then move to Long-term nurture.",
    triggerType: "lead.stage_changed",
    triggerConfig: { stageRef: "key:no_answer" },
    settings: defaultSettingsForTrigger("lead.stage_changed"),
    steps: [
      {
        id: "tpl_na_wa1",
        type: "send_whatsapp",
        label: "Sorry we missed you",
        config: {
          message: "Hi {{first_name}}, just tried giving you a quick call from {{business_name}}. Reply here if texting is easier!",
          fallbackToEmail: true,
          fallbackSubject: "Sorry we missed you, {{first_name}}",
          respectSendingHours: true,
        },
      },
      {
        id: "tpl_na_d1",
        type: "delay",
        label: "Wait 2 days",
        config: { mode: "after", value: 2, unit: "days", respectSendingHours: true },
      },
      {
        id: "tpl_na_wa2",
        type: "send_whatsapp",
        label: "Second follow-up",
        config: {
          message: "Hi {{first_name}}, still happy to help whenever you're ready. Just drop a quick reply if you'd like to book in.",
          fallbackToEmail: false,
          respectSendingHours: true,
        },
      },
      {
        id: "tpl_na_d2",
        type: "delay",
        label: "Wait 5 days",
        config: { mode: "after", value: 5, unit: "days", respectSendingHours: false },
      },
      {
        id: "tpl_na_move",
        type: "move_lead_stage",
        label: "Move to Long-term nurture",
        config: { stageRef: "key:nurture" },
      },
    ],
  },
  {
    id: "voucher_purchase_onboarding",
    name: "Purchase onboarding & team alert",
    category: "Sales",
    description: "When someone buys an offer, voucher, or package, send a warm thank-you, tag them as a buyer, and create a welcome task.",
    triggerType: "offer.purchased",
    triggerConfig: { offerId: null },
    settings: defaultSettingsForTrigger("offer.purchased"),
    steps: [
      {
        id: "tpl_buy_tag",
        type: "add_tag",
        label: "Tag as buyer",
        config: { tag: "customer" },
      },
      {
        id: "tpl_buy_wa",
        type: "send_whatsapp",
        label: "Thank-you message",
        config: {
          message: "Hi {{first_name}}, thank you for choosing {{business_name}} ({{offer_name}})! Reply here anytime if you'd like help booking your first session.",
          fallbackToEmail: true,
          fallbackSubject: "Thank you for your order from {{business_name}}",
          respectSendingHours: true,
        },
      },
      {
        id: "tpl_buy_notify",
        type: "notify_staff",
        label: "Alert team of sale",
        config: {
          userId: null,
          title: "New purchase: {{offer_name}}",
          body: "{{full_name}} just purchased {{offer_name}} ({{amount}}).",
          alsoSendWhatsApp: false,
        },
      },
      {
        id: "tpl_buy_task",
        type: "create_task",
        label: "Create onboarding check-in",
        config: {
          title: "Check {{full_name}} has booked ({{offer_name}})",
          description: "Purchased {{offer_name}}. Ensure first session is booked.",
          priority: "medium",
          dueInDays: 2,
          assigneeUserId: null,
          tags: ["onboarding"],
        },
      },
    ],
  },
  {
    id: "appointment_confirm_remind",
    name: "Appointment confirmation & reminders",
    category: "Appointments",
    description: "Confirm 1-to-1 appointments immediately and send automatic 24-hour and 2-hour WhatsApp reminders.",
    triggerType: "appointment.booked",
    triggerConfig: { therapyId: null },
    settings: defaultSettingsForTrigger("appointment.booked"),
    steps: [
      {
        id: "tpl_appt_confirm",
        type: "send_whatsapp",
        label: "Instant confirmation",
        config: {
          message:
            "Hi {{first_name}}, your {{treatment}} appointment at {{business_name}} is confirmed for {{appointment_day}} at {{appointment_time}}.",
          fallbackToEmail: true,
          fallbackSubject: "Confirmed: {{treatment}} on {{appointment_day}}",
          respectSendingHours: false,
        },
      },
      {
        id: "tpl_appt_d24",
        type: "delay",
        label: "24 hours before appointment",
        config: { mode: "before_event", value: 24, unit: "hours", skipIfPassed: true },
      },
      {
        id: "tpl_appt_r24",
        type: "send_whatsapp",
        label: "24h reminder",
        config: {
          message:
            "Hi {{first_name}}, quick reminder about your {{treatment}} appointment tomorrow ({{appointment_day}}) at {{appointment_time}} with {{business_name}}.",
          fallbackToEmail: true,
          fallbackSubject: "Reminder: {{treatment}} tomorrow at {{appointment_time}}",
          respectSendingHours: false,
        },
      },
      {
        id: "tpl_appt_d2",
        type: "delay",
        label: "2 hours before appointment",
        config: { mode: "before_event", value: 2, unit: "hours", skipIfPassed: true },
      },
      {
        id: "tpl_appt_r2",
        type: "send_whatsapp",
        label: "2h reminder",
        config: {
          message: "See you soon, {{first_name}}! Your {{treatment}} session at {{business_name}} is at {{appointment_time}} today.",
          fallbackToEmail: false,
          respectSendingHours: false,
        },
      },
    ],
  },
  {
    id: "post_appointment_review",
    name: "Post-appointment follow-up",
    category: "Appointments",
    description: "Wait 2 hours after a completed appointment, then check how the session went.",
    triggerType: "appointment.completed",
    triggerConfig: { therapyId: null },
    settings: defaultSettingsForTrigger("appointment.completed"),
    steps: [
      {
        id: "tpl_comp_d1",
        type: "delay",
        label: "Wait 2 hours",
        config: { mode: "after", value: 2, unit: "hours", respectSendingHours: true },
      },
      {
        id: "tpl_comp_wa",
        type: "send_whatsapp",
        label: "Ask how session went",
        config: {
          message: "Hi {{first_name}}, thanks for coming in for your {{treatment}} today at {{business_name}}! How are you feeling after the session?",
          fallbackToEmail: true,
          fallbackSubject: "Thanks for visiting {{business_name}}",
          respectSendingHours: true,
        },
      },
    ],
  },
  {
    id: "abandoned_checkout_recovery",
    name: "Abandoned checkout recovery",
    category: "Sales",
    description: "Remind people who started checkout without finishing, with a direct link back to the offer.",
    triggerType: "checkout.abandoned",
    triggerConfig: { offerId: null },
    settings: defaultSettingsForTrigger("checkout.abandoned"),
    steps: [
      {
        id: "tpl_ab_wa",
        type: "send_whatsapp",
        label: "Checkout reminder",
        config: {
          message:
            "Hi {{first_name}}, noticed you didn't finish booking {{offer_name}} at {{business_name}}. Here's your direct link if you'd still like to grab it: {{offer_link}}",
          fallbackToEmail: true,
          fallbackSubject: "Still interested in {{offer_name}}?",
          respectSendingHours: true,
        },
      },
      {
        id: "tpl_ab_d1",
        type: "delay",
        label: "Wait 24 hours",
        config: { mode: "after", value: 24, unit: "hours", respectSendingHours: true },
      },
      {
        id: "tpl_ab_email",
        type: "send_email",
        label: "Final email reminder",
        config: {
          subject: "Your link for {{offer_name}} is still open",
          body: "Hi {{first_name}},\n\nIf you had any questions about {{offer_name}}, just reply to this email. Otherwise you can pick up right where you left off:\n\n{{offer_link}}\n\nBest,\n{{business_name}}",
          requireMarketingConsent: false,
          includeUnsubscribe: false,
        },
      },
    ],
  },
  {
    id: "zapier_inbound_to_lead",
    name: "Zapier / Typeform webhook to lead",
    category: "Integrations",
    description: "Receive leads from Zapier, Make, or any external form, add them to your pipeline, notify staff, and send an instant WhatsApp.",
    triggerType: "webhook.received",
    triggerConfig: {},
    settings: defaultSettingsForTrigger("webhook.received"),
    steps: [
      {
        id: "tpl_wh_lead",
        type: "create_or_update_lead",
        label: "Save lead to pipeline",
        config: {
          firstName: "{{webhook.first_name}}",
          lastName: "{{webhook.last_name}}",
          email: "{{webhook.email}}",
          phone: "{{webhook.phone}}",
          therapyInterest: "{{webhook.interest}}",
          source: "webhook",
          campaign: "{{webhook.campaign}}",
          notes: "Captured via incoming webhook",
        },
      },
      {
        id: "tpl_wh_notify",
        type: "notify_staff",
        label: "Notify team",
        config: {
          userId: null,
          title: "New webhook lead: {{full_name}}",
          body: "Captured via Zapier/Webhook ({{email}} / {{phone}}).",
          alsoSendWhatsApp: false,
        },
      },
      {
        id: "tpl_wh_wa",
        type: "send_whatsapp",
        label: "Instant WhatsApp reply",
        config: {
          message: "Hi {{first_name}}, thanks for your enquiry with {{business_name}}! We'll be in touch shortly.",
          fallbackToEmail: true,
          fallbackSubject: "Thanks for reaching out to {{business_name}}",
          respectSendingHours: true,
        },
      },
    ],
  },
  {
    id: "zapier_outbound_sync",
    name: "Send new leads to Zapier / Make",
    category: "Integrations",
    description: "Whenever a new lead arrives in Adonis, push their details straight to a Zapier, Make, or Slack webhook URL.",
    triggerType: "lead.created",
    triggerConfig: { source: "any" },
    settings: {
      stopOnReply: false,
      stopOnBooked: false,
      stopOnPurchased: false,
      stopOnLost: false,
      stopOnNoShow: false,
      reentryPolicy: "allow",
      respectSendingHours: false,
    },
    steps: [
      {
        id: "tpl_out_wh",
        type: "send_webhook",
        label: "POST lead to Zapier",
        config: {
          url: "https://hooks.zapier.com/hooks/catch/your-hook-id/",
          method: "POST",
          headers: [],
          payloadMode: "default",
          customBodyJson: "",
        },
      },
    ],
  },
  {
    id: "missed_class_checkin",
    name: "Missed class check-in",
    category: "Retention",
    description: "Reach out with a supportive WhatsApp and in-app chat when a member misses a booked class.",
    triggerType: "class.no_show",
    triggerConfig: {},
    settings: defaultSettingsForTrigger("class.no_show"),
    steps: [
      {
        id: "tpl_cls_delay",
        type: "delay",
        label: "Wait 2 hours",
        config: { mode: "after", value: 2, unit: "hours", respectSendingHours: true },
      },
      {
        id: "tpl_cls_wa",
        type: "send_whatsapp",
        label: "Friendly check-in",
        config: {
          message:
            "Hi {{first_name | there}}, we missed you at {{business_name}} today! Hope everything is okay — let us know if you'd like help booking your next session.",
          fallbackToEmail: true,
          fallbackSubject: "We missed you at {{business_name}}",
          respectSendingHours: true,
        },
      },
    ],
  },
  {
    id: "failed_payment_recovery",
    name: "Failed membership payment follow-up",
    category: "Retention",
    description: "Notify staff and send a polite email to the member when a recurring payment fails.",
    triggerType: "payment.failed",
    triggerConfig: {},
    settings: defaultSettingsForTrigger("payment.failed"),
    steps: [
      {
        id: "tpl_pay_notify",
        type: "notify_staff",
        label: "Alert admin of failed payment",
        config: {
          userId: null,
          title: "Payment failed: {{full_name}}",
          body: "Recurring payment failed for {{full_name}} ({{amount}}).",
          alsoSendWhatsApp: false,
        },
      },
      {
        id: "tpl_pay_email",
        type: "send_email",
        label: "Card update email",
        config: {
          subject: "Quick heads-up about your {{business_name}} membership payment",
          body: "Hi {{first_name | there}},\n\nYour latest membership payment didn't go through. No stress at all — just reply here or pop into reception and we'll get your card details updated.\n\nBest,\n{{business_name}}",
          requireMarketingConsent: false,
          includeUnsubscribe: false,
          respectSendingHours: true,
        },
      },
    ],
  },
];

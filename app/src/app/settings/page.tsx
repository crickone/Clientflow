import { Suspense } from "react";
import Link from "next/link";
import {
  MapPin,
  CalendarClock,
  Ban,
  Building2,
  Store,
  Sparkles,
  BookOpen,
  Package as PackageIcon,
  ChevronRight,
  UserCog,
  Image as ImageIcon,
  LayoutTemplate,
  MessageCircle,
  Mail,
  Bot,
  KeyRound,
  Megaphone,
  PhoneOutgoing,
  Rocket,
  LayoutDashboard,
  CreditCard,
  Landmark,
  Workflow,
  Scale,
  Gauge,
  Bell,
  Clock,
  Lock,
  Smartphone,
  Upload,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConnectionsGrid } from "@/components/onboarding/ConnectionsGrid";
import { getCurrentMembership, requireUserPage } from "@/lib/auth";
import { getIntegrationTiles } from "@/lib/onboarding/connections";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

type Status = "connected" | "not-connected" | null;

interface Item {
  href: string;
  icon: LucideIcon;
  title: string;
  desc: string;
  status?: Status;
}

/** A status read must never take the Settings page down with it. */
function safe(fn: () => boolean): Status {
  try {
    return fn() ? "connected" : "not-connected";
  } catch {
    return null;
  }
}

function buildGroups(
  vocab: ReturnType<typeof getVocab>,
  _tenantId: number,
): { title: string; desc: string; kind?: "connections"; items: Item[] }[] {
  return [
    {
      title: "Your business",
      desc: "Who you are and how the account is set up.",
      items: [
        { href: "/guide", icon: BookOpen, title: "Adonis how to guide", desc: "Shortcuts, AI workflows, Direct Debit, and quick-start walkthrough." },
        { href: "/setup", icon: Rocket, title: "Set-up guide", desc: "Everything you need to get the account fully up and running." },
        { href: "/settings/business", icon: Store, title: "Business profile", desc: "Name, contact details, receipts and the brief Adonis writes from." },
        { href: "/settings/venue", icon: Building2, title: "Venue type", desc: "Clinic or gym wording across the app, and how you schedule." },
        { href: "/settings/import", icon: Upload, title: "Import", desc: "Bring in leads and clients from GoHighLevel, Mindbody, Glofox, Cliniko or a spreadsheet." },
        { href: "/settings/custom-fields", icon: SlidersHorizontal, title: "Custom fields", desc: "Dynamic fields captured from Facebook Lead Ads and spreadsheet imports, plus AI privacy." },
      ],
    },
    {
      title: `${vocab.bookings} and ${vocab.services.toLowerCase()}`,
      desc: "What you sell and when you're open.",
      items: [
        { href: "/settings/therapies", icon: Sparkles, title: vocab.services, desc: `Add or edit ${vocab.services.toLowerCase()}: durations, prices, colours.` },
        { href: "/settings/schedule", icon: CalendarClock, title: "Schedule", desc: "Opening hours per day, slot length, buffers and overlap." },
        { href: "/settings/blocks", icon: Ban, title: "Block-out times", desc: "Lunch breaks, holidays and other closures." },
        { href: "/settings/packages", icon: PackageIcon, title: `${vocab.plan} types`, desc: `Ready-made ${vocab.plan.toLowerCase()}s to sell in one click.` },
      ],
    },
    {
      title: "Leads and follow-up",
      desc: "How enquiries move through your pipeline and when automations send.",
      items: [
        { href: "/settings/pipeline", icon: Workflow, title: "Pipeline", desc: "The stages leads move through on the leads board." },
        { href: "/settings/lead-follow-ups", icon: Clock, title: "Lead follow-ups", desc: "Sending hours, who new leads go to, and WhatsApp alerts for staff." },
      ],
    },
    {
      title: "Brand and content",
      desc: "How your posts, ads, and client mobile app look.",
      items: [
        { href: "/settings/branding", icon: ImageIcon, title: "Branding", desc: "Your logo, Content Studio fonts, and AI image style." },
        { href: "/settings/design", icon: LayoutTemplate, title: "Design direction", desc: "The palette, typography and photo grade Adonis designs posts and ads in." },
        { href: "/my-app", icon: Smartphone, title: "Client app & accent", desc: "Preview your client mobile app and choose your brand accent colour." },
      ],
    },
    {
      title: "Adonis & AI",
      desc: "Your AI assistant, voice agent, inbox replies, and monthly spend.",
      items: [
        { href: "/agents", icon: Bot, title: "Adonis model & credits", desc: "Model choice, instructions, skills, and AI credit balance." },
        { href: "/settings/voice", icon: PhoneOutgoing, title: "Voice agent", desc: "Google Gemini Live phone agent for outbound lead calls and inbound reception." },
        { href: "/settings/inbox-ai", icon: Bot, title: "Inbox AI", desc: "Automatic replies and how messages are sorted." },
        { href: "/settings/usage", icon: Gauge, title: "AI usage", desc: "What the AI has cost each month, and which campaigns and chats it went on." },
      ],
    },
    {
      title: "Connections",
      desc: "Connect your tools in one click. Green tiles are active for this workspace.",
      kind: "connections" as const,
      items: [
        { href: "/settings/connections", icon: Sparkles, title: "All connections", desc: "Search and manage every integration in one view." },
        { href: "/settings/api-keys", icon: KeyRound, title: "API keys", desc: "Let other tools (Zapier, Make, lead forms) send leads in." },
        { href: "/onboarding", icon: Rocket, title: "Launch setup wizard", desc: "Run the guided full-screen onboarding flow anytime." },
      ],
    },
    {
      title: "Team and account",
      desc: "Who can log in, dashboard visibility, and your subscription.",
      items: [
        { href: "/settings/users", icon: UserCog, title: "Users & permissions", desc: "Staff and admin logins, invites and passwords." },
        { href: "/settings/dashboard", icon: LayoutDashboard, title: "Dashboard widgets", desc: "Which numbers your staff can see on the dashboard." },
        { href: "/settings/billing", icon: CreditCard, title: "Billing", desc: "Your AdonisAgent plan, payment card and invoices." },
      ],
    },
  ];
}

/** Every staff member's own settings. Staff (not admins) see only these. */
const PERSONAL_GROUP = {
  title: "You",
  desc: "Settings for your own login.",
  items: [
    { href: "/settings/notifications", icon: Bell, title: "Notifications", desc: "Which alerts you get, in the app and on your phone or computer." },
    { href: "/change-password", icon: Lock, title: "Change password", desc: "Update the password for your own login." },
  ] as Item[],
};

export default async function SettingsIndex() {
  await requireUserPage();
  const m = getCurrentMembership();
  const tenantId = m?.tenant.id ?? 0;
  const isAdmin = m?.role === "admin";
  // Staff only have their own settings; the business's are for admins.
  const groups = isAdmin ? [...buildGroups(getVocab(getVenueType()), tenantId), PERSONAL_GROUP] : [PERSONAL_GROUP];
  const connectionTiles = isAdmin ? getIntegrationTiles(tenantId, "/settings") : [];
  return (
    <div className="app-page">
      <PageHeader eyebrow="Configure" title="Settings" subtitle={isAdmin ? "How your account, bookings, brand and connections are set up." : "Your own settings for this account."} />
      <div className="set-groups">
        {groups.map((g, gi) => (
          <section key={g.title} className="set-group" aria-labelledby={`set-g${gi}`}>
            <div className="set-group-head">
              <h2 className="set-group-title" id={`set-g${gi}`}>
                {g.title}
              </h2>
              <p className="set-group-desc">{g.desc}</p>
            </div>
            {"kind" in g && g.kind === "connections" ? (
              <div className="set-conn-stack">
                <div className="ui-card set-conn-card">
                  <Suspense fallback={null}>
                    <ConnectionsGrid tiles={connectionTiles} variant="settings" showSearch={false} />
                  </Suspense>
                </div>
                <ul className="set-list">
                  {g.items.map((s) => {
                    const Icon = s.icon;
                    return (
                      <li key={s.href}>
                        <Link href={s.href} className="set-row">
                          <span className="set-icon" aria-hidden>
                            <Icon size={17} strokeWidth={1.7} />
                          </span>
                          <span className="set-text">
                            <span className="set-title">{s.title}</span>
                            <span className="set-desc">{s.desc}</span>
                          </span>
                          <span className="set-status-none" />
                          <ChevronRight size={16} className="set-chev" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <ul className="set-list">
                {g.items.map((s) => {
                  const Icon = s.icon;
                  return (
                    <li key={s.href}>
                      <Link href={s.href} className="set-row">
                        <span className="set-icon" aria-hidden>
                          <Icon size={17} strokeWidth={1.7} />
                        </span>
                        <span className="set-text">
                          <span className="set-title">{s.title}</span>
                          <span className="set-desc">{s.desc}</span>
                        </span>
                        {/* Always rendered so the arrow stays in its column on rows without a status. */}
                        <span className={s.status ? `set-status is-${s.status}` : "set-status-none"}>
                          {s.status === "connected" ? "Connected" : s.status === "not-connected" ? "Not connected" : null}
                        </span>
                        <ChevronRight size={16} className="set-chev" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

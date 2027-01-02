"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Binoculars,
  BookUser,
  Bot,
  Building2,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Clapperboard,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  Dumbbell,
  FileText,
  Filter,
  Gift,
  Globe,
  GraduationCap,
  LayoutDashboard,
  Lock,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Package as PackageIcon,
  PanelLeftClose,
  Plug,
  Plus,
  ReceiptText,
  Rocket,
  Salad,
  Send,
  Settings as SettingsIcon,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Store,
  Target,
  Trophy,
  Upload,
  UserCog,
  Users,
  Video,
  Zap,
  type LucideIcon,
} from "lucide-react";

import {
  isSubPanelItemActive,
  type ResolvedSubPanel,
  type SubPanelIconKey,
} from "@/lib/ui/workspaceNav";

const SUBPANEL_ICONS: Record<SubPanelIconKey, LucideIcon> = {
  adonis: Bot,
  home: LayoutDashboard,
  activity: Activity,
  inbox: MessagesSquare,
  calls: Video,
  tasks: CheckSquare,
  leads: Sparkles,
  people: Users,
  contacts: BookUser,
  appointments: CalendarDays,
  timetable: CalendarRange,
  diary: CalendarClock,
  reports: BarChart3,
  campaigns: Megaphone,
  outreach: Building2,
  contentStudio: Clapperboard,
  ads: Target,
  broadcasts: Send,
  whatsapp: MessageCircle,
  automations: Zap,
  website: Globe,
  competitors: Binoculars,
  calendar: Calendar,
  programmes: GraduationCap,
  nutrition: Salad,
  workouts: Dumbbell,
  forms: ClipboardList,
  attendance: ClipboardCheck,
  commerce: ShoppingBag,
  receipts: ReceiptText,
  memberships: CreditCard,
  packagePlans: PackageIcon,
  bundles: PackageIcon,
  vouchers: Gift,
  settings: SettingsIcon,
  staff: UserCog,
  clientApp: Smartphone,
  training: GraduationCap,
  setup: Rocket,
  squads: Shield,
  fixtures: Trophy,
  upload: Upload,
  filter: Filter,
  billing: CreditCard,
  business: Store,
  connections: Plug,
  notifications: Bell,
  lock: Lock,
  sparkle: Sparkles,
  clock: Clock,
  alert: AlertTriangle,
  transcript: FileText,
};

function SubPanelLinks({ panel }: { panel: ResolvedSubPanel }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  return (
    <nav className="macro-subpanel-nav" aria-label={`${panel.title} sections`}>
      {panel.sections.map((section, idx) => (
        <div key={section.title ?? `sec-${idx}`} className="macro-subpanel-sec">
          {section.title && <div className="macro-subpanel-heading">{section.title}</div>}
          <div className="macro-subpanel-list">
            {section.items.map((item) => {
              const Icon = SUBPANEL_ICONS[item.iconKey] ?? Sparkles;
              const active = isSubPanelItemActive(item, pathname, searchParams);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`macro-subpanel-item${active ? " is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={15} strokeWidth={1.75} className="macro-subpanel-ic" aria-hidden />
                  <span className="macro-subpanel-label">{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="macro-subpanel-badge tabular">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  ) : item.dot ? (
                    <span className="macro-subpanel-dot" aria-hidden />
                  ) : null}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

/**
 * Macro-style contextual left sub-panel (224px on desktop, hidden on phones).
 * Sits immediately beside the 54px primary hover rail and surfaces the active
 * workspace's sub-tabs, filters, and primary create action.
 */
export function WorkspaceSubPanel({
  panel,
  onCollapse,
}: {
  panel: ResolvedSubPanel;
  onCollapse: () => void;
}) {
  return (
    <aside className="macro-subpanel" aria-label={`${panel.title} navigation`}>
      <div className="macro-subpanel-head">
        <span className="macro-subpanel-title">{panel.title}</span>
        <button
          type="button"
          className="macro-subpanel-icon-btn"
          onClick={onCollapse}
          aria-label={`Hide ${panel.title} panel`}
          title="Hide panel"
        >
          <PanelLeftClose size={15} strokeWidth={1.8} aria-hidden />
        </button>
      </div>

      {panel.primaryAction && (
        <div className="macro-subpanel-cta-wrap">
          <Link href={panel.primaryAction.href} className="macro-subpanel-new">
            <Plus size={14} strokeWidth={2} aria-hidden />
            <span>{panel.primaryAction.label}</span>
          </Link>
        </div>
      )}

      <Suspense fallback={null}>
        <SubPanelLinks panel={panel} />
      </Suspense>
    </aside>
  );
}

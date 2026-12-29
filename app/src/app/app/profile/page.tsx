import Link from "next/link";
import {
  Activity,
  ChevronRight,
  CreditCard,
  HeartPulse,
  Mail,
  MessageSquare,
  Phone,
  Receipt,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";

import { requireClientPage } from "@/lib/clientAuth";
import { clientDashboard, clientHistory, clientMembership } from "@/lib/clientApp";
import { getClientAppHeroCovers } from "@/lib/clientapp/heroCover";
import { trainingOverview } from "@/lib/trainingOverview";
import { Badge } from "@/components/ui/Badge";
import { Card, dayLabel, euros, SectionTitle } from "@/components/clientapp/ui";
import { LogoutButton } from "@/components/clientapp/LogoutButton";
import { PoweredByAdonis } from "@/components/clientapp/PoweredByAdonis";
import { MessagePrefs } from "@/components/clientapp/MessagePrefs";
import { PushSetup } from "@/components/clientapp/PushSetup";
import { getPrefs, vapidPublicKey } from "@/lib/push";
import { DevicesList } from "@/components/clientapp/DevicesList";
import { connectionsFor } from "@/lib/wearables/store";
import { isProviderId, PROVIDER_NAME, PROVIDERS } from "@/lib/wearables/model";
import { isProviderConfigured } from "@/lib/wearables/providers";
import { businessContact } from "@/lib/agreements";
import { consentsFor } from "@/lib/marketingConsent";
import { memberCycle } from "@/lib/cycle";
import { PHASE_LABEL, statusLine } from "@/lib/cycleModel";
import { goalTarget } from "@/lib/goals";
import { GOAL_BY_KEY } from "@/lib/goalsModel";
import { bodyScansEnabled, getScanProfile, listClientScans } from "@/lib/inbody/scans";
import { formatMetric } from "@/lib/inbody/metrics";
import { CONSENT_CHANNELS, CONSENT_LABEL, consentStatement } from "@/lib/memberChoicesModel";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; tone: "neutral" | "amber" | "green" | "red" }> = {
  attended: { label: "Attended", tone: "green" },
  no_show: { label: "Missed", tone: "red" },
  booked: { label: "Booked", tone: "neutral" },
};

export default async function ClientProfilePage(props: { searchParams: Promise<{ device?: string; status?: string }> }) {
  const searchParams = await props.searchParams;
  const { clientId, client, tenantId } = requireClientPage();
  const m = clientMembership(clientId);
  const dash = clientDashboard(clientId);
  const training = trainingOverview(clientId);
  const covers = getClientAppHeroCovers(tenantId);
  const cycle = memberCycle(clientId);
  const goal = goalTarget(clientId);
  const scansOn = bodyScansEnabled(tenantId);
  const scanConsent = scansOn ? getScanProfile(clientId).consentAt !== null : false;
  const latestScan = scanConsent ? listClientScans(clientId).filter((s) => Object.keys(s.metrics).length > 0)[0] : undefined;
  const history = clientHistory(clientId, 12);
  const initials = `${client.firstName?.[0] ?? ""}${client.lastName?.[0] ?? ""}`.toUpperCase();
  const business = businessContact().name;
  const consents = consentsFor(clientId, client.email);
  const vapid = vapidPublicKey();
  const conns = connectionsFor(tenantId, clientId);
  const ago = (ms: number | null) => {
    if (!ms) return null;
    const mins = Math.round((Date.now() - ms) / 60000);
    return mins < 2 ? "just now" : mins < 60 ? `${mins} minutes ago` : mins < 1440 ? `${Math.round(mins / 60)} hours ago` : `${Math.round(mins / 1440)} days ago`;
  };
  const deviceRows = PROVIDERS.filter((p) => isProviderConfigured(p.id) || conns.some((c) => c.provider === p.id)).map((p) => {
    const c = conns.find((x) => x.provider === p.id);
    return { id: p.id, name: p.name, gives: p.gives, available: isProviderConfigured(p.id), connected: Boolean(c), syncedAgo: ago(c?.lastSyncAt ?? null), error: c?.lastError ?? null };
  });
  const flash = isProviderId(searchParams.device) && searchParams.status ? { name: PROVIDER_NAME[searchParams.device], status: searchParams.status } : null;

  const statRings = [
    { label: "Workouts", value: String(training.totalWorkouts), accent: training.totalWorkouts > 0 },
    { label: "Last 30d", value: String(training.workouts30), accent: false },
    { label: "Streak", value: `${training.streak}w`, accent: training.streak > 0 },
    { label: "Classes", value: String(dash.totalAttended), accent: false },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Editorial banner header + squared member emblem */}
      <section className="la-profile-header">
        <div className="la-profile-banner">
          {covers.profileBanner && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={covers.profileBanner} alt="" />
          )}
          <div className="la-profile-banner-fade" aria-hidden />
        </div>
        <div className="la-profile-body">
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10 }}>
            <div className="la-profile-emblem">{initials || "?"}</div>
            {m && (
              <Badge tone={m.status === "active" ? "green" : m.status === "frozen" ? "amber" : "neutral"}>
                {m.name}
              </Badge>
            )}
          </div>
          <h1 className="la-display" style={{ margin: "10px 0 0", fontSize: 24, color: "var(--text-primary)" }}>
            {client.firstName} {client.lastName}
          </h1>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginTop: 6 }}>
            {client.email && (
              <span style={{ fontSize: 12, color: "var(--text-secondary)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Mail size={12} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
                {client.email}
              </span>
            )}
            {client.phone && (
              <span style={{ fontSize: 12, color: "var(--text-tertiary)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Phone size={12} strokeWidth={1.6} />
                {client.phone}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Ladder 4 circular hairline stat rings */}
      <div className="la-stat-rings" aria-label="Activity summary">
        {statRings.map((s) => (
          <div key={s.label} className="la-stat-ring-card">
            <div className={`la-stat-circle ${s.accent ? "is-accent" : ""}`}>{s.value}</div>
            <span className="la-stat-label">{s.label}</span>
          </div>
        ))}
      </div>

      {/* Grouped Section 1: Training & Health */}
      <div style={{ display: "grid", gap: 6 }}>
        <SectionTitle>Training &amp; health</SectionTitle>
        <div className="la-group">
          <Link href="/app/progress" className="la-group-row la-press">
            <div className="la-group-row-left">
              <TrendingUp size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">Progress</div>
                <div className="la-group-sub">Consistency, strength trends, scans and recovery</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>

          <Link href="/app/recap" className="la-group-row la-press">
            <div className="la-group-row-left">
              <Sparkles size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">Monthly recap</div>
                <div className="la-group-sub">Your shareable end-of-month training summary</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>

          <Link href="/app/goal" className="la-group-row la-press">
            <div className="la-group-row-left">
              <Target size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">{goal ? `Goal: ${GOAL_BY_KEY[goal.goal.goal].label}` : "Set a goal"}</div>
                <div className="la-group-sub">
                  {goal ? `${goal.target.calories.toLocaleString("en-IE")} kcal · ${goal.target.protein} g protein` : "Daily calories and protein targets"}
                </div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>

          {scansOn && (
            <Link href="/app/body" className="la-group-row la-press">
              <div className="la-group-row-left">
                <Activity size={17} strokeWidth={1.6} className="la-group-icon" />
                <div style={{ minWidth: 0 }}>
                  <div className="la-group-title">Body scans</div>
                  <div className="la-group-sub">
                    {latestScan
                      ? `${formatMetric("weight", latestScan.metrics.weight)} · ${formatMetric("smm", latestScan.metrics.smm)} muscle · ${formatMetric("pbf", latestScan.metrics.pbf)} fat`
                      : "View your InBody composition history"}
                  </div>
                </div>
              </div>
              <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
            </Link>
          )}

          <Link href="/app/cycle" className="la-group-row la-press">
            <div className="la-group-row-left">
              <HeartPulse size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">Cycle tracking</div>
                <div className="la-group-sub">
                  {cycle
                    ? `${cycle.settings.mode === "cycle" ? `${cycle.status.phase ? `Cycle: ${PHASE_LABEL[cycle.status.phase]}` : "Cycle"} · ${statusLine(cycle.status)}` : `${cycle.todayLog.energy || cycle.todayLog.mood ? "Checked in today" : "How are you today?"}`} · ${cycle.settings.shareWithCoach ? "shared with coach" : "private"}`
                    : "Periods, daily check-ins, and what to expect"}
                </div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>
        </div>
      </div>

      {/* Grouped Section 2: Account & Support */}
      <div style={{ display: "grid", gap: 6 }}>
        <SectionTitle>Account &amp; support</SectionTitle>
        <div className="la-group">
          <Link href="/app/membership" className="la-group-row la-press">
            <div className="la-group-row-left">
              <CreditCard size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">{m ? m.name : "Plan & credits"}</div>
                <div className="la-group-sub">{m ? `${euros(m.priceCents)} · ${m.status}` : "Membership and session bundles"}</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>

          <Link href="/app/concierge" className="la-group-row la-press">
            <div className="la-group-row-left">
              <MessageSquare size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">Member assistant</div>
                <div className="la-group-sub">24/7 help on credits, bookings, receipts and recovery</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>

          <Link href="/app/receipts" className="la-group-row la-press">
            <div className="la-group-row-left">
              <Receipt size={17} strokeWidth={1.6} className="la-group-icon" />
              <div style={{ minWidth: 0 }}>
                <div className="la-group-title">Receipts</div>
                <div className="la-group-sub">Download PDFs for insurance claims and tax relief</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          </Link>
        </div>
      </div>

      {vapid && (
        <div style={{ display: "grid", gap: 6 }}>
          <SectionTitle>Notifications</SectionTitle>
          <Card style={{ padding: "4px 14px" }}>
            <PushSetup vapidKey={vapid} prefs={getPrefs(clientId)} />
          </Card>
        </div>
      )}

      {deviceRows.length > 0 && (
        <div id="devices" style={{ display: "grid", gap: 6 }}>
          <SectionTitle>Devices</SectionTitle>
          <Card style={{ padding: "4px 14px" }}>
            <DevicesList rows={deviceRows} flash={flash} />
          </Card>
        </div>
      )}

      <div style={{ display: "grid", gap: 6 }}>
        <SectionTitle>Messages from {business}</SectionTitle>
        <Card style={{ padding: "4px 14px" }}>
          <MessagePrefs
            items={CONSENT_CHANNELS.map((ch) => ({ channel: ch, label: CONSENT_LABEL[ch], statement: consentStatement(ch, business), on: consents[ch]?.granted === true }))}
          />
        </Card>
        <div style={{ fontSize: 12, color: "var(--text-tertiary)", margin: "2px 2px 0", lineHeight: 1.5 }}>
          Messages about your bookings and membership still come either way.
        </div>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <SectionTitle>Attendance history</SectionTitle>
        {history.length === 0 ? (
          <Card>
            <div style={{ fontSize: 13.5, color: "var(--text-secondary)", textAlign: "center", padding: "10px 0" }}>
              No past classes yet.
            </div>
          </Card>
        ) : (
          <div className="la-group">
            {history.map((b) => {
              const s = STATUS[b.status] ?? STATUS.booked;
              return (
                <div key={b.bookingId} className="la-group-row" style={{ cursor: "default" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="la-group-title">{b.name}</div>
                    <div className="la-group-sub la-mono">{dayLabel(b.date)} · {b.startTime}</div>
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ marginTop: 4 }}>
        <LogoutButton />
      </div>

      <PoweredByAdonis />
    </div>
  );
}

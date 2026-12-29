"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  Landmark,
  Laptop,
  Mail,
  Plus,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetContent } from "@/components/ui/Sheet";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { Avatar } from "@/components/ui/Avatar";
import { Reveal, RevealGroup } from "@/components/motion/Reveal";
import { initialsOf } from "@/lib/utils";
import {
  FITNESS_CATEGORIES,
  type Interval,
  type PriorityBookingUnit,
  type ProductVisibility,
} from "@/lib/membershipsModel";
import type { MembershipStatus } from "@/lib/statusDates";
import type { PurchasedDetail } from "@/lib/memberships";
import {
  assignMembershipAction,
  createDirectDebitLinkAction,
  createMembershipAction,
  createMembershipSwitchLinkAction,
  deleteMembershipAction,
  emailDirectDebitLinkAction,
  emailMembershipSwitchLinkAction,
  getPurchasedDetailAction,
  sendBulkMembershipSwitchEmailsAction,
  setClientMembershipStatusAction,
  updateMembershipAction,
} from "@/app/memberships/actions";

// ── shapes ────────────────────────────────────────────────────────────────────

export interface CatalogItem {
  id: number;
  name: string;
  category: string | null;
  description: string | null;
  priceCents: number;
  billingInterval: Interval;
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  syncUsageInterval: boolean;
  usageInterval: Interval | null;
  usageCount: number | null;
  proRateDay: number | null;
  presaleEnds: string | null;
  visibility: ProductVisibility;
  joiningFeeCents: number;
  openAccess: boolean;
  priorityBooking: boolean;
  priorityBookingCount: number;
  priorityBookingUnit: PriorityBookingUnit;
  linkedClientsLimit: number;
  forSale: boolean;
  activePayments: number;
  frozenCount?: number;
  endingCount?: number;
}

interface PurchasedItem {
  id: number;
  clientId: number;
  clientName: string;
  clientEmail?: string | null;
  membershipId: number | null;
  membershipName: string;
  priceCents: number;
  status: string;
  startDate: string;
  nextBillingDate: string | null;
  endDate: string | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  gocardlessSubscriptionId?: string | null;
  gocardlessMandateId?: string | null;
  gocardlessStatus?: string | null;
  billingMigratedAt: Date | null;
  notes: string | null;
  billingInterval: Interval | null;
  billingCount: number | null;
}

interface ClientLite {
  id: number;
  name: string;
}

// ── formatting ────────────────────────────────────────────────────────────────

function euros(cents: number) {
  return `€${(cents / 100).toLocaleString("en-IE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
function plural(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
function durationLabel(m: { billingCount: number; billingInterval: string }) {
  return plural(m.billingCount, m.billingInterval);
}
function sessionsLabel(m: CatalogItem) {
  if (m.unlimitedSessions) return "Unlimited sessions";
  if (!m.syncUsageInterval && m.usageInterval && m.usageCount) {
    return `${plural(m.sessionsQuantity, "session")} per ${plural(m.usageCount, m.usageInterval)}`;
  }
  return `${plural(m.sessionsQuantity, "session")} per ${durationLabel(m)}`;
}
function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IE", {
    day: "numeric",
    month: "short",
    year: "2-digit",
  });
}

const STATUS_TABS = [
  { key: "live", label: "Current" },
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "frozen", label: "Frozen" },
  { key: "ending", label: "Ending" },
  { key: "expired", label: "Expired" },
  { key: "cancelled", label: "Cancelled" },
] as const;

function isLiveStatus(status: string): boolean {
  return status === "active" || status === "frozen" || status === "ending";
}

const BILLING_FILTERS = [
  { key: "all", label: "All billing" },
  { key: "needs_card", label: "Needs card" },
  { key: "on_stripe", label: "On Stripe" },
] as const;

type BillingFilter = (typeof BILLING_FILTERS)[number]["key"];

function isOnActiveStripe(r: {
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
}): boolean {
  return Boolean(
    r.stripeSubscriptionId &&
      (r.stripeStatus === "active" || r.stripeStatus === "trialing"),
  );
}

function isNeedsCard(r: {
  status: string;
  stripeSubscriptionId: string | null;
}): boolean {
  return (r.status === "active" || r.status === "frozen") && !r.stripeSubscriptionId;
}

const VISIBILITY_OPTIONS: { value: ProductVisibility; label: string; hint: string }[] = [
  { value: "public", label: "Public", hint: "Visible on your public booking page and storefront." },
  { value: "all", label: "All clients", hint: "Visible to logged-in clients in the member app." },
  { value: "private", label: "Just me (Private)", hint: "Hidden from clients; staff can assign manually." },
];

const CUSTOM_CATEGORY_VALUE = "__custom__";
const CATEGORY_SET = new Set<string>(FITNESS_CATEGORIES);

// ── main view ─────────────────────────────────────────────────────────────────

export function MembershipsView({
  catalog,
  purchased,
  clients,
  today,
  stripeConnected = false,
  gocardlessConnected = false,
  isAdmin = false,
}: {
  catalog: CatalogItem[];
  purchased: PurchasedItem[];
  clients: ClientLite[];
  today: string;
  stripeConnected?: boolean;
  gocardlessConnected?: boolean;
  isAdmin?: boolean;
}) {
  const router = useRouter();
  const purchasedSectionRef = useRef<HTMLDivElement | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [q, setQ] = useState("");
  const hasLivePurchased = useMemo(
    () => purchased.some((r) => isLiveStatus(r.status)),
    [purchased],
  );
  const [status, setStatus] = useState<string>(hasLivePurchased ? "live" : "all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [billingFilter, setBillingFilter] = useState<BillingFilter>("all");
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkPending, startBulk] = useTransition();
  const [detail, setDetail] = useState<PurchasedDetail | null>(null);
  const [, startDetail] = useTransition();

  const openDetail = (id: number) =>
    startDetail(async () => {
      const d = await getPurchasedDetailAction(id);
      if (d) setDetail(d);
      else toast.error("Could not load membership details.");
    });

  const migrationStats = useMemo(() => {
    const live = purchased.filter((r) => r.status === "active" || r.status === "frozen");
    const onStripe = live.filter(isOnActiveStripe).length;
    const needsCardRows = live.filter(isNeedsCard);
    const pastDue = live.filter((r) => r.stripeStatus === "past_due").length;
    const eligibleEmailIds = needsCardRows
      .filter((r) => Boolean(r.clientEmail && r.clientEmail.trim()))
      .map((r) => r.id);
    return {
      totalLive: live.length,
      onStripe,
      needsCard: needsCardRows.length,
      pastDue,
      eligibleEmailIds,
    };
  }, [purchased]);

  const planOptions = useMemo(() => {
    const byName = new Map<string, { key: string; label: string; live: number; total: number }>();
    for (const c of catalog) {
      byName.set(c.name, { key: c.name, label: c.name, live: 0, total: 0 });
    }
    for (const r of purchased) {
      const cur = byName.get(r.membershipName) ?? { key: r.membershipName, label: r.membershipName, live: 0, total: 0 };
      cur.total += 1;
      if (isLiveStatus(r.status)) cur.live += 1;
      byName.set(r.membershipName, cur);
    }
    return [...byName.values()].sort((a, b) => b.live - a.live || a.label.localeCompare(b.label));
  }, [catalog, purchased]);

  const statusCounts = useMemo(() => {
    const base = planFilter === "all" ? purchased : purchased.filter((r) => r.membershipName === planFilter);
    const counts: Record<string, number> = {
      live: 0,
      all: base.length,
      active: 0,
      frozen: 0,
      ending: 0,
      expired: 0,
      cancelled: 0,
    };
    for (const r of base) {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      if (isLiveStatus(r.status)) counts.live += 1;
    }
    return counts;
  }, [purchased, planFilter]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return purchased
      .filter((r) => (planFilter === "all" ? true : r.membershipName === planFilter))
      .filter((r) => {
        if (status === "all") return true;
        if (status === "live") return isLiveStatus(r.status);
        return r.status === status;
      })
      .filter((r) => {
        if (billingFilter === "needs_card") return isNeedsCard(r);
        if (billingFilter === "on_stripe") return isOnActiveStripe(r);
        return true;
      })
      .filter((r) =>
        query
          ? r.clientName.toLowerCase().includes(query) || r.membershipName.toLowerCase().includes(query)
          : true,
      );
  }, [purchased, q, status, billingFilter, planFilter]);

  const filterByPlan = (planName: string) => {
    const next = planFilter === planName ? "all" : planName;
    setPlanFilter(next);
    if (next !== "all") {
      const hasLiveInPlan = purchased.some((r) => r.membershipName === next && isLiveStatus(r.status));
      setStatus(hasLiveInPlan ? "live" : "all");
      requestAnimationFrame(() => {
        purchasedSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const sendBulkEmails = () =>
    startBulk(async () => {
      const batch = migrationStats.eligibleEmailIds.slice(0, 100);
      const res = await sendBulkMembershipSwitchEmailsAction(batch);
      setConfirmBulk(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const parts = [`${res.sent} sent`];
      if (res.skipped > 0) parts.push(`${res.skipped} skipped`);
      if (res.failed > 0) parts.push(`${res.failed} failed`);
      toast.success(`Card-setup emails: ${parts.join(", ")}.`);
      router.refresh();
    });

  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };
  const openEdit = (m: CatalogItem) => {
    setEditing(m);
    setSheetOpen(true);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      {/* catalog */}
      <div>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
          <h3 style={sectionTitle}>Plans</h3>
          <span style={{ marginLeft: 10, fontSize: 12, color: "var(--text-tertiary)" }}>
            {catalog.length}
          </span>
          <Button style={{ marginLeft: "auto" }} onClick={openCreate}>
            <Plus size={15} />
            Create membership
          </Button>
        </div>

        {catalog.length === 0 ? (
          <EmptyState
            icon={<CreditCard size={32} strokeWidth={1.4} />}
            title="No memberships yet"
            message="Create your first recurring plan."
          />
        ) : (
          <RevealGroup
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
              gap: 14,
            }}
          >
            {catalog.map((m) => {
              const selected = planFilter === m.name;
              const liveTotal = m.activePayments + (m.frozenCount ?? 0) + (m.endingCount ?? 0);
              return (
              <Reveal key={m.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => openEdit(m)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openEdit(m);
                    }
                  }}
                  style={{
                    ...card,
                    width: "100%",
                    height: "100%",
                    borderColor: selected ? "var(--accent)" : "var(--hairline)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>{m.name}</div>
                    <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 18 }}>
                      {euros(m.priceCents)}
                    </div>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 6 }}>
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{sessionsLabel(m)}</div>
                    <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{durationLabel(m)}</div>
                  </div>
                  {(m.category || m.proRateDay || m.presaleEnds || m.linkedClientsLimit > 0 || m.visibility === "private") && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                      {m.category && <Badge tone="neutral">{m.category}</Badge>}
                      {m.proRateDay && <Badge tone="neutral">Pro-rate day {m.proRateDay}</Badge>}
                      {m.presaleEnds && <Badge tone="info">Presale</Badge>}
                      {m.linkedClientsLimit > 0 && <Badge tone="neutral">Up to {m.linkedClientsLimit} linked</Badge>}
                      {m.visibility === "private" && <Badge tone="neutral">Private</Badge>}
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      marginTop: 14,
                      paddingRight: 18,
                    }}
                  >
                    {m.forSale ? (
                      <Badge tone="green">For sale</Badge>
                    ) : (
                      <Badge tone="neutral">Not for sale</Badge>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        filterByPlan(m.name);
                      }}
                      title={selected ? "Show all plans" : `Show members on ${m.name}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "4px 9px",
                        borderRadius: 999,
                        border: `1px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
                        background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                        color: selected ? "var(--accent-ink)" : liveTotal > 0 ? "var(--text-primary)" : "var(--text-tertiary)",
                        fontSize: 11.5,
                        fontWeight: 500,
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      <Users size={11.5} />
                      <span>
                        {plural(m.activePayments, "active")}
                        {m.frozenCount ? ` · ${m.frozenCount} frozen` : ""}
                        {m.endingCount ? ` · ${m.endingCount} ending` : ""}
                      </span>
                    </button>
                  </div>
                  <ChevronRight
                    size={16}
                    style={{ position: "absolute", right: 12, bottom: 12, color: "var(--text-tertiary)" }}
                  />
                </div>
              </Reveal>
              );
            })}
          </RevealGroup>
        )}
      </div>

      {/* purchased */}
      <div ref={purchasedSectionRef}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
          <h3 style={sectionTitle}>Members on plans</h3>
          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{filtered.length}</span>
          {planFilter !== "all" && (
            <button
              type="button"
              onClick={() => setPlanFilter("all")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "4px 10px",
                borderRadius: 999,
                border: "1px solid var(--accent)",
                background: "var(--accent-soft)",
                color: "var(--accent-ink)",
                fontSize: 12,
                fontWeight: 500,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <span>{planFilter}</span>
              <X size={12} />
            </button>
          )}
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {planOptions.length > 1 && (
              <select
                aria-label="Filter by membership plan"
                value={planFilter}
                onChange={(e) => setPlanFilter(e.target.value)}
                style={{
                  background: "var(--field-bg)",
                  border: "1px solid var(--field-border)",
                  borderRadius: "var(--radius-field)",
                  padding: "8px 12px",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  fontFamily: "inherit",
                  maxWidth: 220,
                }}
              >
                <option value="all">All plans</option>
                {planOptions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label} ({p.live})
                  </option>
                ))}
              </select>
            )}
            <div style={{ width: 220 }}>
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search clients or plans..."
                style={{ padding: "8px 12px", fontSize: 13 }}
              />
            </div>
            <Button variant="outline" onClick={() => setAssignOpen(true)}>
              <UserPlus size={15} />
              Assign
            </Button>
          </div>
        </div>

        {/* billing migration status bar */}
        {migrationStats.totalLive > 0 && (
          <div style={migrationBar}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
                  Billing migration
                </div>
                <div style={{ fontSize: 13.5, color: "var(--text-primary)", fontWeight: 500 }}>
                  {migrationStats.onStripe} of {migrationStats.totalLive} active/frozen members on Adonis Stripe
                  <span style={{ color: "var(--text-secondary)", fontWeight: 400 }}>
                    {" · "}
                    {migrationStats.needsCard} needing card setup
                    {migrationStats.pastDue > 0 ? ` · ${migrationStats.pastDue} past due` : ""}
                  </span>
                </div>
              </div>
              {stripeConnected && isAdmin && migrationStats.eligibleEmailIds.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {confirmBulk ? (
                    <>
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        Email {Math.min(100, migrationStats.eligibleEmailIds.length)} eligible members?
                      </span>
                      <Button size="sm" variant="ghost" disabled={bulkPending} onClick={() => setConfirmBulk(false)}>
                        Cancel
                      </Button>
                      <Button size="sm" disabled={bulkPending} onClick={sendBulkEmails}>
                        <Send size={13} />
                        {bulkPending ? "Sending..." : "Confirm send"}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setConfirmBulk(true)}>
                      <Mail size={13} />
                      Email card-setup links ({Math.min(100, migrationStats.eligibleEmailIds.length)})
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div
              style={{
                height: 4,
                borderRadius: 999,
                background: "var(--surface-2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${Math.round((migrationStats.onStripe / Math.max(1, migrationStats.totalLive)) * 100)}%`,
                  background: "var(--accent)",
                  transition: "width 0.25s ease",
                }}
              />
            </div>

            {!stripeConnected && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", paddingTop: 2 }}>
                <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Connect Stripe in Settings &gt; Integrations &gt; Stripe to send card-setup links and collect recurring renewals.
                </span>
                <Link
                  href="/settings/integrations/stripe"
                  style={{ fontSize: 12.5, fontWeight: 500, color: "var(--accent-ink)", textDecoration: "none" }}
                >
                  Open Stripe settings
                </Link>
              </div>
            )}
          </div>
        )}

        {/* status & billing filter tabs */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div style={{ ...tabBar, marginBottom: 0 }} role="tablist" aria-label="Filter memberships by status">
            {STATUS_TABS.map((tab) => {
              const activeTab = status === tab.key;
              const count = statusCounts[tab.key] ?? 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab}
                  onClick={() => setStatus(tab.key)}
                  style={{
                    ...tabBtn,
                    background: activeTab ? "var(--accent-soft)" : "transparent",
                    color: activeTab ? "var(--accent-ink)" : "var(--text-secondary)",
                    borderColor: activeTab ? "var(--accent)" : "var(--hairline)",
                  }}
                >
                  <span>{tab.label}</span>
                  <span style={{ fontSize: 11, opacity: 0.78 }}>{count}</span>
                </button>
              );
            })}
          </div>

          <div style={{ ...tabBar, marginBottom: 0 }} role="tablist" aria-label="Filter memberships by billing state">
            {BILLING_FILTERS.map((f) => {
              const activeBilling = billingFilter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={activeBilling}
                  onClick={() => setBillingFilter(f.key)}
                  style={{
                    ...tabBtn,
                    background: activeBilling ? "var(--accent-soft)" : "transparent",
                    color: activeBilling ? "var(--accent-ink)" : "var(--text-secondary)",
                    borderColor: activeBilling ? "var(--accent)" : "var(--hairline)",
                  }}
                >
                  <span>{f.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 740 }}>
              <div style={{ ...row, ...headRow }}>
                <div>Client</div>
                <div>Membership</div>
                <div>Status</div>
                <div>Start</div>
                <div>Next billing</div>
                <div style={{ textAlign: "right" }}>Actions</div>
              </div>
              {filtered.length === 0 && (
                <div style={{ padding: "26px 16px", textAlign: "center", color: "var(--text-tertiary)", fontSize: 13 }}>
                  No purchased memberships.
                </div>
              )}
              {filtered.map((r) => (
                <PurchasedRow key={r.id} r={r} onOpen={openDetail} onChanged={() => router.refresh()} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <MembershipSheet
        open={sheetOpen}
        editing={editing}
        onClose={() => setSheetOpen(false)}
        onSaved={() => {
          setSheetOpen(false);
          router.refresh();
        }}
      />

      <AssignDialog
        open={assignOpen}
        catalog={catalog.filter((m) => m.forSale)}
        clients={clients}
        today={today}
        onClose={() => setAssignOpen(false)}
        onAssigned={() => {
          setAssignOpen(false);
          router.refresh();
        }}
      />

      <PurchasedDetailSheet
        detail={detail}
        today={today}
        stripeConnected={stripeConnected}
        gocardlessConnected={gocardlessConnected}
        onClose={() => setDetail(null)}
        onReload={(id) => {
          openDetail(id);
          router.refresh();
        }}
      />
    </div>
  );
}

function PurchasedRow({
  r,
  onOpen,
  onChanged,
}: {
  r: PurchasedItem;
  onOpen: (id: number) => void;
  onChanged: () => void;
}) {
  const [pending, start] = useTransition();
  const set = (e: React.MouseEvent, status: MembershipStatus) => {
    e.stopPropagation();
    start(async () => {
      await setClientMembershipStatusAction(r.id, status);
      onChanged();
    });
  };

  const billingCell =
    r.status === "ending" && r.endDate
      ? `Ends ${fmtDate(r.endDate)}`
      : r.status === "frozen" && r.nextBillingDate
        ? `Resumes ${fmtDate(r.nextBillingDate)}`
        : fmtDate(r.nextBillingDate);

  return (
    <div style={{ ...row, cursor: "pointer" }} onClick={() => onOpen(r.id)}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <Avatar initials={initials(r.clientName)} size={26} />
        <Link
          href={`/clients/${r.clientId}`}
          className="mdir-name"
          style={clip}
          onClick={(e) => e.stopPropagation()}
        >
          {r.clientName}
        </Link>
      </div>
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ ...clip, color: "var(--text-primary)", fontWeight: 500 }}>{r.membershipName}</span>
        <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
          {euros(r.priceCents)}
          {r.billingInterval && r.billingCount ? ` / ${durationLabel({ billingCount: r.billingCount, billingInterval: r.billingInterval })}` : ""}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <StatusBadge status={r.status} />
        <BillingBadge
          status={r.status}
          stripeSubscriptionId={r.stripeSubscriptionId}
          stripeStatus={r.stripeStatus}
        />
      </div>
      <div style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{fmtDate(r.startDate)}</div>
      <div style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{billingCell}</div>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        {r.status === "active" ? (
          <button style={miniBtn} disabled={pending} onClick={(e) => set(e, "cancelled")}>
            Cancel
          </button>
        ) : (
          <button style={miniBtn} disabled={pending} onClick={(e) => set(e, "active")}>
            {r.status === "frozen" || r.status === "ending" ? "Resume" : "Reactivate"}
          </button>
        )}
      </div>
    </div>
  );
}

// ── purchased membership detail slide-over ────────────────────────────────────

function PurchasedDetailSheet({
  detail,
  today,
  stripeConnected,
  gocardlessConnected,
  onClose,
  onReload,
}: {
  detail: PurchasedDetail | null;
  today: string;
  stripeConnected: boolean;
  gocardlessConnected: boolean;
  onClose: () => void;
  onReload: (id: number) => void;
}) {
  const [pending, start] = useTransition();
  const [linkPending, startLink] = useTransition();
  const [emailPending, startEmail] = useTransition();
  const [ddLinkPending, startDdLink] = useTransition();
  const [ddEmailPending, startDdEmail] = useTransition();
  const [mode, setMode] = useState<"none" | "freeze" | "ending">("none");
  const [actionDate, setActionDate] = useState("");
  const [actionNotes, setActionNotes] = useState("");
  const [lastDetailId, setLastDetailId] = useState<number | null>(null);

  if (detail && lastDetailId !== detail.id) {
    setLastDetailId(detail.id);
    setMode("none");
    setActionDate("");
    setActionNotes(detail.notes ?? "");
  }
  if (!detail && lastDetailId !== null) {
    setLastDetailId(null);
    setMode("none");
  }

  if (!detail) return null;
  const d = detail;

  const updateStatus = (
    status: MembershipStatus,
    opts?: { endDate?: string | null; nextBillingDate?: string | null; notes?: string | null },
    successMsg?: string,
  ) =>
    start(async () => {
      await setClientMembershipStatusAction(d.id, status, opts);
      setMode("none");
      if (successMsg) toast.success(successMsg);
      onReload(d.id);
    });

  const openFreeze = () => {
    setActionDate(d.nextBillingDate ?? "");
    setActionNotes(d.notes ?? "");
    setMode("freeze");
  };

  const openEnding = () => {
    setActionDate(d.endDate ?? d.nextBillingDate ?? today);
    setActionNotes(d.notes ?? "");
    setMode("ending");
  };

  const onActiveGoCardless = Boolean(d.gocardlessSubscriptionId && d.gocardlessStatus === "active");
  const canSetupCard =
    (d.status === "active" || d.status === "frozen") && !isOnActiveStripe(d) && !onActiveGoCardless;
  const canSetupDirectDebit =
    (d.status === "active" || d.status === "frozen") && !onActiveGoCardless && !isOnActiveStripe(d);

  const copyDirectDebitLink = () =>
    startDdLink(async () => {
      const res = await createDirectDebitLinkAction(d.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      try {
        await navigator.clipboard.writeText(res.url);
        toast.success("Direct Debit setup link copied.");
      } catch {
        toast.info(res.url);
      }
    });

  const emailDirectDebitLink = () =>
    startDdEmail(async () => {
      const res = await emailDirectDebitLinkAction(d.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Direct Debit setup email sent to ${d.clientEmail}.`);
      onReload(d.id);
    });

  const copyCardSetupLink = () =>
    startLink(async () => {
      const res = await createMembershipSwitchLinkAction(d.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      try {
        await navigator.clipboard.writeText(res.url);
        toast.success("Card-setup link copied.");
      } catch {
        toast.info(res.url);
      }
    });

  const emailCardSetupLink = () =>
    startEmail(async () => {
      const res = await emailMembershipSwitchLinkAction(d.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Card-setup email sent to ${d.clientEmail}.`);
      onReload(d.id);
    });

  const creditBoxes = d.unlimitedSessions ? 0 : Math.max(d.sessionsQuantity, d.sessionsUsed);
  const over = d.sessionsUsed - d.sessionsQuantity;
  const usageLabel = d.unlimitedSessions
    ? "Unlimited sessions"
    : `${plural(d.sessionsQuantity, "session")} per ${plural(d.usageCount, d.usageInterval)}`;

  return (
    <Sheet open={!!detail} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Purchased membership" width={480}>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          {/* holder */}
          <div>
            <h3 style={detailH}>Membership holder</h3>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}>
              <Avatar initials={initials(d.clientName)} size={40} />
              <div style={{ minWidth: 0 }}>
                <Link href={`/clients/${d.clientId}`} className="mdir-name" style={{ fontSize: 15 }}>
                  {d.clientName}
                </Link>
                {d.clientEmail && (
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)", display: "flex", alignItems: "center", gap: 5 }}>
                    <Mail size={12} />
                    {d.clientEmail}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* plan summary */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>{d.membershipName}</div>
              <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 18 }}>{euros(d.priceCents)}</div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
              <span>{usageLabel}</span>
              <span style={{ color: "var(--text-tertiary)" }}>Billed every {plural(d.billingCount, d.billingInterval)}</span>
            </div>
          </div>

          {/* billing + status */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={detailLabel}>
                  {d.status === "frozen" ? "Resumes billing" : d.status === "ending" ? "Ends on" : "Next billing"}
                </div>
                <div style={{ fontSize: 13, marginTop: 3 }}>
                  {d.status === "ending" ? fmtDate(d.endDate) : fmtDate(d.nextBillingDate)}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={detailLabel}>Payment type</div>
                <div style={{ fontSize: 13, marginTop: 3, display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {d.gocardlessSubscriptionId ? (
                    <>
                      <Landmark size={13} /> GoCardless Direct Debit
                      {d.gocardlessStatus === "active" ? (
                        <Badge tone="green">Active</Badge>
                      ) : d.gocardlessStatus === "past_due" ? (
                        <Badge tone="amber">Past due</Badge>
                      ) : (
                        <Badge tone="neutral">{d.gocardlessStatus || "Pending"}</Badge>
                      )}
                    </>
                  ) : d.stripeSubscriptionId ? (
                    <>
                      <CreditCard size={13} /> Stripe
                      <BillingBadge
                        status={d.status}
                        stripeSubscriptionId={d.stripeSubscriptionId}
                        stripeStatus={d.stripeStatus}
                      />
                    </>
                  ) : (
                    <>
                      <Laptop size={13} /> Legacy / manual
                      <BillingBadge
                        status={d.status}
                        stripeSubscriptionId={d.stripeSubscriptionId}
                        stripeStatus={d.stripeStatus}
                      />
                    </>
                  )}
                </div>
              </div>
            </div>

            {canSetupCard && (
              <div style={inlinePanel}>
                <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                  Stripe recurring billing
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  Send a secure Stripe card-setup link. No payment is taken today; the first renewal stays anchored to the member&apos;s next billing date.
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button size="sm" variant="outline" disabled={linkPending} onClick={copyCardSetupLink}>
                    <Copy size={13} />
                    {linkPending ? "Creating link..." : "Copy card-setup link"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={emailPending || !stripeConnected || !d.clientEmail}
                    onClick={emailCardSetupLink}
                  >
                    <Mail size={13} />
                    {emailPending ? "Sending..." : "Email card-setup link"}
                  </Button>
                </div>
                {!stripeConnected ? (
                  <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                    Connect Stripe in{" "}
                    <Link href="/settings/integrations/stripe" style={{ color: "var(--accent-ink)" }}>
                      Settings &gt; Integrations &gt; Stripe
                    </Link>{" "}
                    to email card-setup links.
                  </div>
                ) : !d.clientEmail ? (
                  <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                    Add an email address on this client&apos;s profile to send them a card-setup email.
                  </div>
                ) : null}
              </div>
            )}

            {canSetupDirectDebit && (
              <div style={inlinePanel}>
                <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                  GoCardless Direct Debit (SEPA / Bacs)
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  Send a secure GoCardless mandate link. No payment is taken today; the first Direct Debit collection stays anchored to the member&apos;s next billing date.
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button size="sm" variant="outline" disabled={ddLinkPending} onClick={copyDirectDebitLink}>
                    <Copy size={13} />
                    {ddLinkPending ? "Creating link..." : "Copy Direct Debit link"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={ddEmailPending || !gocardlessConnected || !d.clientEmail}
                    onClick={emailDirectDebitLink}
                  >
                    <Mail size={13} />
                    {ddEmailPending ? "Sending..." : "Email Direct Debit link"}
                  </Button>
                </div>
                {!gocardlessConnected ? (
                  <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                    Connect GoCardless in{" "}
                    <Link href="/settings/integrations/gocardless" style={{ color: "var(--accent-ink)" }}>
                      Settings &gt; Integrations &gt; GoCardless Direct Debit
                    </Link>{" "}
                    to email Direct Debit links.
                  </div>
                ) : !d.clientEmail ? (
                  <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                    Add an email address on this client&apos;s profile to send them a Direct Debit email.
                  </div>
                ) : null}
              </div>
            )}

            {d.notes && (
              <div>
                <div style={detailLabel}>Notes</div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 3 }}>{d.notes}</div>
              </div>
            )}

            <div>
              <div style={detailLabel}>Status</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <StatusBadge status={d.status} />
                {d.status !== "active" && (
                  <button
                    style={actionPillBtn}
                    disabled={pending}
                    onClick={() => updateStatus("active", undefined, "Membership set to active.")}
                  >
                    {d.status === "frozen" || d.status === "ending" ? "Resume active" : "Reactivate"}
                  </button>
                )}
                {d.status !== "frozen" && (
                  <button style={actionPillBtn} disabled={pending} onClick={openFreeze}>
                    Freeze
                  </button>
                )}
                {d.status !== "ending" && (
                  <button style={actionPillBtn} disabled={pending} onClick={openEnding}>
                    Set ending
                  </button>
                )}
                {d.status !== "cancelled" && (
                  <button
                    style={actionPillBtn}
                    disabled={pending}
                    onClick={() => updateStatus("cancelled", undefined, "Membership cancelled.")}
                  >
                    Cancel
                  </button>
                )}
              </div>

              {mode === "freeze" && (
                <div style={inlinePanel}>
                  <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                    Freeze membership
                  </div>
                  <div>
                    <Label htmlFor="freeze-date">Resume billing date (optional)</Label>
                    <Input
                      id="freeze-date"
                      type="date"
                      value={actionDate}
                      onChange={(e) => setActionDate(e.target.value)}
                      style={{ padding: "8px 12px", fontSize: 13 }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="freeze-notes">Note (optional)</Label>
                    <Input
                      id="freeze-notes"
                      value={actionNotes}
                      onChange={(e) => setActionNotes(e.target.value)}
                      placeholder="e.g. Travel or injury hold"
                      style={{ padding: "8px 12px", fontSize: 13 }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <Button size="sm" variant="ghost" onClick={() => setMode("none")} disabled={pending}>
                      Back
                    </Button>
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        updateStatus(
                          "frozen",
                          { nextBillingDate: actionDate || null, notes: actionNotes.trim() || null },
                          "Membership frozen.",
                        )
                      }
                    >
                      Confirm freeze
                    </Button>
                  </div>
                </div>
              )}

              {mode === "ending" && (
                <div style={inlinePanel}>
                  <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                    Schedule membership end
                  </div>
                  <div>
                    <Label htmlFor="ending-date">End date</Label>
                    <Input
                      id="ending-date"
                      type="date"
                      value={actionDate}
                      onChange={(e) => setActionDate(e.target.value)}
                      style={{ padding: "8px 12px", fontSize: 13 }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ending-notes">Note (optional)</Label>
                    <Input
                      id="ending-notes"
                      value={actionNotes}
                      onChange={(e) => setActionNotes(e.target.value)}
                      placeholder="e.g. 30-day cancellation notice"
                      style={{ padding: "8px 12px", fontSize: 13 }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <Button size="sm" variant="ghost" onClick={() => setMode("none")} disabled={pending}>
                      Back
                    </Button>
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        updateStatus(
                          "ending",
                          { endDate: actionDate || null, notes: actionNotes.trim() || null },
                          "Membership marked as ending.",
                        )
                      }
                    >
                      Confirm ending
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* sessions used */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16 }}>
            <h3 style={detailH}>Sessions used</h3>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", margin: "6px 0 4px", display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Calendar size={12} /> {fmtDate(d.periodStart)} – {fmtDate(d.periodEnd)}
            </div>
            {d.unlimitedSessions ? (
              <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                Unlimited — {d.sessionsUsed} session{d.sessionsUsed === 1 ? "" : "s"} attended this period.
              </div>
            ) : (
              <>
                <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 8 }}>
                  {d.sessionsUsed} / {d.sessionsQuantity} credits used{over > 0 ? ` · ${over} over` : ""}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {Array.from({ length: creditBoxes }).map((_, i) => {
                    const used = i < d.sessionsUsed;
                    return (
                      <span
                        key={i}
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 6,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          border: used ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                          background: used ? "var(--accent-soft)" : "transparent",
                          color: used ? "var(--accent-ink)" : "transparent",
                        }}
                      >
                        <Check size={14} />
                      </span>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* bookings */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16 }}>
            <h3 style={detailH}>Bookings this period</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {d.bookings.length === 0 && (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>No credit-bearing bookings in this period.</div>
              )}
              {d.bookings.map((b, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", border: "1px solid var(--hairline)", borderRadius: "var(--radius)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, ...clip }}>{b.sessionName}</div>
                    <div style={{ fontSize: 11, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
                      {fmtDate(b.date)} · {b.startTime}
                    </div>
                  </div>
                  <Badge tone={b.status === "attended" ? "green" : "neutral"}>
                    {b.status === "attended" ? "Attended" : b.status === "no_show" ? "No-show" : "Booked"}
                  </Badge>
                </div>
              ))}
            </div>
          </div>

          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", borderTop: "1px solid var(--hairline)", paddingTop: 14, lineHeight: 1.6 }}>
            Credits shown are derived from this client&apos;s credit-bearing class bookings in the current usage period.
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── create / edit slide-over ──────────────────────────────────────────────────

function MembershipSheet({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: CatalogItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, start] = useTransition();

  // Basics
  const [name, setName] = useState("");
  const [categorySelect, setCategorySelect] = useState("");
  const [customCategory, setCustomCategory] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ProductVisibility>("all");

  // Pricing & Billing
  const [price, setPrice] = useState("0");
  const [joiningFeeOn, setJoiningFeeOn] = useState(false);
  const [joiningFee, setJoiningFee] = useState("0");
  const [billingCount, setBillingCount] = useState(1);
  const [billingInterval, setBillingInterval] = useState<Interval>("month");
  const [proRateOn, setProRateOn] = useState(false);
  const [proRateDay, setProRateDay] = useState(1);

  // Session Allowance
  const [unlimited, setUnlimited] = useState(false);
  const [sessionsQuantity, setSessionsQuantity] = useState(1);
  const [syncUsageInterval, setSyncUsageInterval] = useState(true);
  const [usageCount, setUsageCount] = useState(1);
  const [usageInterval, setUsageInterval] = useState<Interval>("week");

  // Access & Rules
  const [linkedClientsOn, setLinkedClientsOn] = useState(false);
  const [linkedClientsLimit, setLinkedClientsLimit] = useState(1);
  const [openAccess, setOpenAccess] = useState(false);
  const [priorityBooking, setPriorityBooking] = useState(false);
  const [priorityBookingCount, setPriorityBookingCount] = useState(1);
  const [priorityBookingUnit, setPriorityBookingUnit] = useState<PriorityBookingUnit>("day");
  const [presaleOn, setPresaleOn] = useState(false);
  const [presaleEnds, setPresaleEnds] = useState("");
  const [forSale, setForSale] = useState(true);

  const [seededKey, setSeededKey] = useState<string | null>(null);
  const currentKey = editing ? `edit-${editing.id}` : "new";
  if (open && seededKey !== currentKey) {
    setSeededKey(currentKey);
    setName(editing?.name ?? "");
    const existingCat = editing?.category ?? "";
    if (!existingCat) {
      setCategorySelect("");
      setCustomCategory("");
    } else if (CATEGORY_SET.has(existingCat)) {
      setCategorySelect(existingCat);
      setCustomCategory("");
    } else {
      setCategorySelect(CUSTOM_CATEGORY_VALUE);
      setCustomCategory(existingCat);
    }
    setDescription(editing?.description ?? "");
    setVisibility(editing?.visibility ?? "all");

    setPrice(editing ? (editing.priceCents / 100).toString() : "0");
    const hasFee = (editing?.joiningFeeCents ?? 0) > 0;
    setJoiningFeeOn(hasFee);
    setJoiningFee(hasFee && editing ? (editing.joiningFeeCents / 100).toString() : "0");
    setBillingCount(editing?.billingCount ?? 1);
    setBillingInterval(editing?.billingInterval ?? "month");
    const hasProRate = editing?.proRateDay != null;
    setProRateOn(hasProRate);
    setProRateDay(editing?.proRateDay ?? 1);

    setUnlimited(editing?.unlimitedSessions ?? false);
    setSessionsQuantity(editing?.sessionsQuantity ?? 1);
    setSyncUsageInterval(editing?.syncUsageInterval ?? true);
    setUsageCount(editing?.usageCount ?? 1);
    setUsageInterval(editing?.usageInterval ?? "week");

    const hasLinked = (editing?.linkedClientsLimit ?? 0) > 0;
    setLinkedClientsOn(hasLinked);
    setLinkedClientsLimit(hasLinked && editing ? editing.linkedClientsLimit : 1);
    setOpenAccess(editing?.openAccess ?? false);
    setPriorityBooking(editing?.priorityBooking ?? false);
    setPriorityBookingCount(editing?.priorityBookingCount ?? 1);
    setPriorityBookingUnit(editing?.priorityBookingUnit ?? "day");
    const hasPresale = Boolean(editing?.presaleEnds);
    setPresaleOn(hasPresale);
    setPresaleEnds(editing?.presaleEnds ?? "");
    setForSale(editing?.forSale ?? true);
  }
  if (!open && seededKey !== null) {
    setSeededKey(null);
  }

  const resolvedCategory =
    categorySelect === CUSTOM_CATEGORY_VALUE ? customCategory.trim() : categorySelect.trim();
  const priceCents = Math.round((parseFloat(price) || 0) * 100);
  const joiningFeeCents = joiningFeeOn ? Math.round((parseFloat(joiningFee) || 0) * 100) : 0;

  const toggleProRate = (next: boolean) => {
    setProRateOn(next);
    if (next) {
      setPresaleOn(false);
      setPresaleEnds("");
    }
  };

  const togglePresale = (next: boolean) => {
    setPresaleOn(next);
    if (next) {
      setProRateOn(false);
    } else {
      setPresaleEnds("");
    }
  };

  const submit = () => {
    if (!name.trim()) {
      toast.error("Give the membership a name.");
      return;
    }
    if (presaleOn && !presaleEnds) {
      toast.error("Choose a presale end date or turn off Presale.");
      return;
    }
    const payload = {
      name,
      category: resolvedCategory || null,
      description: description || null,
      priceCents,
      billingInterval,
      billingCount: Math.max(1, billingCount || 1),
      unlimitedSessions: unlimited,
      sessionsQuantity: Math.max(1, sessionsQuantity || 1),
      syncUsageInterval: unlimited ? true : syncUsageInterval,
      usageInterval: !unlimited && !syncUsageInterval ? usageInterval : null,
      usageCount: !unlimited && !syncUsageInterval ? Math.max(1, usageCount || 1) : null,
      proRateDay: proRateOn ? proRateDay : null,
      presaleEnds: presaleOn && presaleEnds ? presaleEnds : null,
      visibility,
      joiningFeeCents,
      openAccess,
      priorityBooking,
      priorityBookingCount: Math.max(1, priorityBookingCount || 1),
      priorityBookingUnit,
      linkedClientsLimit: linkedClientsOn ? Math.max(1, Math.min(10, linkedClientsLimit || 1)) : 0,
      forSale,
    };
    start(async () => {
      const res = editing
        ? await updateMembershipAction(editing.id, payload)
        : await createMembershipAction(payload);
      if (res.ok) {
        toast.success(editing ? "Membership updated." : "Membership created.");
        onSaved();
      } else {
        toast.error(res.error);
      }
    });
  };

  const remove = () => {
    if (!editing) return;
    start(async () => {
      await deleteMembershipAction(editing.id);
      toast.success("Membership removed.");
      onSaved();
    });
  };

  const selectedVisibility = VISIBILITY_OPTIONS.find((v) => v.value === visibility);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={editing ? "Edit membership" : "Create membership"} width={540}>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          {/* 1. Basics */}
          <div style={formSection}>
            <div style={formSectionHeading}>Basics</div>

            <div>
              <Label htmlFor="m-name">Name</Label>
              <Input
                id="m-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Small Group Personal Training"
                autoFocus
              />
            </div>

            <div>
              <Label htmlFor="m-cat">Category</Label>
              <SelectField
                id="m-cat"
                value={categorySelect}
                onChange={(e) => setCategorySelect(e.target.value)}
              >
                <option value="">Select a category...</option>
                {FITNESS_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value={CUSTOM_CATEGORY_VALUE}>Other / Custom...</option>
              </SelectField>
              {categorySelect === CUSTOM_CATEGORY_VALUE && (
                <div style={{ marginTop: 8 }}>
                  <Input
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="Enter custom category"
                  />
                </div>
              )}
            </div>

            <div>
              <Label htmlFor="m-desc">Description</Label>
              <Textarea
                id="m-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="What is included with this membership?"
              />
            </div>

            <div>
              <Label>Visibility</Label>
              <div style={segmentedWrap} role="radiogroup" aria-label="Visibility">
                {VISIBILITY_OPTIONS.map((opt) => {
                  const active = visibility === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setVisibility(opt.value)}
                      style={{
                        ...segmentedBtn,
                        background: active ? "var(--accent-soft)" : "transparent",
                        color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                        borderColor: active ? "var(--accent)" : "var(--hairline)",
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {selectedVisibility && (
                <div style={hintText}>{selectedVisibility.hint}</div>
              )}
            </div>
          </div>

          {/* 2. Pricing & Billing */}
          <div style={{ ...formSection, borderTop: "1px solid var(--hairline)", paddingTop: 18 }}>
            <div style={formSectionHeading}>Pricing &amp; billing</div>

            <div>
              <Label htmlFor="m-price">Price charged (€)</Label>
              <Input
                id="m-price"
                type="number"
                min={0}
                step="0.01"
                placeholder="0.00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>

            <Toggle
              on={joiningFeeOn}
              onChange={(on) => {
                setJoiningFeeOn(on);
                if (!on) setJoiningFee("0");
              }}
              label="Joining fee"
              hint="Charge a one-time upfront setup fee on sign-up"
            />
            {joiningFeeOn && (
              <div style={indentedBlock}>
                <Label htmlFor="m-fee">Joining fee (€)</Label>
                <Input
                  id="m-fee"
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="0.00"
                  value={joiningFee}
                  onChange={(e) => setJoiningFee(e.target.value)}
                />
              </div>
            )}

            <div>
              <Label>Billing cycle</Label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 13, color: "var(--text-tertiary)", whiteSpace: "nowrap" }}>Every</span>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={billingCount}
                  onChange={(e) => setBillingCount(Number(e.target.value))}
                  style={{ width: 88, padding: "10px 12px" }}
                />
                <div style={{ flex: 1 }}>
                  <SelectField
                    value={billingInterval}
                    onChange={(e) => setBillingInterval(e.target.value as Interval)}
                  >
                    <option value="day">day(s)</option>
                    <option value="week">week(s)</option>
                    <option value="month">month(s)</option>
                    <option value="year">year(s)</option>
                  </SelectField>
                </div>
              </div>
              <div style={hintText}>
                Clients will be billed {euros(priceCents)} every {plural(Math.max(1, billingCount || 1), billingInterval)}
                {joiningFeeOn && joiningFeeCents > 0 ? ` plus a ${euros(joiningFeeCents)} joining fee` : ""}.
              </div>
            </div>

            <Toggle
              on={proRateOn}
              onChange={toggleProRate}
              label="Pro-rate payment"
              hint={
                presaleOn
                  ? "Turns off Presale — aligns everyone's billing date to one day of the month"
                  : "Align first payment to a fixed billing day of the month (1–28)"
              }
            />
            {proRateOn && (
              <div style={indentedBlock}>
                <Label>Day of month to bill on</Label>
                <div style={dayGrid}>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((dayNum) => {
                    const picked = proRateDay === dayNum;
                    return (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => setProRateDay(dayNum)}
                        style={{
                          ...dayCell,
                          background: picked ? "var(--accent)" : "var(--field-bg)",
                          color: picked ? "var(--accent-contrast)" : "var(--text-primary)",
                          borderColor: picked ? "var(--accent)" : "var(--field-border)",
                          fontWeight: picked ? 600 : 400,
                        }}
                      >
                        {dayNum}
                      </button>
                    );
                  })}
                </div>
                <div style={hintText}>
                  First invoice is pro-rated to day {proRateDay} of the month.
                </div>
              </div>
            )}
          </div>

          {/* 3. Session Allowance */}
          <div style={{ ...formSection, borderTop: "1px solid var(--hairline)", paddingTop: 18 }}>
            <div style={formSectionHeading}>Session allowance</div>

            <Toggle
              on={unlimited}
              onChange={setUnlimited}
              label="Unlimited sessions"
              hint={`Unlimited class bookings each ${plural(Math.max(1, billingCount || 1), billingInterval)}`}
            />

            {!unlimited && (
              <div style={indentedBlock}>
                <div>
                  <Label htmlFor="m-sq">Sessions quantity</Label>
                  <Input
                    id="m-sq"
                    type="number"
                    min={1}
                    max={1000}
                    value={sessionsQuantity}
                    onChange={(e) => setSessionsQuantity(Number(e.target.value))}
                  />
                </div>

                <Toggle
                  on={syncUsageInterval}
                  onChange={setSyncUsageInterval}
                  label="Sync usage interval to billing interval"
                  hint={`Reset session credits every ${plural(Math.max(1, billingCount || 1), billingInterval)}`}
                />

                {!syncUsageInterval && (
                  <div>
                    <Label>Usage interval</Label>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 13, color: "var(--text-tertiary)", whiteSpace: "nowrap" }}>Every</span>
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={usageCount}
                        onChange={(e) => setUsageCount(Number(e.target.value))}
                        style={{ width: 88, padding: "10px 12px" }}
                      />
                      <div style={{ flex: 1 }}>
                        <SelectField
                          value={usageInterval}
                          onChange={(e) => setUsageInterval(e.target.value as Interval)}
                        >
                          <option value="day">day(s)</option>
                          <option value="week">week(s)</option>
                          <option value="month">month(s)</option>
                          <option value="year">year(s)</option>
                        </SelectField>
                      </div>
                    </div>
                    <div style={hintText}>
                      Allow {plural(Math.max(1, sessionsQuantity || 1), "session")} every{" "}
                      {plural(Math.max(1, usageCount || 1), usageInterval)}.
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. Access & Rules */}
          <div style={{ ...formSection, borderTop: "1px solid var(--hairline)", paddingTop: 18 }}>
            <div style={formSectionHeading}>Access &amp; rules</div>

            <Toggle
              on={linkedClientsOn}
              onChange={(on) => {
                setLinkedClientsOn(on);
                if (on && linkedClientsLimit < 1) setLinkedClientsLimit(1);
              }}
              label="Linked clients"
              hint="Allow family members or partners to share this membership"
            />
            {linkedClientsOn && (
              <div style={indentedBlock}>
                <Label htmlFor="m-linked-limit">Client limit (1–10)</Label>
                <SelectField
                  id="m-linked-limit"
                  value={linkedClientsLimit}
                  onChange={(e) => setLinkedClientsLimit(Number(e.target.value))}
                >
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {plural(n, "linked client")}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}

            <Toggle
              on={openAccess}
              onChange={setOpenAccess}
              label="Open Access"
              hint="Grant facility / door-access privileges with this plan"
            />

            <Toggle
              on={priorityBooking}
              onChange={setPriorityBooking}
              label="Priority Booking"
              hint="Let holders book classes ahead of the standard booking window"
            />
            {priorityBooking && (
              <div style={indentedBlock}>
                <Label>Booking lead time</Label>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={priorityBookingCount}
                    onChange={(e) => setPriorityBookingCount(Number(e.target.value))}
                    style={{ width: 88, padding: "10px 12px" }}
                  />
                  <div style={{ flex: 1 }}>
                    <SelectField
                      value={priorityBookingUnit}
                      onChange={(e) => setPriorityBookingUnit(e.target.value as PriorityBookingUnit)}
                    >
                      <option value="minute">minute(s)</option>
                      <option value="hour">hour(s)</option>
                      <option value="day">day(s)</option>
                      <option value="week">week(s)</option>
                    </SelectField>
                  </div>
                </div>
                <div style={hintText}>
                  Holders can book {plural(Math.max(1, priorityBookingCount || 1), priorityBookingUnit)} earlier than standard clients.
                </div>
              </div>
            )}

            <Toggle
              on={presaleOn}
              onChange={togglePresale}
              label="Presale"
              hint={
                proRateOn
                  ? "Turns off Pro-rate — delay billing start until a presale launch date"
                  : "Sell ahead of launch and start billing when the presale ends"
              }
            />
            {presaleOn && (
              <div style={indentedBlock}>
                <Label htmlFor="m-presale-ends">Presale ends</Label>
                <Input
                  id="m-presale-ends"
                  type="date"
                  value={presaleEnds}
                  onChange={(e) => setPresaleEnds(e.target.value)}
                />
              </div>
            )}

            <Toggle on={forSale} onChange={setForSale} label="For sale" hint="Available to assign or purchase" />
          </div>

          <div
            style={{
              display: "flex",
              gap: 10,
              justifyContent: "space-between",
              alignItems: "center",
              borderTop: "1px solid var(--hairline)",
              paddingTop: 14,
            }}
          >
            {editing ? (
              <Button variant="ghost" onClick={remove} disabled={pending} aria-label="Delete membership">
                <Trash2 size={14} />
              </Button>
            ) : (
              <span />
            )}
            <div style={{ display: "flex", gap: 10 }}>
              <Button variant="ghost" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={pending}>
                {pending ? "Saving..." : editing ? "Save changes" : "Create"}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── assign dialog ─────────────────────────────────────────────────────────────

function AssignDialog({
  open,
  catalog,
  clients,
  today,
  onClose,
  onAssigned,
}: {
  open: boolean;
  catalog: CatalogItem[];
  clients: ClientLite[];
  today: string;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const [pending, start] = useTransition();
  const [membershipId, setMembershipId] = useState<number | "">("");
  const [clientId, setClientId] = useState<number | "">("");
  const [clientQ, setClientQ] = useState("");
  const [startDate, setStartDate] = useState(today);

  const [seeded, setSeeded] = useState(false);
  if (open && !seeded) {
    setSeeded(true);
    setMembershipId(catalog[0]?.id ?? "");
    setClientId("");
    setClientQ("");
    setStartDate(today);
  }
  if (!open && seeded) setSeeded(false);

  const matches = useMemo(() => {
    const query = clientQ.trim().toLowerCase();
    return clients.filter((c) => (query ? c.name.toLowerCase().includes(query) : true)).slice(0, 8);
  }, [clientQ, clients]);
  const selectedClient = clients.find((c) => c.id === clientId);

  const submit = () => {
    if (!membershipId) return toast.error("Pick a membership.");
    if (!clientId) return toast.error("Pick a client.");
    start(async () => {
      const res = await assignMembershipAction(Number(membershipId), Number(clientId), startDate);
      if (res.ok) {
        toast.success("Membership assigned.");
        onAssigned();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Assign membership" width={480}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <Label htmlFor="a-mem">Membership</Label>
            <SelectField
              id="a-mem"
              value={membershipId}
              onChange={(e) => setMembershipId(e.target.value ? Number(e.target.value) : "")}
            >
              {catalog.length === 0 && <option value="">No memberships for sale</option>}
              {catalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} — {euros(m.priceCents)} / {plural(m.billingCount, m.billingInterval)}
                </option>
              ))}
            </SelectField>
          </div>

          <div>
            <Label htmlFor="a-client">Client</Label>
            {selectedClient ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 12px",
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                }}
              >
                <Avatar initials={initials(selectedClient.name)} size={26} />
                <span style={{ fontSize: 13 }}>{selectedClient.name}</span>
                <button
                  onClick={() => setClientId("")}
                  style={{
                    marginLeft: "auto",
                    background: "transparent",
                    border: "none",
                    color: "var(--text-tertiary)",
                    cursor: "pointer",
                    padding: "4px 8px",
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <Input id="a-client" value={clientQ} onChange={(e) => setClientQ(e.target.value)} placeholder="Search clients..." />
                {clientQ.trim() && (
                  <div style={{ marginTop: 6, border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden", maxHeight: 220, overflowY: "auto" }}>
                    {matches.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          setClientId(c.id);
                          setClientQ("");
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", padding: "8px 12px", background: "transparent", border: "none", borderBottom: "1px solid var(--hairline)", color: "var(--text-primary)", cursor: "pointer" }}
                      >
                        <Avatar initials={initials(c.name)} size={24} />
                        <span style={{ fontSize: 13 }}>{c.name}</span>
                      </button>
                    ))}
                    {matches.length === 0 && (
                      <div style={{ padding: "10px 12px", fontSize: 13, color: "var(--text-tertiary)" }}>No matches.</div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <div style={{ maxWidth: 220 }}>
            <Label htmlFor="a-start">Start date</Label>
            <Input id="a-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? "Assigning..." : "Assign"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── bits ──────────────────────────────────────────────────────────────────────

function SelectField({
  style,
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div style={{ position: "relative", width: "100%" }}>
      <select {...rest} style={{ ...selectStyle, ...style }}>
        {children}
      </select>
      <ChevronDown
        size={15}
        style={{
          position: "absolute",
          right: 12,
          top: "50%",
          transform: "translateY(-50%)",
          pointerEvents: "none",
          color: "var(--text-tertiary)",
        }}
      />
    </div>
  );
}

function Toggle({
  on,
  onChange,
  label,
  hint,
  disabled,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => !disabled && onChange(!on)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        width: "100%",
        textAlign: "left",
        background: "transparent",
        border: "none",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        padding: 0,
      }}
    >
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13.5, color: "var(--text-primary)" }}>{label}</div>
        {hint && <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 2 }}>{hint}</div>}
      </div>
      <span
        style={{
          width: 40,
          height: 23,
          borderRadius: 999,
          background: on ? "var(--accent)" : "var(--surface-2)",
          border: "1px solid var(--hairline)",
          position: "relative",
          flexShrink: 0,
          transition: "background 0.15s var(--ease)",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: on ? 19 : 2,
            width: 17,
            height: 17,
            borderRadius: "50%",
            background: "#fff",
            transition: "left 0.15s var(--ease)",
          }}
        />
      </span>
    </button>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; tone: "neutral" | "amber" | "green" | "red" | "info" }> = {
    active: { label: "Active", tone: "green" },
    frozen: { label: "Frozen", tone: "info" },
    ending: { label: "Ending", tone: "amber" },
    expired: { label: "Expired", tone: "red" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  };
  const m = map[status] ?? map.active;
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

function BillingBadge({
  status,
  stripeSubscriptionId,
  stripeStatus,
}: {
  status: string;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
}) {
  if (stripeStatus === "past_due") {
    return <Badge tone="red">Past due</Badge>;
  }
  if (stripeSubscriptionId && (stripeStatus === "active" || stripeStatus === "trialing")) {
    return <Badge tone="green">On Stripe</Badge>;
  }
  if (stripeStatus === "pending_setup") {
    return <Badge tone="amber">Setup pending</Badge>;
  }
  if (!stripeSubscriptionId && (status === "active" || status === "frozen")) {
    return <Badge tone="neutral">Legacy billing</Badge>;
  }
  return null;
}

function initials(name: string) {
  const [a, b = ""] = name.trim().split(/\s+/);
  return initialsOf(a ?? "", b) || "?";
}

const sectionTitle: React.CSSProperties = {
  margin: 0,
  fontFamily: "var(--font-heading), sans-serif",
  fontSize: 16,
  textTransform: "uppercase",
  letterSpacing: "0.02em",
};
const detailH: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-secondary)",
  fontFamily: "var(--font-mono), monospace",
};
const detailLabel: React.CSSProperties = {
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-tertiary)",
  fontFamily: "var(--font-mono), monospace",
};
const formSection: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
};
const formSectionHeading: React.CSSProperties = {
  fontSize: 11,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--text-tertiary)",
  fontFamily: "var(--font-mono), monospace",
};
const indentedBlock: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  padding: "12px 14px",
  borderRadius: "var(--radius)",
  background: "var(--surface-2)",
  border: "1px solid var(--hairline)",
};
const hintText: React.CSSProperties = {
  fontSize: 11.5,
  color: "var(--text-tertiary)",
  marginTop: 6,
  lineHeight: 1.45,
};
const segmentedWrap: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: 6,
};
const segmentedBtn: React.CSSProperties = {
  padding: "9px 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  fontSize: 12.5,
  fontWeight: 500,
  cursor: "pointer",
  transition: "background 0.15s var(--ease), border-color 0.15s var(--ease)",
};
const dayGrid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(7, 1fr)",
  gap: 6,
};
const dayCell: React.CSSProperties = {
  height: 34,
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--field-border)",
  fontSize: 12.5,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};
const migrationBar: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "14px 16px",
  marginBottom: 14,
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
};
const tabBar: React.CSSProperties = {
  display: "flex",
  gap: 6,
  flexWrap: "wrap",
  marginBottom: 12,
};
const tabBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  fontSize: 12.5,
  fontWeight: 500,
  cursor: "pointer",
};
const inlinePanel: React.CSSProperties = {
  marginTop: 12,
  padding: 14,
  borderRadius: "var(--radius)",
  background: "var(--surface-2)",
  border: "1px solid var(--hairline)",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};
const card: React.CSSProperties = {
  position: "relative",
  textAlign: "left",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  background: "var(--surface-1)",
  padding: "16px 16px 34px",
  cursor: "pointer",
};
const row: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1.4fr 1.4fr 1.35fr 0.8fr 1fr 0.8fr",
  gap: 10,
  padding: "11px 16px",
  borderBottom: "1px solid var(--hairline)",
  alignItems: "center",
  fontSize: 13,
};
const headRow: React.CSSProperties = {
  background: "var(--surface-1)",
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-tertiary)",
  fontFamily: "var(--font-mono), monospace",
};
const clip: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const miniBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  color: "var(--text-secondary)",
  cursor: "pointer",
  fontSize: 11.5,
  padding: "5px 12px",
};
const actionPillBtn: React.CSSProperties = {
  background: "var(--surface-2)",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  color: "var(--text-primary)",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 500,
  padding: "6px 12px",
};
const selectStyle: React.CSSProperties = {
  height: 42,
  padding: "0 36px 0 12px",
  borderRadius: "var(--radius-field)",
  border: "1px solid var(--field-border)",
  background: "var(--field-bg)",
  color: "var(--text-primary)",
  fontSize: 13.5,
  width: "100%",
  appearance: "none",
  WebkitAppearance: "none",
  cursor: "pointer",
};

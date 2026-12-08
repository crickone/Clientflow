"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Mail,
  Minus,
  Package as PackageIcon,
  Plus,
  Trash2,
  UserPlus,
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
import type { Pace, PurchasedPackageDetail } from "@/lib/sessionPackages";
import {
  adjustPackageCreditsAction,
  assignPackageAction,
  createPackageAction,
  deletePackageAction,
  getPurchasedPackageAction,
  setClientPackageStatusAction,
  updatePackageAction,
} from "@/app/session-packages/actions";

// ── shapes ────────────────────────────────────────────────────────────────────

export interface CatalogItem {
  id: number;
  name: string;
  category: string | null;
  description: string | null;
  priceCents: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  unlimitedDuration: boolean;
  expirationCount: number;
  expirationInterval: Interval;
  singlePurchase: boolean;
  activateOnFirstBooking: boolean;
  autoRenewal: boolean;
  restrictToMembers: boolean;
  restrictedMembershipIds: string | null;
  visibility: ProductVisibility;
  openAccess: boolean;
  priorityBooking: boolean;
  priorityBookingCount: number;
  priorityBookingUnit: PriorityBookingUnit;
  forSale: boolean;
  activePayments: number;
}

interface PurchasedItem {
  id: number;
  clientId: number;
  clientName: string;
  packageName: string;
  priceCents: number;
  status: string;
  startDate: string;
  endDate: string | null;
  sessionsUsed: number;
  sessionsTotal: number;
  unlimitedSessions: boolean;
  activated: boolean;
  pace: Pace;
}

interface ClientLite {
  id: number;
  name: string;
}

interface MembershipLite {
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
function sessionsLabel(m: { unlimitedSessions: boolean; sessionsQuantity: number }) {
  return m.unlimitedSessions ? "Unlimited sessions" : plural(m.sessionsQuantity, "session");
}
function durationLabel(m: {
  unlimitedDuration: boolean;
  expirationCount: number;
  expirationInterval: string;
}) {
  return m.unlimitedDuration ? "No expiry" : plural(m.expirationCount, m.expirationInterval);
}
function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IE", {
    day: "numeric",
    month: "short",
    year: "2-digit",
  });
}
function parseRestrictedIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

const STATUS_FILTERS = [
  { key: "all", label: "All statuses" },
  { key: "active", label: "Active" },
  { key: "expired", label: "Expired" },
  { key: "cancelled", label: "Cancelled" },
];
const PACE_FILTERS = [
  { key: "all", label: "All usage" },
  { key: "ahead", label: "Ahead" },
  { key: "on_track", label: "On track" },
  { key: "behind", label: "Behind" },
];
const VISIBILITY_OPTIONS: { value: ProductVisibility; label: string; hint: string }[] = [
  { value: "public", label: "Public", hint: "Visible on your public booking page and storefront." },
  { value: "all", label: "All clients", hint: "Visible to logged-in clients in the member app." },
  { value: "private", label: "Just me (Private)", hint: "Hidden from clients; staff can assign manually." },
];

const CUSTOM_CATEGORY_VALUE = "__custom__";
const CATEGORY_SET = new Set<string>(FITNESS_CATEGORIES);

// ── main view ─────────────────────────────────────────────────────────────────

export function PackagesView({
  catalog,
  purchased,
  clients,
  memberships = [],
  today,
}: {
  catalog: CatalogItem[];
  purchased: PurchasedItem[];
  clients: ClientLite[];
  memberships?: MembershipLite[];
  today: string;
}) {
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [pace, setPace] = useState("all");
  const [detail, setDetail] = useState<PurchasedPackageDetail | null>(null);
  const [, startDetail] = useTransition();

  const openDetail = (id: number) =>
    startDetail(async () => {
      const d = await getPurchasedPackageAction(id);
      if (d) setDetail(d);
      else toast.error("Could not load package details.");
    });

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return purchased
      .filter((r) => (status === "all" ? true : r.status === status))
      .filter((r) => (pace === "all" ? true : r.pace === pace))
      .filter((r) =>
        query
          ? r.clientName.toLowerCase().includes(query) || r.packageName.toLowerCase().includes(query)
          : true,
      );
  }, [purchased, q, status, pace]);

  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      {/* catalog */}
      <div>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
          <h3 style={sectionTitle}>Packages</h3>
          <span style={{ marginLeft: 10, fontSize: 12, color: "var(--text-tertiary)" }}>{catalog.length}</span>
          <Button style={{ marginLeft: "auto" }} onClick={openCreate}>
            <Plus size={15} />
            Create package
          </Button>
        </div>

        {catalog.length === 0 ? (
          <EmptyState
            icon={<PackageIcon size={32} strokeWidth={1.4} />}
            title="No packages yet"
            message="Create your first prepaid bundle."
          />
        ) : (
          <RevealGroup style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 14 }}>
            {catalog.map((m) => (
              <Reveal key={m.id}>
                <button onClick={() => { setEditing(m); setSheetOpen(true); }} style={{ ...card, width: "100%", height: "100%" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>{m.name}</div>
                    <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 18 }}>{euros(m.priceCents)}</div>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 6, fontSize: 12.5 }}>
                    <span style={{ color: "var(--text-tertiary)" }}>{m.category || "—"}</span>
                    <span style={{ color: "var(--text-secondary)" }}>{sessionsLabel(m)}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 4 }}>{durationLabel(m)}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {m.singlePurchase && <Badge tone="neutral">Single purchase</Badge>}
                    {m.autoRenewal && <Badge tone="info">Auto-renewal</Badge>}
                    {m.activateOnFirstBooking && <Badge tone="neutral">Activates on booking</Badge>}
                    {m.restrictToMembers && <Badge tone="amber">Members only</Badge>}
                    {m.visibility === "private" && <Badge tone="neutral">Private</Badge>}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12 }}>
                    {m.forSale ? (
                      <Badge tone="green">For sale</Badge>
                    ) : (
                      <Badge tone="neutral">Not for sale</Badge>
                    )}
                    <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{plural(m.activePayments, "active")}</span>
                  </div>
                  <ChevronRight size={16} style={{ position: "absolute", right: 12, bottom: 12, color: "var(--text-tertiary)" }} />
                </button>
              </Reveal>
            ))}
          </RevealGroup>
        )}
      </div>

      {/* purchased */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
          <h3 style={sectionTitle}>Purchased packages</h3>
          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{filtered.length}</span>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ width: 200 }}>
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search..."
                style={{ padding: "8px 12px", fontSize: 13 }}
              />
            </div>
            <div style={{ width: 150 }}>
              <SelectField
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={{ height: 38, fontSize: 13 }}
              >
                {STATUS_FILTERS.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </SelectField>
            </div>
            <div style={{ width: 145 }}>
              <SelectField
                value={pace}
                onChange={(e) => setPace(e.target.value)}
                style={{ height: 38, fontSize: 13 }}
              >
                {PACE_FILTERS.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </SelectField>
            </div>
            <Button variant="outline" onClick={() => setAssignOpen(true)}>
              <UserPlus size={15} />
              Assign
            </Button>
          </div>
        </div>

        <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 800 }}>
              <div style={{ ...row, ...headRow }}>
                <div>Client</div>
                <div>Package</div>
                <div>Status</div>
                <div>Start</div>
                <div>End</div>
                <div>Credits</div>
                <div style={{ textAlign: "right" }}>Usage</div>
              </div>
              {filtered.length === 0 && (
                <div style={{ padding: "26px 16px", textAlign: "center", color: "var(--text-tertiary)", fontSize: 13 }}>
                  No purchased packages.
                </div>
              )}
              {filtered.map((r) => (
                <div key={r.id} style={{ ...row, cursor: "pointer" }} onClick={() => openDetail(r.id)}>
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
                  <div style={clip}>{r.packageName}</div>
                  <div><StatusBadge status={r.status} /></div>
                  <div style={cellMuted}>{fmtDate(r.startDate)}</div>
                  <div style={cellMuted}>{fmtDate(r.endDate)}</div>
                  <div style={{ fontFamily: "var(--font-mono), monospace", fontSize: 12.5 }}>
                    {r.unlimitedSessions ? "Unlimited" : `${r.sessionsUsed} / ${r.sessionsTotal}`}
                  </div>
                  <div style={{ textAlign: "right" }}><PaceBadge pace={r.pace} /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <PackageSheet
        open={sheetOpen}
        editing={editing}
        memberships={memberships}
        onClose={() => setSheetOpen(false)}
        onSaved={() => { setSheetOpen(false); router.refresh(); }}
      />

      <AssignDialog
        open={assignOpen}
        catalog={catalog.filter((m) => m.forSale)}
        clients={clients}
        today={today}
        onClose={() => setAssignOpen(false)}
        onAssigned={() => { setAssignOpen(false); router.refresh(); }}
      />

      <PackageDetailSheet
        detail={detail}
        onClose={() => setDetail(null)}
        onReload={(id) => { openDetail(id); router.refresh(); }}
      />
    </div>
  );
}

// ── create / edit slide-over ──────────────────────────────────────────────────

function PackageSheet({
  open,
  editing,
  memberships,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: CatalogItem | null;
  memberships: MembershipLite[];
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
  const [restrictToMembers, setRestrictToMembers] = useState(false);
  const [restrictedIds, setRestrictedIds] = useState<number[]>([]);

  // Pricing & Credits
  const [price, setPrice] = useState("0");
  const [unlimitedSessions, setUnlimitedSessions] = useState(false);
  const [sessionsQuantity, setSessionsQuantity] = useState(12);
  const [unlimitedDuration, setUnlimitedDuration] = useState(false);
  const [expirationCount, setExpirationCount] = useState(4);
  const [expirationInterval, setExpirationInterval] = useState<Interval>("week");

  // Purchase & Access Rules
  const [singlePurchase, setSinglePurchase] = useState(false);
  const [autoRenewal, setAutoRenewal] = useState(false);
  const [activateOnFirstBooking, setActivateOnFirstBooking] = useState(false);
  const [openAccess, setOpenAccess] = useState(false);
  const [priorityBooking, setPriorityBooking] = useState(false);
  const [priorityBookingCount, setPriorityBookingCount] = useState(1);
  const [priorityBookingUnit, setPriorityBookingUnit] = useState<PriorityBookingUnit>("day");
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
    setRestrictToMembers(editing?.restrictToMembers ?? false);
    setRestrictedIds(parseRestrictedIds(editing?.restrictedMembershipIds));

    setPrice(editing ? (editing.priceCents / 100).toString() : "0");
    setUnlimitedSessions(editing?.unlimitedSessions ?? false);
    setSessionsQuantity(editing?.sessionsQuantity ?? 12);
    setUnlimitedDuration(editing?.unlimitedDuration ?? false);
    setExpirationCount(editing?.expirationCount ?? 4);
    setExpirationInterval(editing?.expirationInterval ?? "week");

    setSinglePurchase(editing?.singlePurchase ?? false);
    setAutoRenewal(editing?.singlePurchase ? false : (editing?.autoRenewal ?? false));
    setActivateOnFirstBooking(editing?.unlimitedDuration ? false : (editing?.activateOnFirstBooking ?? false));
    setOpenAccess(editing?.openAccess ?? false);
    setPriorityBooking(editing?.priorityBooking ?? false);
    setPriorityBookingCount(editing?.priorityBookingCount ?? 1);
    setPriorityBookingUnit(editing?.priorityBookingUnit ?? "day");
    setForSale(editing?.forSale ?? true);
  }
  if (!open && seededKey !== null) {
    setSeededKey(null);
  }

  const resolvedCategory =
    categorySelect === CUSTOM_CATEGORY_VALUE ? customCategory.trim() : categorySelect.trim();
  const priceCents = Math.round((parseFloat(price) || 0) * 100);

  const toggleRestrictedId = (id: number) => {
    setRestrictedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSinglePurchase = (next: boolean) => {
    setSinglePurchase(next);
    if (next) setAutoRenewal(false);
  };

  const toggleUnlimitedDuration = (next: boolean) => {
    setUnlimitedDuration(next);
    if (next) setActivateOnFirstBooking(false);
  };

  const submit = () => {
    if (!name.trim()) return toast.error("Give the package a name.");
    const payload = {
      name,
      category: resolvedCategory || null,
      description: description || null,
      priceCents,
      unlimitedSessions,
      sessionsQuantity: Math.max(1, sessionsQuantity || 1),
      unlimitedDuration,
      expirationCount: Math.max(1, expirationCount || 1),
      expirationInterval,
      singlePurchase,
      activateOnFirstBooking: unlimitedDuration ? false : activateOnFirstBooking,
      autoRenewal: singlePurchase ? false : autoRenewal,
      restrictToMembers,
      restrictedMembershipIds: restrictToMembers && restrictedIds.length > 0 ? restrictedIds : null,
      visibility,
      openAccess,
      priorityBooking,
      priorityBookingCount: Math.max(1, priorityBookingCount || 1),
      priorityBookingUnit,
      forSale,
    };
    start(async () => {
      const res = editing
        ? await updatePackageAction(editing.id, payload)
        : await createPackageAction(payload);
      if (res.ok) {
        toast.success(editing ? "Package updated." : "Package created.");
        onSaved();
      } else {
        toast.error(res.error);
      }
    });
  };

  const remove = () => {
    if (!editing) return;
    start(async () => {
      await deletePackageAction(editing.id);
      toast.success("Package removed.");
      onSaved();
    });
  };

  const selectedVisibility = VISIBILITY_OPTIONS.find((v) => v.value === visibility);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={editing ? "Edit package" : "Create package"} width={540}>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          {/* 1. Basics */}
          <div style={formSection}>
            <div style={formSectionHeading}>Basics</div>

            <div>
              <Label htmlFor="p-name">Name</Label>
              <Input
                id="p-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. 6 Week Transformation Pack"
                autoFocus
              />
            </div>

            <div>
              <Label htmlFor="p-cat">Category</Label>
              <SelectField
                id="p-cat"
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
              <Label htmlFor="p-desc">Description</Label>
              <Textarea
                id="p-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="What is included with this package?"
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
              {selectedVisibility && <div style={hintText}>{selectedVisibility.hint}</div>}
            </div>

            <Toggle
              on={restrictToMembers}
              onChange={(on) => {
                setRestrictToMembers(on);
                if (!on) setRestrictedIds([]);
              }}
              label="Restrict purchases to membership holders"
              hint="Only clients holding selected active memberships can buy this package"
            />
            {restrictToMembers && (
              <div style={indentedBlock}>
                <Label>Eligible memberships</Label>
                {memberships.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                    No active membership plans exist yet. Any active membership holder will qualify once plans are created.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {memberships.map((m) => {
                      const checked = restrictedIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleRestrictedId(m.id)}
                          style={{
                            ...checklistItem,
                            borderColor: checked ? "var(--accent)" : "var(--hairline)",
                            background: checked ? "var(--accent-soft)" : "var(--surface-1)",
                          }}
                        >
                          <span
                            style={{
                              width: 18,
                              height: 18,
                              borderRadius: 5,
                              border: checked ? "1px solid var(--accent)" : "1px solid var(--field-border)",
                              background: checked ? "var(--accent)" : "transparent",
                              color: checked ? "var(--accent-contrast)" : "transparent",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <Check size={12} />
                          </span>
                          <span style={{ fontSize: 13, color: "var(--text-primary)" }}>{m.name}</span>
                        </button>
                      );
                    })}
                    <div style={hintText}>
                      {restrictedIds.length === 0
                        ? "Leave all unchecked to allow any active membership holder."
                        : `${plural(restrictedIds.length, "membership plan")} selected.`}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Pricing & Credits */}
          <div style={{ ...formSection, borderTop: "1px solid var(--hairline)", paddingTop: 18 }}>
            <div style={formSectionHeading}>Pricing &amp; credits</div>

            <div>
              <Label htmlFor="p-price">Price charged (€)</Label>
              <Input
                id="p-price"
                type="number"
                min={0}
                step="0.01"
                placeholder="0.00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>

            <Toggle
              on={unlimitedSessions}
              onChange={setUnlimitedSessions}
              label="Unlimited sessions"
              hint="No cap on the number of classes included"
            />
            {!unlimitedSessions && (
              <div style={indentedBlock}>
                <Label htmlFor="p-sq">Session credits</Label>
                <Input
                  id="p-sq"
                  type="number"
                  min={1}
                  max={1000}
                  value={sessionsQuantity}
                  onChange={(e) => setSessionsQuantity(Number(e.target.value))}
                />
              </div>
            )}

            <Toggle
              on={unlimitedDuration}
              onChange={toggleUnlimitedDuration}
              label="Unlimited duration"
              hint="Credits never expire"
            />
            {!unlimitedDuration && (
              <div style={indentedBlock}>
                <Label>Expires after purchase</Label>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={expirationCount}
                    onChange={(e) => setExpirationCount(Number(e.target.value))}
                    style={{ width: 88, padding: "10px 12px" }}
                  />
                  <div style={{ flex: 1 }}>
                    <SelectField
                      value={expirationInterval}
                      onChange={(e) => setExpirationInterval(e.target.value as Interval)}
                    >
                      <option value="day">day(s)</option>
                      <option value="week">week(s)</option>
                      <option value="month">month(s)</option>
                      <option value="year">year(s)</option>
                    </SelectField>
                  </div>
                </div>
                <div style={hintText}>
                  Package expires {plural(Math.max(1, expirationCount || 1), expirationInterval)} after{" "}
                  {activateOnFirstBooking ? "first booking" : "purchase"}.
                </div>
              </div>
            )}
          </div>

          {/* 3. Purchase & Access Rules */}
          <div style={{ ...formSection, borderTop: "1px solid var(--hairline)", paddingTop: 18 }}>
            <div style={formSectionHeading}>Purchase &amp; access rules</div>

            <Toggle
              on={singlePurchase}
              onChange={toggleSinglePurchase}
              label="Single purchase"
              hint="Limit this package to one purchase per client (disables Auto-renewal)"
            />

            <Toggle
              on={autoRenewal}
              onChange={setAutoRenewal}
              disabled={singlePurchase}
              label="Allow Auto-renewal"
              hint={
                singlePurchase
                  ? "Unavailable when Single purchase is enabled"
                  : "Automatically renew this bundle when credits run out or it expires"
              }
            />

            <Toggle
              on={activateOnFirstBooking}
              onChange={setActivateOnFirstBooking}
              disabled={unlimitedDuration}
              label="Activate on first booking"
              hint={
                unlimitedDuration
                  ? "Unavailable when Unlimited duration is enabled"
                  : "Start the expiry countdown on the client's first booked class"
              }
            />

            <Toggle
              on={openAccess}
              onChange={setOpenAccess}
              label="Open Access"
              hint="Grant facility / door-access privileges while this package is active"
            />

            <Toggle
              on={priorityBooking}
              onChange={setPriorityBooking}
              label="Priority Booking"
              hint="Let package holders book classes ahead of the standard booking window"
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
              <Button variant="ghost" onClick={remove} disabled={pending} aria-label="Delete package">
                <Trash2 size={14} />
              </Button>
            ) : (
              <span />
            )}
            <div style={{ display: "flex", gap: 10 }}>
              <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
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
  const [packageId, setPackageId] = useState<number | "">("");
  const [clientId, setClientId] = useState<number | "">("");
  const [clientQ, setClientQ] = useState("");
  const [startDate, setStartDate] = useState(today);

  const [seeded, setSeeded] = useState(false);
  if (open && !seeded) {
    setSeeded(true);
    setPackageId(catalog[0]?.id ?? "");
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
    if (!packageId) return toast.error("Pick a package.");
    if (!clientId) return toast.error("Pick a client.");
    start(async () => {
      const res = await assignPackageAction(Number(packageId), Number(clientId), startDate);
      if (res.ok) {
        toast.success("Package assigned.");
        onAssigned();
      } else {
        toast.error(res.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Assign package" width={480}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <Label htmlFor="ap-pkg">Package</Label>
            <SelectField
              id="ap-pkg"
              value={packageId}
              onChange={(e) => setPackageId(e.target.value ? Number(e.target.value) : "")}
            >
              {catalog.length === 0 && <option value="">No packages for sale</option>}
              {catalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} — {euros(m.priceCents)} · {sessionsLabel(m)}
                </option>
              ))}
            </SelectField>
          </div>

          <div>
            <Label htmlFor="ap-client">Client</Label>
            {selectedClient ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", border: "1px solid var(--hairline)", borderRadius: "var(--radius)" }}>
                <Avatar initials={initials(selectedClient.name)} size={26} />
                <span style={{ fontSize: 13 }}>{selectedClient.name}</span>
                <button
                  onClick={() => setClientId("")}
                  style={{ marginLeft: "auto", background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: "4px 8px" }}
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <Input id="ap-client" value={clientQ} onChange={(e) => setClientQ(e.target.value)} placeholder="Search clients..." />
                {clientQ.trim() && (
                  <div style={{ marginTop: 6, border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden", maxHeight: 220, overflowY: "auto" }}>
                    {matches.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => { setClientId(c.id); setClientQ(""); }}
                        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", padding: "8px 12px", background: "transparent", border: "none", borderBottom: "1px solid var(--hairline)", color: "var(--text-primary)", cursor: "pointer" }}
                      >
                        <Avatar initials={initials(c.name)} size={24} />
                        <span style={{ fontSize: 13 }}>{c.name}</span>
                      </button>
                    ))}
                    {matches.length === 0 && <div style={{ padding: "10px 12px", fontSize: 13, color: "var(--text-tertiary)" }}>No matches.</div>}
                  </div>
                )}
              </>
            )}
          </div>

          <div style={{ maxWidth: 220 }}>
            <Label htmlFor="ap-start">Start date</Label>
            <Input id="ap-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending}>{pending ? "Assigning..." : "Assign"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── detail slide-over ─────────────────────────────────────────────────────────

function PackageDetailSheet({
  detail,
  onClose,
  onReload,
}: {
  detail: PurchasedPackageDetail | null;
  onClose: () => void;
  onReload: (id: number) => void;
}) {
  const [pending, start] = useTransition();
  if (!detail) return null;
  const d = detail;

  const setStatus = (status: "active" | "expired" | "cancelled") =>
    start(async () => {
      await setClientPackageStatusAction(d.id, status);
      onReload(d.id);
    });
  const adjust = (delta: number) =>
    start(async () => {
      await adjustPackageCreditsAction(d.id, delta);
      onReload(d.id);
    });

  const remaining = d.unlimitedSessions ? null : Math.max(0, d.sessionsTotal - d.sessionsUsed);

  return (
    <Sheet open={!!detail} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Purchased package" width={460}>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div>
            <h3 style={detailH}>Package holder</h3>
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

          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>{d.packageName}</div>
              <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 18 }}>{euros(d.priceCents)}</div>
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
              <StatusBadge status={d.status} />
              <PaceBadge pace={d.pace} />
              {!d.activated && <Badge tone="amber">Not activated</Badge>}
            </div>
          </div>

          {/* dates */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16, display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={detailLabel}>Start</div>
              <div style={{ fontSize: 13, marginTop: 3 }}>{fmtDate(d.startDate)}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={detailLabel}>Expires</div>
              <div style={{ fontSize: 13, marginTop: 3, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Calendar size={13} /> {fmtDate(d.endDate)}
              </div>
            </div>
          </div>

          {/* credits */}
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={detailH}>Credits used</h3>
              {!d.unlimitedSessions && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button style={roundBtn} disabled={pending || d.sessionsUsed <= 0} onClick={() => adjust(-1)} aria-label="Remove a credit">
                    <Minus size={14} />
                  </button>
                  <button style={roundBtn} disabled={pending} onClick={() => adjust(1)} aria-label="Add a credit">
                    <Plus size={14} />
                  </button>
                </div>
              )}
            </div>
            {d.unlimitedSessions ? (
              <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 8 }}>Unlimited — {d.sessionsUsed} used.</div>
            ) : (
              <>
                <div style={{ fontSize: 13, color: "var(--text-secondary)", margin: "8px 0" }}>
                  {d.sessionsUsed} / {d.sessionsTotal} used · {remaining} remaining
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {Array.from({ length: Math.max(d.sessionsTotal, d.sessionsUsed) }).map((_, i) => {
                    const used = i < d.sessionsUsed;
                    return (
                      <span
                        key={i}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          border: used ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                          background: used ? "var(--accent-soft)" : "transparent",
                        }}
                      />
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 14, display: "flex", gap: 10 }}>
            {d.status === "active" ? (
              <Button size="sm" variant="outline" onClick={() => setStatus("cancelled")} disabled={pending}>Cancel package</Button>
            ) : d.status === "cancelled" ? (
              <Button size="sm" variant="outline" onClick={() => setStatus("active")} disabled={pending}>Reactivate</Button>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Sheet>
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
  const map: Record<string, { label: string; tone: "neutral" | "amber" | "green" | "red" }> = {
    active: { label: "Active", tone: "green" },
    expired: { label: "Expired", tone: "amber" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  };
  const m = map[status] ?? map.active;
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

function PaceBadge({ pace }: { pace: Pace }) {
  const map: Record<Pace, { label: string; tone: "neutral" | "amber" | "green" | "red" } | null> = {
    ahead: { label: "Ahead", tone: "neutral" },
    behind: { label: "Behind", tone: "amber" },
    on_track: { label: "On track", tone: "green" },
    na: null,
  };
  const m = map[pace];
  if (!m) return <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>—</span>;
  return <Badge tone={m.tone}>{m.label}</Badge>;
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
const checklistItem: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  width: "100%",
  textAlign: "left",
  padding: "9px 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  cursor: "pointer",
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
  gridTemplateColumns: "1.4fr 1.4fr 0.9fr 0.9fr 0.9fr 0.8fr 0.9fr",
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
const cellMuted: React.CSSProperties = { color: "var(--text-secondary)", fontSize: 12.5 };
const clip: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const roundBtn: React.CSSProperties = {
  width: 28,
  height: 28,
  borderRadius: "50%",
  border: "1px solid var(--hairline)",
  background: "transparent",
  color: "var(--text-secondary)",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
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

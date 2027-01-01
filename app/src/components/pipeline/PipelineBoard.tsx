"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import Link from "next/link";
import {
  ArrowUpDown,
  Filter,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";

import type { LeadWithSla } from "@/lib/leads";
import { setLeadStageAction } from "@/app/leads/actions";
import { WON_ROLES, type StageRecord } from "@/lib/pipeline/roles";
import type { PipelineRecord } from "@/lib/pipeline/pipelineRepo";
import {
  ALL_TIME,
  LEAD_RANGE_LABELS,
  LEAD_RANGE_PRESETS,
  inLeadRange,
  leadRangeBounds,
  leadRangeLabel,
  parseLeadRange,
  serializeLeadRange,
  type LeadRange,
} from "@/lib/pipeline/leadDateRange";
import { DateRangePicker } from "@/components/ui/DateRangePicker";
import { CallDialog } from "@/components/leads/CallDialog";
import { LeadList } from "@/components/leads/LeadList";
import { LeadCard } from "./LeadCard";
import { StageColumn } from "./StageColumn";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { PipelineStagesManager } from "@/components/settings/PipelineStagesManager";
import { NewPipelineButton, PipelineSettings } from "./PipelineControls";

const WON_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const INITIAL_COL_LIMIT = 40;
const COL_LOAD_STEP = 60;
const REFRESH_INTERVAL_MS = 120_000;
const FOCUS_REFRESH_COOLDOWN_MS = 60_000;

/** Distinct, non-null, sorted values — for populating a filter dropdown's options. */
function distinctValues(values: (string | null)[]): string[] {
  return [...new Set(values)].filter((v): v is string => Boolean(v)).sort();
}

/**
 * The column under the pointer wins, falling back to overlap when the pointer
 * is between columns. Overlap alone picked the neighbouring column whenever
 * most of the card hung over it.
 */
const dropUnderPointer: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length > 0 ? under : rectIntersection(args);
};

/**
 * Gentler than the library default (acceleration 10, 20% edge zones): it
 * only scrolls within the outer 8% of the board horizontally, slowly enough
 * to stop on the right column, and barely scrolls the page vertically.
 */
const BOARD_AUTO_SCROLL = { acceleration: 3, threshold: { x: 0.08, y: 0.06 } };

export function PipelineBoard({
  leads: propLeads,
  stages,
  canManageStages,
  pipelines = [],
  activePipelineId,
}: {
  leads: LeadWithSla[];
  /** Retained for caller compatibility; pipeline metrics live on Dashboard -> Leads & Pipeline. */
  figuresSince?: number | null;
  stages: StageRecord[];
  canManageStages: boolean;
  /** Every board the tenant has; tabs are shown when there is more than one. */
  pipelines?: PipelineRecord[];
  /** The board on screen. Stage edits from the Manage dialog apply to it. */
  activePipelineId?: number;
}) {
  const activePipeline = pipelines.find((p) => p.id === activePipelineId) ?? null;
  const router = useRouter();
  const [leads, setLeads] = useState<LeadWithSla[]>(propLeads);
  const [view, setView] = useState<"board" | "list">("board");
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [campaignFilter, setCampaignFilter] = useState("");
  const [therapyFilter, setTherapyFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [sort, setSort] = useState<"newest" | "hottest">("newest");
  const [range, setRange] = useState<LeadRange>(ALL_TIME);
  const [now, setNow] = useState(() => Date.now());
  const [railOpen, setRailOpen] = useState<Record<string, boolean>>({});
  const [colLimits, setColLimits] = useState<Record<number, number>>({});
  const [activeId, setActiveId] = useState<number | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [callLead, setCallLead] = useState<{ id: number; name: string } | null>(null);
  const [, startTransition] = useTransition();
  const draggingRef = useRef(false);
  const lastRefreshRef = useRef<number>(Date.now());
  const leadsRef = useRef<LeadWithSla[]>(propLeads);
  const pendingIds = useRef<Set<number>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    leadsRef.current = leads;
  }, [leads]);

  // Server is the source of truth; adopt refreshed props — but never mid-drag,
  // and preserve the optimistic stage of any move still awaiting the server, so
  // a periodic/focus refresh landing in that window can't snap the card back.
  useEffect(() => {
    if (draggingRef.current) return;
    setLeads((prev) => {
      if (pendingIds.current.size === 0) return propLeads;
      const optimistic = new Map<number, LeadWithSla["stage"]>();
      for (const l of prev) {
        if (pendingIds.current.has(l.id)) optimistic.set(l.id, l.stage);
      }
      return propLeads.map((l) =>
        optimistic.has(l.id) ? { ...l, stage: optimistic.get(l.id)! } : l,
      );
    });
  }, [propLeads]);

  // Restore the saved view once on mount (avoids SSR mismatch).
  useEffect(() => {
    const saved = localStorage.getItem("leads.view");
    if (saved === "board" || saved === "list") setView(saved);
  }, []);
  useEffect(() => {
    localStorage.setItem("leads.view", view);
  }, [view]);

  // Restore saved filter selections once on mount — only applied if still valid for these leads.
  useEffect(() => {
    const savedCampaign = localStorage.getItem("leads.filter.campaign");
    const savedTherapy = localStorage.getItem("leads.filter.therapy");
    const savedSource = localStorage.getItem("leads.filter.source");
    if (localStorage.getItem("leads.sort") === "hottest") setSort("hottest");
    if (savedCampaign && leads.some((l) => l.campaign === savedCampaign)) setCampaignFilter(savedCampaign);
    if (savedTherapy && leads.some((l) => l.therapyInterest === savedTherapy)) setTherapyFilter(savedTherapy);
    if (savedSource && leads.some((l) => l.source === savedSource)) setSourceFilter(savedSource);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    localStorage.setItem("leads.filter.campaign", campaignFilter);
    localStorage.setItem("leads.filter.therapy", therapyFilter);
    localStorage.setItem("leads.filter.source", sourceFilter);
  }, [campaignFilter, therapyFilter, sourceFilter]);

  // The date range is remembered like the filters above; All time until someone picks one.
  useEffect(() => {
    try {
      setRange(parseLeadRange(localStorage.getItem("leads.filter.range")));
    } catch {
      /* storage blocked: start from All time */
    }
  }, []);
  function pickRange(next: LeadRange) {
    setRange(next);
    try {
      localStorage.setItem("leads.filter.range", serializeLeadRange(next));
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  }

  // Keep waiting badges fresh every 60s locally without forcing a full RSC round-trip,
  // and refresh server data gently every 2m (or on focus if > 60s stale).
  useEffect(() => {
    const clockIv = setInterval(() => {
      if (document.visibilityState === "visible" && !draggingRef.current) {
        setNow(Date.now());
      }
    }, 60_000);
    const maybeRefresh = () => {
      if (document.visibilityState !== "visible" || draggingRef.current) return;
      const t = Date.now();
      if (t - lastRefreshRef.current < FOCUS_REFRESH_COOLDOWN_MS) return;
      lastRefreshRef.current = t;
      setNow(t);
      router.refresh();
    };
    const refreshIv = setInterval(maybeRefresh, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", maybeRefresh);
    return () => {
      clearInterval(clockIv);
      clearInterval(refreshIv);
      window.removeEventListener("focus", maybeRefresh);
    };
  }, [router]);

  // Reset per-column progressive page limits when filters or search change
  useEffect(() => {
    setColLimits({});
  }, [q, campaignFilter, therapyFilter, sourceFilter, range, sort, activePipelineId]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  // Distinct non-null values across ALL leads (not just `filtered`), so picking
  // one filter never shrinks the options offered by the other dropdowns.
  const campaignOptions = useMemo(() => distinctValues(leads.map((l) => l.campaign)), [leads]);
  const therapyOptions = useMemo(() => distinctValues(leads.map((l) => l.therapyInterest)), [leads]);
  const sourceOptions = useMemo(() => distinctValues(leads.map((l) => l.source)), [leads]);

  const anyScored = useMemo(() => leads.some((l) => l.leadScore !== null), [leads]);

  // The Dublin days the picked range covers (null for All time); follows `now` so "Today" rolls over.
  const rangeBounds = useMemo(() => leadRangeBounds(range, now), [range, now]);
  const rangeLabel = leadRangeLabel(range, now);

  const activeFilterCount =
    Number(Boolean(campaignFilter)) +
    Number(Boolean(therapyFilter)) +
    Number(Boolean(sourceFilter)) +
    Number(range.key !== "all");

  function clearFilters() {
    setCampaignFilter("");
    setTherapyFilter("");
    setSourceFilter("");
    pickRange(ALL_TIME);
  }

  function toggleSort() {
    const next = sort === "newest" ? "hottest" : "newest";
    setSort(next);
    try {
      localStorage.setItem("leads.sort", next);
    } catch {
      /* private mode */
    }
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = leads.filter((l) => {
      if (campaignFilter && l.campaign !== campaignFilter) return false;
      if (therapyFilter && l.therapyInterest !== therapyFilter) return false;
      if (sourceFilter && l.source !== sourceFilter) return false;
      if (!inLeadRange(l.createdAt.getTime(), rangeBounds)) return false;
      if (!needle) return true;
      return [l.firstName, l.lastName, l.email, l.phone, l.therapyInterest, l.campaign, l.notes, l.source]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
    // Hottest first: highest score first, unscored at the bottom, newest breaking ties.
    return sort === "hottest" ? [...out].sort((a, b) => (b.leadScore ?? -1) - (a.leadScore ?? -1) || b.createdAt.getTime() - a.createdAt.getTime()) : out;
  }, [leads, q, campaignFilter, therapyFilter, sourceFilter, rangeBounds, sort]);

  // Funnel = ordinary stages (position order, as returned by listStages()); rails = lapsed/lost.
  const funnelStages = useMemo(
    () => stages.filter((s) => s.role !== "lapsed" && s.role !== "lost"),
    [stages],
  );
  const railStages = useMemo(
    () => stages.filter((s) => s.role === "lapsed" || s.role === "lost"),
    [stages],
  );

  // Bucket by stage id; apply the 30-day window to won/repeat stages (keep all-time totals).
  const byStage = useMemo(() => {
    const visible = new Map<number, LeadWithSla[]>();
    const totals = new Map<number, number>();
    for (const s of stages) {
      visible.set(s.id, []);
      totals.set(s.id, 0);
    }
    for (const l of filtered) {
      const sid = l.stage?.id;
      if (sid == null) continue;
      totals.set(sid, (totals.get(sid) ?? 0) + 1);
      const role = l.stage?.role ?? null;
      if (role != null && WON_ROLES.has(role) && now - l.updatedAt.getTime() > WON_WINDOW_MS) continue;
      visible.get(sid)?.push(l);
    }
    return { visible, totals };
  }, [filtered, now, stages]);

  const openLead = useCallback((id: number) => router.push(`/leads/${id}`), [router]);
  const draftLead = useCallback((id: number) => router.push(`/leads/${id}?draft=1`), [router]);
  const whatsappLead = useCallback((id: number) => router.push(`/leads/${id}?reply=whatsapp`), [router]);
  const callLeadOpen = useCallback((id: number) => {
    const l = leadsRef.current.find((x) => x.id === id);
    if (l) setCallLead({ id, name: [l.firstName, l.lastName].filter(Boolean).join(" ") || "This lead" });
  }, []);

  const move = useCallback(
    (id: number, to: StageRecord, from: StageRecord) => {
      pendingIds.current.add(id);
      setLeads((prev) =>
        prev.map((l) => (l.id === id ? { ...l, stage: to, updatedAt: new Date() } : l)),
      );
      startTransition(async () => {
        try {
          const r = await setLeadStageAction(id, to.id);
          // The lead was rescored as part of the move: show the new score on its card.
          if (r?.score) {
            const sc = r.score;
            setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, leadScore: sc.score, leadNextStep: sc.next, leadScoredAt: Date.now() } : l)));
          }
          toast.success(`Moved to ${to.name}`, {
            duration: 5000,
            action: { label: "Undo", onClick: () => move(id, from, to) },
          });
        } catch {
          // Only revert if a newer move hasn't since superseded this one.
          setLeads((prev) =>
            prev.map((l) =>
              l.id === id && l.stage?.id === to.id ? { ...l, stage: from } : l,
            ),
          );
          toast.error("Couldn't move the lead. Reverted.");
        } finally {
          pendingIds.current.delete(id);
        }
      });
    },
    [],
  );

  function onDragStart(e: DragStartEvent) {
    draggingRef.current = true;
    setActiveId(Number(e.active.id));
  }
  function onDragEnd(e: DragEndEvent) {
    draggingRef.current = false;
    setActiveId(null);
    const overId = e.over?.id as string | undefined;
    if (!overId) return;
    const target = stages.find((s) => s.id === Number(overId));
    if (!target) return;
    const id = Number(e.active.id);
    const lead = leads.find((l) => l.id === id);
    if (!lead || !lead.stage || lead.stage.id === target.id) return;
    move(id, target, lead.stage);
  }

  const activeLead = activeId != null ? leads.find((l) => l.id === activeId) ?? null : null;

  return (
    <>
      <header className="leads-topbar">
        <div className="leads-topbar-left">
          <h1 className="leads-topbar-title">Leads</h1>
        </div>

        <div className="leads-topbar-right">
          <div className="leads-icon-seg" role="tablist" aria-label="View mode">
            <button
              type="button"
              role="tab"
              aria-selected={view === "list"}
              className={view === "list" ? "is-active" : undefined}
              onClick={() => setView("list")}
              title="List view"
              aria-label="List view"
            >
              <List size={14} />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "board"}
              className={view === "board" ? "is-active" : undefined}
              onClick={() => setView("board")}
              title="Board view"
              aria-label="Board view"
            >
              <LayoutGrid size={14} />
            </button>
          </div>

          <button
            type="button"
            className={`leads-tool-icon${filtersOpen || activeFilterCount > 0 ? " is-active" : ""}${activeFilterCount > 0 ? " has-badge" : ""}`}
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            aria-label="Filter leads"
            title="Filter leads"
          >
            <Filter size={14} />
            {activeFilterCount > 0 && <span className="leads-tool-badge">{activeFilterCount}</span>}
          </button>

          {anyScored && (
            <button
              type="button"
              className={`leads-tool-icon${sort === "hottest" ? " is-active" : ""}`}
              onClick={toggleSort}
              aria-label={`Sort: ${sort === "hottest" ? "Hottest first" : "Newest first"}`}
              title={`Sort: ${sort === "hottest" ? "Hottest first" : "Newest first"} (click to switch)`}
            >
              <ArrowUpDown size={14} />
            </button>
          )}

          {canManageStages && (
            <button
              type="button"
              className="leads-tool-icon"
              onClick={() => setManageOpen(true)}
              aria-label="Manage stages"
              title="Manage stages and pipeline"
            >
              <SlidersHorizontal size={14} />
            </button>
          )}

          {canManageStages && (
            <Link
              href="/leads/import"
              className="leads-tool-icon"
              aria-label="Import leads"
              title="Import leads"
            >
              <Upload size={14} />
            </Link>
          )}

          <Link href="/leads/new" className="inbox-top-new">
            <Plus size={14} strokeWidth={2} />
            <span>Add lead</span>
          </Link>

          {searchOpen || q ? (
            <div className="leads-search-box">
              <Search size={13.5} className="leads-search-ic" />
              <input
                ref={searchInputRef}
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQ("");
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search leads..."
                aria-label="Search leads"
              />
              <button
                type="button"
                className="leads-search-clear"
                onClick={() => {
                  setQ("");
                  setSearchOpen(false);
                }}
                aria-label="Close search"
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="leads-tool-icon"
              onClick={() => setSearchOpen(true)}
              aria-label="Search leads"
              title="Search leads"
            >
              <Search size={14.5} />
            </button>
          )}
        </div>
      </header>

      {pipelines.length > 0 && (
        <nav className="leads-pipelines" aria-label="Pipelines">
          {pipelines.map((p) => {
            const active = p.id === activePipelineId;
            return (
              <Link
                key={p.id}
                href={p.isDefault ? "/leads" : `/leads?pipeline=${p.id}`}
                aria-current={active ? "page" : undefined}
                className={`leads-pipe-tab${active ? " is-active" : ""}`}
              >
                {p.name}
              </Link>
            );
          })}
          <NewPipelineButton />
        </nav>
      )}

      {filtersOpen && (
        <div className="leads-filter-bar">
          <select
            aria-label="Filter by campaign"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
            className="leads-filter-select"
          >
            <option value="">All campaigns</option>
            {campaignOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            aria-label="Filter by therapy interest"
            value={therapyFilter}
            onChange={(e) => setTherapyFilter(e.target.value)}
            className="leads-filter-select"
          >
            <option value="">All therapies</option>
            {therapyOptions.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="leads-filter-select"
          >
            <option value="">All sources</option>
            {sourceOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <DateRangePicker
            key={serializeLeadRange(range)}
            presets={LEAD_RANGE_PRESETS.map((k) => ({ key: k, label: LEAD_RANGE_LABELS[k] }))}
            activeKey={range.key}
            label={rangeLabel}
            custom={range.key === "custom" ? { from: range.from, to: range.to } : undefined}
            onPreset={(k) => pickRange(parseLeadRange(k))}
            onCustom={(from, to) => pickRange({ key: "custom", from, to })}
          />
          {activeFilterCount > 0 && (
            <button type="button" className="leads-filter-clear" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {view === "list" ? (
        <div className="leads-list-wrap">
          <LeadList leads={filtered} stages={stages} />
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          collisionDetection={dropUnderPointer}
          autoScroll={BOARD_AUTO_SCROLL}
        >
          <div className="leads-board">
            {funnelStages.map((stage) => {
              const cards = byStage.visible.get(stage.id) ?? [];
              const limit = colLimits[stage.id] ?? INITIAL_COL_LIMIT;
              const shown = cards.length > limit ? cards.slice(0, limit) : cards;
              const remaining = cards.length - shown.length;
              return (
                <StageColumn
                  key={stage.id}
                  stageId={stage.id}
                  stage={stage}
                  count={cards.length}
                  total={byStage.totals.get(stage.id)}
                  addHref="/leads/new"
                >
                  {shown.map((lead) => (
                    <DraggableCard
                      key={lead.id}
                      lead={lead}
                      now={now}
                      onOpen={openLead}
                      onDraft={draftLead}
                      onWhatsApp={whatsappLead}
                      onCall={callLeadOpen}
                    />
                  ))}
                  {remaining > 0 && (
                    <button
                      type="button"
                      className="leads-col-more"
                      onClick={() =>
                        setColLimits((cur) => ({
                          ...cur,
                          [stage.id]: (cur[stage.id] ?? INITIAL_COL_LIMIT) + COL_LOAD_STEP,
                        }))
                      }
                    >
                      Show {Math.min(COL_LOAD_STEP, remaining)} more ({remaining.toLocaleString()} left)
                    </button>
                  )}
                </StageColumn>
              );
            })}
            {railStages.map((stage) => {
              const cards = byStage.visible.get(stage.id) ?? [];
              const isExpanded = !!railOpen[stage.id];
              const limit = colLimits[stage.id] ?? INITIAL_COL_LIMIT;
              const shown = isExpanded
                ? cards.length > limit
                  ? cards.slice(0, limit)
                  : cards
                : [];
              const remaining = isExpanded ? cards.length - shown.length : 0;
              return (
                <StageColumn
                  key={stage.id}
                  stageId={stage.id}
                  stage={stage}
                  count={cards.length}
                  total={byStage.totals.get(stage.id)}
                  rail
                  expanded={isExpanded}
                  onToggle={() => setRailOpen((r) => ({ ...r, [stage.id]: !r[stage.id] }))}
                >
                  {shown.map((lead) => (
                    <DraggableCard
                      key={lead.id}
                      lead={lead}
                      now={now}
                      onOpen={openLead}
                      onDraft={draftLead}
                      onWhatsApp={whatsappLead}
                      onCall={callLeadOpen}
                    />
                  ))}
                  {remaining > 0 && (
                    <button
                      type="button"
                      className="leads-col-more"
                      onClick={() =>
                        setColLimits((cur) => ({
                          ...cur,
                          [stage.id]: (cur[stage.id] ?? INITIAL_COL_LIMIT) + COL_LOAD_STEP,
                        }))
                      }
                    >
                      Show {Math.min(COL_LOAD_STEP, remaining)} more ({remaining.toLocaleString()} left)
                    </button>
                  )}
                </StageColumn>
              );
            })}
          </div>
          <DragOverlay>
            {activeLead ? (
              <div style={{ width: 272 }}>
                <LeadCard lead={activeLead} now={now} onDraft={() => {}} onWhatsApp={() => {}} />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {canManageStages && (
        <Dialog open={manageOpen} onOpenChange={setManageOpen}>
          <DialogContent title={activePipeline ? `Manage ${activePipeline.name}` : "Pipeline stages"} description="Rename or delete this pipeline, and add, rename, reorder or recolour its columns. Changes apply to the board straight away." width={720}>
            {activePipeline && <PipelineSettings key={activePipeline.id} pipeline={activePipeline} onDeleted={() => setManageOpen(false)} />}
            <PipelineStagesManager stages={stages} pipelineId={activePipelineId} />
          </DialogContent>
        </Dialog>
      )}
      <CallDialog
        leadId={callLead?.id ?? 0}
        leadName={callLead?.name ?? ""}
        open={callLead !== null}
        mode="log"
        onOpenChange={(o) => !o && setCallLead(null)}
      />
    </>
  );
}

/** Memoized draggable card wrapper (no Framer Motion layout projection overhead). */
const DraggableCard = memo(function DraggableCard({
  lead,
  now,
  onOpen,
  onDraft,
  onWhatsApp,
  onCall,
}: {
  lead: LeadWithSla;
  now: number;
  onOpen: (id: number) => void;
  onDraft: (id: number) => void;
  onWhatsApp: (id: number) => void;
  onCall: (id: number) => void;
}) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: lead.id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => onOpen(lead.id)}
      style={{
        cursor: "grab",
        opacity: isDragging ? 0.35 : 1,
      }}
    >
      <LeadCard lead={lead} now={now} onDraft={onDraft} onWhatsApp={onWhatsApp} onCall={onCall} />
    </div>
  );
});

"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { LayoutGroup, motion } from "motion/react";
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
import { Search, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";

import type { LeadWithSla } from "@/lib/leads";
import { setLeadStageAction } from "@/app/leads/actions";
import { WON_ROLES, type StageRecord } from "@/lib/pipeline/roles";
import type { PipelineRecord } from "@/lib/pipeline/pipelineRepo";
import { computeBoardMetrics, type LeadMetricInput } from "@/lib/pipeline/boardMetrics";
import { importedNotChased } from "@/lib/pipeline/waitingModel";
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
import { Input } from "@/components/ui/Input";
import { CallDialog } from "@/components/leads/CallDialog";
import { LeadList } from "@/components/leads/LeadList";
import { LeadCard } from "./LeadCard";
import { PipelineMetrics } from "./PipelineMetrics";
import { StageColumn } from "./StageColumn";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { PipelineStagesManager } from "@/components/settings/PipelineStagesManager";
import { NewPipelineButton, PipelineSettings } from "./PipelineControls";

const WON_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Distinct, non-null, sorted values — for populating a filter dropdown's options. */
function distinctValues(values: (string | null)[]): string[] {
  return [...new Set(values)].filter((v): v is string => Boolean(v)).sort();
}

const selectStyle: CSSProperties = {
  height: 38,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "inherit",
  cursor: "pointer",
  minWidth: 140,
};

/**
 * The column under the pointer wins, falling back to overlap when the pointer
 * is between columns. Overlap alone picked the neighbouring column whenever
 * most of the 280px card hung over it.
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
  figuresSince = null,
}: {
  leads: LeadWithSla[];
  /** Epoch ms the figures start from (the business's rollout day), or null for all time. */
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
  const [campaignFilter, setCampaignFilter] = useState("");
  const [therapyFilter, setTherapyFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [sort, setSort] = useState<"newest" | "hottest">("newest");
  const [range, setRange] = useState<LeadRange>(ALL_TIME);
  const [now, setNow] = useState(() => Date.now());
  const [railOpen, setRailOpen] = useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = useState<number | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [callLead, setCallLead] = useState<{ id: number; name: string } | null>(null);
  const [, startTransition] = useTransition();
  const draggingRef = useRef(false);
  const pendingIds = useRef<Set<number>>(new Set());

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

  // Restore saved filter selections once on mount — same pattern as the view
  // toggle above, but only applied if still valid for these leads (a stale
  // campaign/therapy/source no longer present would otherwise empty the board).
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

  // Live-ish clock + auto-move visibility: re-tick `now` and pull fresh server
  // data every 30s and whenever the tab regains focus.
  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      router.refresh();
    };
    const iv = setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", tick);
    };
  }, [router]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  // Distinct non-null values across ALL leads (not just `filtered`), so picking
  // one filter never shrinks the options offered by the other two dropdowns.
  const campaignOptions = useMemo(() => distinctValues(leads.map((l) => l.campaign)), [leads]);
  const therapyOptions = useMemo(() => distinctValues(leads.map((l) => l.therapyInterest)), [leads]);
  const sourceOptions = useMemo(() => distinctValues(leads.map((l) => l.source)), [leads]);

  const anyScored = useMemo(() => leads.some((l) => l.leadScore !== null), [leads]);

  // The Dublin days the picked range covers (null for All time); follows `now` so "Today" rolls over.
  const rangeBounds = useMemo(() => leadRangeBounds(range, now), [range, now]);
  const rangeLabel = leadRangeLabel(range, now);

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

  // Segment-scoped metrics: recomputes from `filtered`, so the 4 tiles above
  // the board always describe the currently-visible segment (search + filters).
  const metrics = useMemo(() => {
    const input: LeadMetricInput[] = filtered.map((l) => ({
      createdAt: l.createdAt.getTime(),
      updatedAt: l.updatedAt.getTime(),
      role: l.stage?.role ?? null,
      firstOutboundAt: l.firstOutboundAt,
      imported: importedNotChased(l),
    }));
    return computeBoardMetrics(input, now, figuresSince, { inRange: rangeBounds != null });
  }, [filtered, now, figuresSince, rangeBounds]);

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
  const callLeadOpen = useCallback(
    (id: number) => {
      const l = leads.find((x) => x.id === id);
      if (l) setCallLead({ id, name: [l.firstName, l.lastName].filter(Boolean).join(" ") || "This lead" });
    },
    [leads],
  );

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
      {pipelines.length > 0 && (
        <nav aria-label="Pipelines" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
          {pipelines.map((p) => {
            const active = p.id === activePipelineId;
            return (
              <Link
                key={p.id}
                href={p.isDefault ? "/leads" : `/leads?pipeline=${p.id}`}
                aria-current={active ? "page" : undefined}
                style={{
                  padding: "7px 14px",
                  borderRadius: 999,
                  border: `1px solid ${active ? "var(--accent)" : "var(--hairline)"}`,
                  background: active ? "var(--accent)" : "var(--surface-1)",
                  color: active ? "var(--accent-contrast)" : "var(--text-secondary)",
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  textDecoration: "none",
                }}
              >
                {p.name}
              </Link>
            );
          })}
          <NewPipelineButton />
        </nav>
      )}

      <PipelineMetrics
        metrics={metrics}
        since={figuresSince}
        now={now}
        range={rangeBounds ? { label: range.key === "custom" ? rangeLabel : rangeLabel.toLowerCase(), from: rangeBounds.from } : null}
      />

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 360 }}>
          <Search size={15} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)", pointerEvents: "none" }} />
          <Input placeholder="Search leads…" value={q} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 34 }} />
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            aria-label="Filter by campaign"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
            style={selectStyle}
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
            style={selectStyle}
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
            style={selectStyle}
          >
            <option value="">All sources</option>
            {sourceOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          {anyScored && (
            <select
              aria-label="Sort leads"
              value={sort}
              onChange={(e) => {
                const v = e.target.value === "hottest" ? "hottest" : "newest";
                setSort(v);
                try {
                  localStorage.setItem("leads.sort", v);
                } catch {
                  /* private mode: the choice just isn't remembered */
                }
              }}
              style={selectStyle}
            >
              <option value="newest">Newest first</option>
              <option value="hottest">Hottest first</option>
            </select>
          )}
          <DateRangePicker
            // Remount on a new range so the calendar opens on the saved custom days.
            key={serializeLeadRange(range)}
            presets={LEAD_RANGE_PRESETS.map((k) => ({ key: k, label: LEAD_RANGE_LABELS[k] }))}
            activeKey={range.key}
            label={rangeLabel}
            custom={range.key === "custom" ? { from: range.from, to: range.to } : undefined}
            onPreset={(k) => pickRange(parseLeadRange(k))}
            onCustom={(from, to) => pickRange({ key: "custom", from, to })}
          />
        </div>

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          {canManageStages && (
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 38, padding: "0 12px", borderRadius: "var(--radius)", border: "1px solid var(--hairline)", background: "var(--surface-1)", color: "var(--text-primary)", fontSize: 13, fontFamily: "inherit", cursor: "pointer" }}
            >
              <SlidersHorizontal size={14} /> Manage stages
            </button>
          )}
          <div role="tablist" style={{ display: "inline-flex", background: "var(--surface-1)", border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 3, gap: 2 }}>
          {(["board", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              style={{
                padding: "6px 14px",
                borderRadius: "var(--radius)",
                fontSize: 13,
                fontWeight: 500,
                textTransform: "capitalize",
                border: "none",
                cursor: "pointer",
                fontFamily: "inherit",
                color: view === v ? "var(--text-primary)" : "var(--text-secondary)",
                background: view === v ? "var(--bg)" : "transparent",
                boxShadow: view === v ? "0 1px 3px -1px rgba(0,0,0,0.1)" : "none",
              }}
            >
              {v}
            </button>
          ))}
          </div>
        </div>
      </div>

      {view === "list" ? (
        <LeadList leads={filtered} stages={stages} />
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          collisionDetection={dropUnderPointer}
          autoScroll={BOARD_AUTO_SCROLL}
        >
          <LayoutGroup>
            <div
              style={{
                display: "flex",
                gap: 12,
                overflowX: "auto",
                // Snapping fights the auto-scroll mid-drag and makes the board jump.
                scrollSnapType: activeLead ? "none" : "x proximity",
                paddingBottom: 12,
                alignItems: "stretch",
              }}
            >
              {funnelStages.map((stage) => {
                const cards = byStage.visible.get(stage.id) ?? [];
                return (
                  <StageColumn key={stage.id} stageId={stage.id} stage={stage} count={cards.length} total={byStage.totals.get(stage.id)}>
                    {cards.map((lead) => (
                      <DraggableCard key={lead.id} lead={lead} now={now} onOpen={openLead} onDraft={draftLead} onWhatsApp={whatsappLead} onCall={callLeadOpen} />
                    ))}
                  </StageColumn>
                );
              })}
              {railStages.map((stage) => {
                const cards = byStage.visible.get(stage.id) ?? [];
                return (
                  <StageColumn
                    key={stage.id}
                    stageId={stage.id}
                    stage={stage}
                    count={cards.length}
                    total={byStage.totals.get(stage.id)}
                    rail
                    expanded={!!railOpen[stage.id]}
                    onToggle={() => setRailOpen((r) => ({ ...r, [stage.id]: !r[stage.id] }))}
                  >
                    {cards.map((lead) => (
                      <DraggableCard key={lead.id} lead={lead} now={now} onOpen={openLead} onDraft={draftLead} onWhatsApp={whatsappLead} onCall={callLeadOpen} />
                    ))}
                  </StageColumn>
                );
              })}
            </div>
          </LayoutGroup>
          <DragOverlay>
            {activeLead ? (
              <div style={{ width: 280 }}>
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

/** Wraps a LeadCard: outer motion.div owns the auto-move glide; inner node owns the drag transform. */
function DraggableCard({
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
  // The DragOverlay is what follows the pointer. The card itself stays put:
  // moving it too stretched the board's scroll width as it went, so the
  // board kept scrolling away from the column being aimed at.
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: lead.id });
  return (
    <motion.div layout layoutId={String(lead.id)} transition={{ duration: 0.25 }} style={{ opacity: isDragging ? 0.35 : 1 }}>
      <div
        ref={setNodeRef}
        {...listeners}
        {...attributes}
        onClick={() => onOpen(lead.id)}
        style={{
          cursor: "grab",
          touchAction: "none",
        }}
      >
        <LeadCard lead={lead} now={now} onDraft={onDraft} onWhatsApp={onWhatsApp} onCall={onCall} />
      </div>
    </motion.div>
  );
}

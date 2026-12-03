"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  buildStudioMemoryStarter,
  STUDIO_MEMORY_MAX_CHARS,
  type StudioMemoryRecord,
} from "@/lib/adonis/studioMemoryModel";
import {
  CHANNEL_DISPLAY,
  EMPTY_EDIT_LEARNING_STORE,
  type EditLearningStore,
  type LearnedRule,
} from "@/lib/adonis/editLearningModel";
import {
  EMPTY_OUTCOME_MEMORY,
  type OutcomeMemorySummary,
} from "@/lib/adonis/outcomeMemoryModel";

interface MemoryPayload {
  ok: boolean;
  memory: StudioMemoryRecord;
  canEdit: boolean;
  maxChars: number;
  error?: string;
}

interface LearningPayload {
  ok: boolean;
  learning: EditLearningStore;
  outcomeMemory?: OutcomeMemorySummary;
  canEdit: boolean;
  error?: string;
}

function formatEurWhole(cents: number): string {
  return `€${Math.round(cents / 100).toLocaleString("en-IE")}`;
}

/** Minimal safe Markdown renderer for Studio Memory preview (headings, bullets, paragraphs). */
function renderPlainMarkdown(md: string) {
  const lines = md.split("\n");
  const blocks: Array<{ kind: "h1" | "h2" | "h3" | "ul" | "p"; lines: string[] }> = [];
  let listBuf: string[] = [];

  const flushList = () => {
    if (listBuf.length) {
      blocks.push({ kind: "ul", lines: listBuf });
      listBuf = [];
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flushList();
      continue;
    }
    if (/^[-*]\s+/.test(line.trim())) {
      listBuf.push(line.trim().replace(/^[-*]\s+/, ""));
      continue;
    }
    flushList();
    if (line.startsWith("### ")) blocks.push({ kind: "h3", lines: [line.slice(4)] });
    else if (line.startsWith("## ")) blocks.push({ kind: "h2", lines: [line.slice(3)] });
    else if (line.startsWith("# ")) blocks.push({ kind: "h1", lines: [line.slice(2)] });
    else blocks.push({ kind: "p", lines: [line] });
  }
  flushList();

  return blocks.map((b, i) => {
    if (b.kind === "h1") return <h1 key={i}>{b.lines[0]}</h1>;
    if (b.kind === "h2") return <h2 key={i}>{b.lines[0]}</h2>;
    if (b.kind === "h3") return <h3 key={i}>{b.lines[0]}</h3>;
    if (b.kind === "ul") {
      return (
        <ul key={i}>
          {b.lines.map((item, j) => (
            <li key={j}>{item}</li>
          ))}
        </ul>
      );
    }
    return <p key={i}>{b.lines[0]}</p>;
  });
}

export function StudioMemoryPanel({
  isAdmin,
  businessName,
}: {
  isAdmin: boolean;
  businessName: string;
}) {
  const [saved, setSaved] = useState<StudioMemoryRecord>({
    content: "",
    updatedAt: null,
    updatedBy: null,
  });
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [canEdit, setCanEdit] = useState(isAdmin);
  const [maxChars, setMaxChars] = useState(STUDIO_MEMORY_MAX_CHARS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [learning, setLearning] = useState<EditLearningStore>(EMPTY_EDIT_LEARNING_STORE);
  const [outcomeMemory, setOutcomeMemory] = useState<OutcomeMemorySummary>(EMPTY_OUTCOME_MEMORY);
  const [learningBusy, setLearningBusy] = useState(false);
  const [showExamples, setShowExamples] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [memRes, learnRes] = await Promise.all([
          fetch("/api/adonis/memory", { cache: "no-store" }),
          fetch("/api/adonis/learning", { cache: "no-store" }),
        ]);
        const memData = (await memRes.json()) as MemoryPayload;
        const learnData = (await learnRes.json()) as LearningPayload;
        if (!active) return;
        if (memRes.ok && memData.ok) {
          setSaved(memData.memory);
          setDraft(memData.memory.content);
          setCanEdit(memData.canEdit);
          setMaxChars(memData.maxChars || STUDIO_MEMORY_MAX_CHARS);
          if (!memData.canEdit) setMode("preview");
        } else {
          toast.error(memData.error || "Could not load Studio Memory.");
        }
        if (learnRes.ok && learnData.ok) {
          setLearning(learnData.learning);
          if (learnData.outcomeMemory) setOutcomeMemory(learnData.outcomeMemory);
        }
      } catch {
        if (active) toast.error("Could not load Studio Memory.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const dirty = draft !== saved.content;

  const saveMemory = useCallback(async () => {
    if (!canEdit || saving || !dirty) return;
    setSaving(true);
    try {
      const res = await fetch("/api/adonis/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: draft }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        memory?: StudioMemoryRecord;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.memory) {
        toast.error(data.error || "Could not save Studio Memory.");
        return;
      }
      setSaved(data.memory);
      setDraft(data.memory.content);
      toast.success("Studio Memory saved");
    } catch {
      toast.error("Could not save Studio Memory.");
    } finally {
      setSaving(false);
    }
  }, [canEdit, saving, dirty, draft]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (canEdit && dirty) {
          e.preventDefault();
          void saveMemory();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canEdit, dirty, saveMemory]);

  async function toggleMasterLearning() {
    if (!canEdit || learningBusy) return;
    setLearningBusy(true);
    try {
      const nextEnabled = !learning.enabled;
      const res = await fetch("/api/adonis/learning", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = (await res.json()) as LearningPayload;
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not update learning setting.");
        return;
      }
      setLearning(data.learning);
      toast.success(nextEnabled ? "Learning from edits turned on" : "Learning from edits paused");
    } catch {
      toast.error("Could not update learning setting.");
    } finally {
      setLearningBusy(false);
    }
  }

  async function toggleRule(rule: LearnedRule) {
    if (!canEdit || learningBusy) return;
    setLearningBusy(true);
    try {
      const res = await fetch("/api/adonis/learning", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ruleId: rule.id, ruleEnabled: !rule.enabled }),
      });
      const data = (await res.json()) as LearningPayload;
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not update rule.");
        return;
      }
      setLearning(data.learning);
    } catch {
      toast.error("Could not update rule.");
    } finally {
      setLearningBusy(false);
    }
  }

  async function deleteRule(ruleId: string) {
    if (!canEdit || learningBusy) return;
    setLearningBusy(true);
    try {
      const res = await fetch(`/api/adonis/learning?ruleId=${encodeURIComponent(ruleId)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as LearningPayload;
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not remove rule.");
        return;
      }
      setLearning(data.learning);
      toast.success("Rule removed");
    } catch {
      toast.error("Could not remove rule.");
    } finally {
      setLearningBusy(false);
    }
  }

  async function deleteExample(exampleId: string) {
    if (!canEdit || learningBusy) return;
    setLearningBusy(true);
    try {
      const res = await fetch(`/api/adonis/learning?exampleId=${encodeURIComponent(exampleId)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as LearningPayload;
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not remove example.");
        return;
      }
      setLearning(data.learning);
    } catch {
      toast.error("Could not remove example.");
    } finally {
      setLearningBusy(false);
    }
  }

  function promoteRuleToMemory(rule: LearnedRule) {
    if (!canEdit) return;
    const prefix = rule.scope === "all" ? "" : `[${CHANNEL_DISPLAY[rule.scope]}] `;
    const bullet = `- ${prefix}${rule.rule}`;
    const trimmed = draft.trimEnd();
    const next = trimmed
      ? `${trimmed}\n${trimmed.includes("## Learned rules") ? "" : "\n## Learned rules\n"}${bullet}`
      : `## Standing rules\n${bullet}`;
    setDraft(next);
    setMode("edit");
    toast.success("Added to Studio Memory — click Save memory to lock it in");
  }

  const updatedLabel = saved.updatedAt
    ? new Date(saved.updatedAt).toLocaleString("en-IE", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="adonis-panel-scroll">
      <div className="adonis-panel-inner">
        <header className="adonis-panel-head">
          <div>
            <h1 className="adonis-panel-title">Studio Memory</h1>
            <p className="adonis-panel-sub">
              One plain note that Adonis reads before every reply, brief, and campaign draft.
              Nothing hidden — inspect, edit, or delete any standing rule here.
            </p>
          </div>
          {canEdit && (
            <div className="adonis-panel-actions">
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraft(saved.content)}
                  disabled={saving}
                >
                  <RotateCcw size={13} aria-hidden />
                  Discard
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={saving}
                disabled={!dirty || loading}
                onClick={() => void saveMemory()}
              >
                <Check size={14} aria-hidden />
                Save memory
              </Button>
            </div>
          )}
        </header>

        <div className="adonis-mem-bar">
          <div className="adonis-tier-seg" role="tablist" aria-label="Memory view mode">
            {canEdit && (
              <button
                type="button"
                role="tab"
                aria-selected={mode === "edit"}
                className="adonis-tier-btn"
                data-active={mode === "edit" ? "true" : "false"}
                onClick={() => setMode("edit")}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Pencil size={12} aria-hidden />
                  Write
                </span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={mode === "preview"}
              className="adonis-tier-btn"
              data-active={mode === "preview" ? "true" : "false"}
              onClick={() => setMode("preview")}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Eye size={12} aria-hidden />
                Preview
              </span>
            </button>
          </div>

          <div className="adonis-mem-meta">
            <span>
              {draft.length.toLocaleString()} / {maxChars.toLocaleString()} chars
            </span>
            {updatedLabel && (
              <span>
                Saved {updatedLabel}
                {saved.updatedBy ? ` by ${saved.updatedBy}` : ""}
              </span>
            )}
            {canEdit && !draft.trim() && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDraft(buildStudioMemoryStarter(businessName));
                  setMode("edit");
                }}
              >
                <FileText size={13} aria-hidden />
                Load starter template
              </Button>
            )}
          </div>
        </div>

        <div className="adonis-mem-editor-wrap">
          {loading ? (
            <div className="adonis-mem-empty">Loading Studio Memory...</div>
          ) : mode === "edit" && canEdit ? (
            <textarea
              className="adonis-mem-textarea"
              value={draft}
              maxLength={maxChars}
              aria-label="Studio Memory rules"
              placeholder={
                "Write standing rules for your business...\n\n## Voice & tone\n- Direct, warm, and never pushy.\n\n## Booking rules\n- Offer two open slots when a lead asks about availability."
              }
              onChange={(e) => setDraft(e.target.value)}
            />
          ) : draft.trim() ? (
            <div className="adonis-mem-preview">{renderPlainMarkdown(draft)}</div>
          ) : (
            <div className="adonis-mem-empty">
              <p style={{ margin: 0 }}>
                No Studio Memory saved yet. Adonis is currently using your business profile and live
                service catalog only.
              </p>
              {canEdit && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDraft(buildStudioMemoryStarter(businessName));
                    setMode("edit");
                  }}
                >
                  <FileText size={13} aria-hidden />
                  Load starter template
                </Button>
              )}
            </div>
          )}
        </div>

        {/* ── LEARNED FROM YOUR EDITS (AUTOMATIC FEEDBACK LOOP) ── */}
        <section className="adonis-learn-section" aria-label="Learned from your edits">
          <div className="adonis-learn-head">
            <div>
              <h2 className="adonis-learn-title">Learned from your edits</h2>
              <p className="adonis-panel-sub">
                Every time someone on your team edits an Adonis draft in Inbox, Leads, or Chat,
                Adonis notes what you changed and adapts future replies automatically.
              </p>
            </div>
            <div className="adonis-learn-controls">
              <span className="adonis-mem-meta">
                {learning.totalEditsLearned}{" "}
                {learning.totalEditsLearned === 1 ? "edit learned" : "edits learned"}
              </span>
              <button
                type="button"
                className="adonis-learn-toggle"
                data-on={learning.enabled ? "true" : "false"}
                aria-pressed={learning.enabled}
                disabled={!canEdit || learningBusy}
                onClick={() => void toggleMasterLearning()}
              >
                <span className="adonis-learn-dot" aria-hidden />
                {learning.enabled ? "Learning on" : "Learning paused"}
              </button>
            </div>
          </div>

          {learning.rules.length === 0 ? (
            <div className="adonis-mem-empty" style={{ padding: "22px 0" }}>
              No edit patterns learned yet. Edit any AI-drafted reply in Inbox, Leads, or Chat and
              Adonis will start picking up your studio&apos;s voice and preferences here automatically.
            </div>
          ) : (
            <div className="adonis-learn-list" role="list">
              {learning.rules.map((rule) => (
                <div
                  key={rule.id}
                  className="adonis-learn-row"
                  data-paused={rule.enabled ? "false" : "true"}
                  role="listitem"
                >
                  <div>
                    <p className="adonis-learn-rule">{rule.rule}</p>
                    <div className="adonis-learn-tags">
                      <span className="adonis-learn-pill">{CHANNEL_DISPLAY[rule.scope]}</span>
                      {rule.hits > 1 && <span>Confirmed {rule.hits}x</span>}
                      {!rule.enabled && <span>Paused</span>}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="adonis-learn-acts">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title="Copy into permanent Studio Memory above"
                        onClick={() => promoteRuleToMemory(rule)}
                      >
                        <ArrowUpRight size={13} aria-hidden />
                        Promote
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={rule.enabled ? "Pause rule" : "Resume rule"}
                        loading={learningBusy}
                        onClick={() => void toggleRule(rule)}
                      >
                        {rule.enabled ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
                        {rule.enabled ? "Pause" : "Resume"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Delete learned rule"
                        loading={learningBusy}
                        onClick={() => void deleteRule(rule.id)}
                      >
                        <Trash2 size={14} aria-hidden />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {learning.examples.length > 0 && (
            <div className="adonis-learn-examples">
              <button
                type="button"
                className="adonis-learn-ex-toggle"
                aria-expanded={showExamples}
                onClick={() => setShowExamples((v) => !v)}
              >
                {showExamples ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
                Recent edits Adonis learned from ({learning.examples.length})
              </button>

              {showExamples && (
                <div>
                  {learning.examples.map((ex) => (
                    <div key={ex.id} className="adonis-ex-card">
                      <div className="adonis-ex-head">
                        <span>
                          {CHANNEL_DISPLAY[ex.channel]}
                          {ex.editedBy ? ` · ${ex.editedBy}` : ""}
                        </span>
                        {canEdit && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            loading={learningBusy}
                            onClick={() => void deleteExample(ex.id)}
                          >
                            <Trash2 size={12} aria-hidden />
                            Remove
                          </Button>
                        )}
                      </div>
                      {ex.note && !ex.humanFinal ? (
                        <div className="adonis-ex-col">
                          <span className="adonis-ex-col-k">Revision instruction</span>
                          {ex.note}
                        </div>
                      ) : (
                        <div className="adonis-ex-diff">
                          <div className="adonis-ex-col">
                            <span className="adonis-ex-col-k">AI draft</span>
                            {ex.aiDraft}
                          </div>
                          <div className="adonis-ex-col">
                            <span className="adonis-ex-col-k">What your team sent</span>
                            {ex.humanFinal}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── CLOSED-LOOP OUTCOME MEMORY (WHAT ACTUALLY CONVERTS) ── */}
        <section className="adonis-learn-section" aria-label="What converts at your studio">
          <div className="adonis-learn-head">
            <div>
              <h2 className="adonis-learn-title">What converts at your studio</h2>
              <p className="adonis-panel-sub">
                Tracked automatically over the last {outcomeMemory.windowDays} days from Action Queue
                messages that led to verified bookings or payments. Adonis uses these wins to sharpen
                future drafts.
              </p>
            </div>
            <div className="adonis-learn-controls">
              <span className="adonis-mem-meta">
                {outcomeMemory.totalVerifiedCount}{" "}
                {outcomeMemory.totalVerifiedCount === 1 ? "verified booking" : "verified bookings"}
                {outcomeMemory.totalVerifiedValueCents > 0
                  ? ` · ${formatEurWhole(outcomeMemory.totalVerifiedValueCents)} verified`
                  : ""}
              </span>
            </div>
          </div>

          {outcomeMemory.routineStats.length === 0 ? (
            <div className="adonis-mem-empty" style={{ padding: "22px 0" }}>
              No verified outcome history yet. As approved Action Queue messages turn into real
              bookings or payments over the next 7 days, Adonis will highlight what converts best and
              which proposals your team dismisses.
            </div>
          ) : (
            <div className="adonis-outcome-grid">
              <div className="adonis-learn-list" role="list">
                {outcomeMemory.routineStats.map((stat) => {
                  const convPct = Math.round(stat.conversionRate * 100);
                  const dismPct = Math.round(stat.dismissRate * 100);
                  return (
                    <div key={stat.domain} className="adonis-outcome-row" role="listitem">
                      <div>
                        <p className="adonis-learn-rule">{stat.label}</p>
                        <div className="adonis-learn-tags">
                          <span>{stat.executed} sent</span>
                          {stat.verifiedCount > 0 && (
                            <span className="adonis-learn-pill">
                              {stat.verifiedCount} verified ({convPct}%)
                            </span>
                          )}
                          {stat.dismissedCount > 0 && (
                            <span>
                              {stat.dismissedCount} dismissed ({dismPct}%)
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="adonis-outcome-val">
                        {stat.verifiedValueCents > 0 ? formatEurWhole(stat.verifiedValueCents) : "—"}
                      </div>
                    </div>
                  );
                })}
              </div>

              {outcomeMemory.winningExamples.length > 0 && (
                <div className="adonis-outcome-sub">
                  <h3 className="adonis-limits-heading">Winning messages Adonis learns from</h3>
                  <div className="adonis-outcome-cards">
                    {outcomeMemory.winningExamples.map((ex) => (
                      <div key={ex.id} className="adonis-outcome-card">
                        <div className="adonis-ex-head">
                          <span>
                            {ex.label} · {ex.verifiedReason}
                          </span>
                          <span className="adonis-outcome-amt">
                            {formatEurWhole(ex.verifiedValueCents)}
                          </span>
                        </div>
                        <p className="adonis-outcome-quote">&ldquo;{ex.messageSnippet}&rdquo;</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {outcomeMemory.avoidPatterns.length > 0 && (
                <div className="adonis-outcome-sub">
                  <h3 className="adonis-limits-heading">Being tightened automatically</h3>
                  <div className="adonis-outcome-cards">
                    {outcomeMemory.avoidPatterns.map((item) => (
                      <div key={item.domain} className="adonis-outcome-card">
                        <div className="adonis-ex-head">
                          <span>{item.label}</span>
                          <span>{Math.round(item.dismissRate * 100)}% dismissed</span>
                        </div>
                        <p className="adonis-outcome-note">{item.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

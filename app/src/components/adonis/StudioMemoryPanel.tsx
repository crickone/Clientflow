"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  appendRuleToMemorySections,
  buildStudioMemoryStarterSections,
  parseStudioMemorySections,
  serializeStudioMemorySections,
  STUDIO_MEMORY_MAX_CHARS,
  type StudioMemoryRecord,
  type StudioMemorySection,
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

type PendingFocus =
  | { sectionId: string; kind: "title" }
  | { sectionId: string; kind: "rule"; ruleIndex: number };

function formatEurWhole(cents: number): string {
  return `€${Math.round(cents / 100).toLocaleString("en-IE")}`;
}

/** Auto-growing single-rule textarea so long rules wrap cleanly without scrollbars. */
function RuleLineInput({
  value,
  placeholder,
  ariaLabel,
  inputRef,
  onChange,
  onInsertBelow,
  onDeleteEmpty,
  onPasteLines,
}: {
  value: string;
  placeholder: string;
  ariaLabel: string;
  inputRef: (el: HTMLTextAreaElement | null) => void;
  onChange: (next: string) => void;
  onInsertBelow: () => void;
  onDeleteEmpty: () => void;
  onPasteLines: (lines: string[]) => void;
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  useEffect(() => {
    window.addEventListener("resize", syncHeight);
    return () => window.removeEventListener("resize", syncHeight);
  }, [syncHeight]);

  return (
    <textarea
      ref={(el) => {
        localRef.current = el;
        inputRef(el);
      }}
      rows={1}
      className="adonis-mem-rule-input"
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onInsertBelow();
        } else if (e.key === "Backspace" && value === "") {
          e.preventDefault();
          onDeleteEmpty();
        }
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData("text/plain");
        if (!pasted.includes("\n")) return;
        const lines = pasted
          .replace(/\r\n?/g, "\n")
          .split("\n")
          .map((line) => line.trim().replace(/^[-*•]\s+/, "").trim())
          .filter(Boolean);
        if (lines.length <= 1) return;
        e.preventDefault();
        onPasteLines(lines);
      }}
    />
  );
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
  const [sections, setSections] = useState<StudioMemorySection[]>([]);
  const [canEdit, setCanEdit] = useState(isAdmin);
  const [maxChars, setMaxChars] = useState(STUDIO_MEMORY_MAX_CHARS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [learning, setLearning] = useState<EditLearningStore>(EMPTY_EDIT_LEARNING_STORE);
  const [outcomeMemory, setOutcomeMemory] = useState<OutcomeMemorySummary>(EMPTY_OUTCOME_MEMORY);
  const [learningBusy, setLearningBusy] = useState(false);
  const [showExamples, setShowExamples] = useState(false);

  const nextIdRef = useRef(100);
  const nextSectionId = useCallback(() => {
    nextIdRef.current += 1;
    return `sec-${nextIdRef.current}`;
  }, []);

  const titleRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const ruleRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusRef = useRef<PendingFocus | null>(null);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.kind === "title") {
      const el = titleRefs.current.get(target.sectionId);
      el?.focus();
    } else {
      const el = ruleRefs.current.get(`${target.sectionId}:${target.ruleIndex}`);
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [sections]);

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
          setSections(parseStudioMemorySections(memData.memory.content));
          setCanEdit(memData.canEdit);
          setMaxChars(memData.maxChars || STUDIO_MEMORY_MAX_CHARS);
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

  const serializedDraft = useMemo(() => serializeStudioMemorySections(sections), [sections]);
  const savedCanonical = useMemo(
    () => serializeStudioMemorySections(parseStudioMemorySections(saved.content)),
    [saved.content],
  );
  const dirty = serializedDraft !== savedCanonical;
  const overLimit = serializedDraft.length > maxChars;

  const { activeSectionCount, activeRuleCount } = useMemo(() => {
    let sectionCount = 0;
    let ruleCount = 0;
    for (const sec of sections) {
      const nonEmptyRules = sec.rules.filter((r) => r.trim().length > 0).length;
      if (nonEmptyRules > 0 || sec.title.trim().length > 0) sectionCount += 1;
      ruleCount += nonEmptyRules;
    }
    return { activeSectionCount: sectionCount, activeRuleCount: ruleCount };
  }, [sections]);

  const saveMemory = useCallback(async () => {
    if (!canEdit || saving || !dirty || overLimit) return;
    setSaving(true);
    try {
      const res = await fetch("/api/adonis/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: serializedDraft }),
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
      setSections(parseStudioMemorySections(data.memory.content));
      toast.success("Studio Memory saved");
    } catch {
      toast.error("Could not save Studio Memory.");
    } finally {
      setSaving(false);
    }
  }, [canEdit, saving, dirty, overLimit, serializedDraft]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (canEdit && dirty && !overLimit) {
          e.preventDefault();
          void saveMemory();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canEdit, dirty, overLimit, saveMemory]);

  function updateSectionTitle(sectionId: string, title: string) {
    setSections((prev) => prev.map((sec) => (sec.id === sectionId ? { ...sec, title } : sec)));
  }

  function removeSection(sectionId: string) {
    setSections((prev) => prev.filter((sec) => sec.id !== sectionId));
  }

  function addSection() {
    const id = nextSectionId();
    pendingFocusRef.current = { sectionId: id, kind: "title" };
    setSections((prev) => [...prev, { id, title: "", rules: [""] }]);
  }

  function updateRule(sectionId: string, ruleIndex: number, value: string) {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const rules = [...sec.rules];
        rules[ruleIndex] = value;
        return { ...sec, rules };
      }),
    );
  }

  function insertRuleAfter(sectionId: string, ruleIndex: number) {
    const targetIndex = ruleIndex + 1;
    pendingFocusRef.current = { sectionId, kind: "rule", ruleIndex: targetIndex };
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const rules = [...sec.rules];
        rules.splice(targetIndex, 0, "");
        return { ...sec, rules };
      }),
    );
  }

  function addRuleToSection(sectionId: string) {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const nextIndex = sec.rules.length;
        pendingFocusRef.current = { sectionId, kind: "rule", ruleIndex: nextIndex };
        return { ...sec, rules: [...sec.rules, ""] };
      }),
    );
  }

  function removeRule(sectionId: string, ruleIndex: number, moveFocusBack = false) {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        if (sec.rules.length <= 1) {
          return { ...sec, rules: [""] };
        }
        const rules = sec.rules.filter((_, idx) => idx !== ruleIndex);
        if (moveFocusBack) {
          pendingFocusRef.current = {
            sectionId,
            kind: "rule",
            ruleIndex: Math.max(0, ruleIndex - 1),
          };
        }
        return { ...sec, rules };
      }),
    );
  }

  function pasteRulesAt(sectionId: string, ruleIndex: number, pastedLines: string[]) {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const rules = [...sec.rules];
        const current = rules[ruleIndex]?.trim() ?? "";
        const replacement = current ? [current, ...pastedLines] : pastedLines;
        rules.splice(ruleIndex, 1, ...replacement);
        pendingFocusRef.current = {
          sectionId,
          kind: "rule",
          ruleIndex: ruleIndex + replacement.length - 1,
        };
        return { ...sec, rules };
      }),
    );
  }

  function loadStarterRules() {
    setSections(buildStudioMemoryStarterSections(businessName));
  }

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
    const prefix = rule.scope === "all" ? "" : `${CHANNEL_DISPLAY[rule.scope]}: `;
    const ruleText = `${prefix}${rule.rule}`;
    setSections((prev) =>
      appendRuleToMemorySections(
        prev,
        prev.length > 0 ? "Learned rules" : "Standing rules",
        ruleText,
        nextSectionId,
      ),
    );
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

  const showCharCount = serializedDraft.length > maxChars * 0.75;

  return (
    <div className="adonis-panel-scroll">
      <div className="adonis-panel-inner">
        <header className="adonis-panel-head">
          <div>
            <h1 className="adonis-panel-title">Studio Memory</h1>
            <p className="adonis-panel-sub">
              Standing rules that Adonis reads before every reply, brief, and campaign draft.
              Nothing hidden — inspect, edit, or delete any rule here.
            </p>
          </div>
          {canEdit && (
            <div className="adonis-panel-actions">
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSections(parseStudioMemorySections(saved.content))}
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
                disabled={!dirty || loading || overLimit}
                onClick={() => void saveMemory()}
              >
                <Check size={14} aria-hidden />
                Save memory
              </Button>
            </div>
          )}
        </header>

        <div className="adonis-mem-bar">
          <div className="adonis-mem-summary">
            {loading ? (
              <span>Loading rules…</span>
            ) : activeRuleCount > 0 ? (
              <span>
                {activeSectionCount} {activeSectionCount === 1 ? "section" : "sections"} ·{" "}
                {activeRuleCount} {activeRuleCount === 1 ? "rule" : "rules"}
              </span>
            ) : (
              <span>No standing rules yet</span>
            )}
          </div>

          <div className="adonis-mem-meta">
            {showCharCount && (
              <span className={overLimit ? "adonis-mem-over" : undefined}>
                {serializedDraft.length.toLocaleString()} / {maxChars.toLocaleString()} chars
              </span>
            )}
            {updatedLabel && (
              <span>
                Saved {updatedLabel}
                {saved.updatedBy ? ` by ${saved.updatedBy}` : ""}
              </span>
            )}
            {canEdit && !loading && sections.length === 0 && (
              <Button type="button" variant="secondary" size="sm" onClick={loadStarterRules}>
                <FileText size={13} aria-hidden />
                Load starter rules
              </Button>
            )}
          </div>
        </div>

        <div className="adonis-mem-sheet">
          {loading ? (
            <div className="adonis-mem-empty">Loading Studio Memory…</div>
          ) : sections.length === 0 ? (
            <div className="adonis-mem-empty">
              <p className="adonis-mem-empty-title">No studio rules saved yet</p>
              <p className="adonis-mem-empty-copy">
                Write how your team speaks, your reschedule policy, and any booking boundaries.
                Adonis currently uses your business profile and live service catalog only.
              </p>
              {canEdit && (
                <div className="adonis-mem-empty-actions">
                  <Button type="button" variant="secondary" size="sm" onClick={loadStarterRules}>
                    <FileText size={13} aria-hidden />
                    Load starter rules
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={addSection}>
                    <Plus size={13} aria-hidden />
                    Add blank section
                  </Button>
                </div>
              )}
            </div>
          ) : canEdit ? (
            <>
              <div className="adonis-mem-sections">
                {sections.map((sec) => (
                  <section key={sec.id} className="adonis-mem-section">
                    <div className="adonis-mem-sec-head">
                      <input
                        ref={(el) => {
                          if (el) titleRefs.current.set(sec.id, el);
                          else titleRefs.current.delete(sec.id);
                        }}
                        type="text"
                        className="adonis-mem-sec-title"
                        value={sec.title}
                        placeholder="Section heading (e.g. Brand voice & tone)"
                        aria-label="Section heading"
                        onChange={(e) => updateSectionTitle(sec.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (sec.rules.length === 0) {
                              addRuleToSection(sec.id);
                            } else {
                              const firstEl = ruleRefs.current.get(`${sec.id}:0`);
                              firstEl?.focus();
                            }
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="adonis-mem-icon-btn adonis-mem-sec-del"
                        aria-label={`Remove ${sec.title || "section"}`}
                        title="Remove section"
                        onClick={() => removeSection(sec.id)}
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    </div>

                    <div className="adonis-mem-rules">
                      {sec.rules.map((rule, ruleIdx) => (
                        <div key={`${sec.id}-${ruleIdx}`} className="adonis-mem-rule-row">
                          <span className="adonis-mem-bullet" aria-hidden />
                          <RuleLineInput
                            value={rule}
                            placeholder="Write a plain-English rule for Adonis…"
                            ariaLabel={`Rule ${ruleIdx + 1} in ${sec.title || "section"}`}
                            inputRef={(el) => {
                              const key = `${sec.id}:${ruleIdx}`;
                              if (el) ruleRefs.current.set(key, el);
                              else ruleRefs.current.delete(key);
                            }}
                            onChange={(next) => updateRule(sec.id, ruleIdx, next)}
                            onInsertBelow={() => insertRuleAfter(sec.id, ruleIdx)}
                            onDeleteEmpty={() => removeRule(sec.id, ruleIdx, true)}
                            onPasteLines={(lines) => pasteRulesAt(sec.id, ruleIdx, lines)}
                          />
                          <button
                            type="button"
                            className="adonis-mem-icon-btn adonis-mem-rule-del"
                            aria-label="Remove rule"
                            title="Remove rule"
                            onClick={() => removeRule(sec.id, ruleIdx)}
                          >
                            <X size={13} aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      className="adonis-mem-add-rule"
                      onClick={() => addRuleToSection(sec.id)}
                    >
                      <Plus size={13} aria-hidden />
                      Add rule
                    </button>
                  </section>
                ))}
              </div>

              <div className="adonis-mem-sheet-foot">
                <button type="button" className="adonis-mem-add-sec" onClick={addSection}>
                  <Plus size={14} aria-hidden />
                  Add section
                </button>
                <span className="adonis-mem-hint">Press Enter for a new rule · ⌘S to save</span>
              </div>
            </>
          ) : (
            <div className="adonis-mem-sections">
              {sections.map((sec) => (
                <section key={sec.id} className="adonis-mem-section">
                  <h2 className="adonis-mem-sec-title-static">{sec.title}</h2>
                  <ul className="adonis-mem-rules-static">
                    {sec.rules
                      .filter((rule) => rule.trim().length > 0)
                      .map((rule, idx) => (
                        <li key={idx} className="adonis-mem-rule-static">
                          <span className="adonis-mem-bullet" aria-hidden />
                          <span>{rule}</span>
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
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

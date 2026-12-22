"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Clock,
  Film,
  Lightbulb,
  Loader2,
  Mic,
  Music,
  Shuffle,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { DUR, EASE } from "@/lib/motion";
import {
  videoIdeaToTopic,
  type VideoIdea,
} from "@/lib/ai/video/videoIdeas.model";

interface SavedVideoIdea extends VideoIdea {
  id: number;
  status: "saved" | "used";
}

interface VideoIdeaBatch {
  id: number;
  ideas: VideoIdea[];
  createdAt: number;
}

type ViewTab = "latest" | "history" | "saved";

function formatBatchStamp(ms: number): string {
  const dt = new Date(ms);
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  const time = dt.toLocaleTimeString("en-IE", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (sameDay) return `Today, ${time}`;
  const day = dt.toLocaleDateString("en-IE", { day: "numeric", month: "short" });
  return `${day}, ${time}`;
}

/**
 * Persistent "Suggest video ideas" surface under the New Video topic box.
 * Mirrors PostIdeas (Latest / History / Saved), grounded in the tenant's real
 * Content Library folders & clips.
 */
export function VideoIdeas({
  onPick,
}: {
  onPick: (picked: { topic: string; idea: VideoIdea }) => void;
}) {
  const [batches, setBatches] = useState<VideoIdeaBatch[]>([]);
  const [activeBatchId, setActiveBatchId] = useState<number | null>(null);
  const [usedHooks, setUsedHooks] = useState<Set<string>>(() => new Set());
  const [loadedHistory, setLoadedHistory] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<VideoIdea | null>(null);
  const [saved, setSaved] = useState<SavedVideoIdea[]>([]);
  const [tab, setTab] = useState<ViewTab>("latest");
  const [why, setWhy] = useState<string | null>(null);
  const reduce = useReducedMotion();

  const savedHooks = new Set(saved.map((s) => s.hook));
  const dur = reduce ? 0 : DUR.base;

  const loadLibrary = useCallback(async () => {
    try {
      const d = await fetch("/api/content-studio/video-ideas/saved").then((r) =>
        r.json(),
      );
      if (d.ok && Array.isArray(d.ideas)) setSaved(d.ideas as SavedVideoIdea[]);
    } catch {
      // Best-effort
    }
  }, []);

  const loadBatches = useCallback(async () => {
    try {
      const d = await fetch("/api/content-studio/video-ideas").then((r) =>
        r.json(),
      );
      if (d.ok && Array.isArray(d.batches)) {
        const list = d.batches as VideoIdeaBatch[];
        setBatches(list);
        if (list.length > 0) {
          setActiveBatchId((prev) =>
            prev && list.some((b) => b.id === prev) ? prev : list[0]!.id,
          );
        }
      }
      if (d.ok && Array.isArray(d.usedHooks)) {
        setUsedHooks(new Set(d.usedHooks as string[]));
      }
    } catch {
      // Best-effort restore
    } finally {
      setLoadedHistory(true);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
    void loadBatches();
  }, [loadLibrary, loadBatches]);

  async function generateFresh() {
    setBusy(true);
    setError(null);
    setPicked(null);
    try {
      const res = await fetch("/api/content-studio/video-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: 6 }),
      });

      if (!res.ok) {
        let errText: string | null = null;
        try {
          const j = (await res.json()) as { error?: string };
          if (j?.error) errText = j.error;
        } catch {}
        setError(
          errText ??
            (res.status >= 502 && res.status <= 504
              ? "The app was restarting. Give it a few seconds and try again."
              : `Couldn't get video ideas — the server returned ${res.status}.`),
        );
        return;
      }

      let d: {
        ok?: boolean;
        error?: string;
        ideas?: unknown;
        batch?: VideoIdeaBatch | null;
      };
      try {
        d = await res.json();
      } catch {
        setError("The reply from Adonis wasn't readable. Try again.");
        return;
      }

      if (!d.ok) {
        setError(d.error ?? "Couldn't get video ideas.");
        return;
      }
      if (!Array.isArray(d.ideas) || d.ideas.length === 0) {
        setError("No video ideas came back. Try again, or write your own topic.");
        return;
      }

      const freshBatch: VideoIdeaBatch =
        d.batch && typeof d.batch.id === "number"
          ? d.batch
          : {
              id: Date.now(),
              ideas: d.ideas as VideoIdea[],
              createdAt: Date.now(),
            };

      setBatches((prev) =>
        [freshBatch, ...prev.filter((b) => b.id !== freshBatch.id)].slice(0, 25),
      );
      setActiveBatchId(freshBatch.id);
      setTab("latest");
    } catch {
      setError("Couldn't reach Adonis. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function pick(idea: VideoIdea) {
    setPicked(idea);
    onPick({ topic: videoIdeaToTopic(idea), idea });
    setUsedHooks((prev) => {
      const next = new Set(prev);
      next.add(idea.hook);
      return next;
    });
    void fetch("/api/content-studio/video-ideas/saved", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hook: idea.hook }),
    }).catch(() => {});
  }

  async function toggleSave(idea: VideoIdea) {
    const already = saved.find((s) => s.hook === idea.hook);
    if (already) {
      setSaved((s) => s.filter((x) => x.hook !== idea.hook));
      await fetch(`/api/content-studio/video-ideas/saved?id=${already.id}`, {
        method: "DELETE",
      }).catch(() => {});
      void loadLibrary();
      return;
    }
    const d = await fetch("/api/content-studio/video-ideas/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(idea),
    })
      .then((r) => r.json())
      .catch(() => null);
    if (d?.ok && d.idea) setSaved((s) => [d.idea as SavedVideoIdea, ...s]);
  }

  async function removeBatch(batchId: number) {
    setBatches((prev) => {
      const remaining = prev.filter((b) => b.id !== batchId);
      if (activeBatchId === batchId) {
        setActiveBatchId(remaining[0]?.id ?? null);
      }
      if (remaining.length <= 1 && tab === "history") {
        setTab("latest");
      }
      return remaining;
    });
    await fetch(`/api/content-studio/video-ideas?id=${batchId}`, {
      method: "DELETE",
    }).catch(() => {});
  }

  const latestBatch = batches[0] ?? null;
  const selectedBatch =
    tab === "history"
      ? batches.find((b) => b.id === activeBatchId) ?? latestBatch
      : latestBatch;

  const list: VideoIdea[] =
    tab === "saved" ? saved : selectedBatch ? selectedBatch.ideas : [];

  const heading =
    tab === "saved"
      ? "Video ideas you kept"
      : tab === "history"
        ? "Video idea history"
        : "Video ideas";

  const showEmptyPrompt = loadedHistory && batches.length === 0 && tab !== "saved";

  return (
    <section className="nc-section" aria-label="Video ideas">
      <div className="nc-section-head">
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <h2 className="nc-h2">{heading}</h2>
          {tab === "latest" && latestBatch && (
            <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {formatBatchStamp(latestBatch.createdAt)}
            </span>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {batches.length > 0 &&
            (tab !== "latest" || batches.length > 1 || saved.length > 0) && (
              <Button
                variant={tab === "latest" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => {
                  setTab("latest");
                  if (latestBatch) setActiveBatchId(latestBatch.id);
                  setPicked(null);
                }}
              >
                <Lightbulb size={14} />
                Latest
              </Button>
            )}
          {batches.length > 1 && (
            <Button
              variant={tab === "history" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => {
                setTab("history");
                setPicked(null);
              }}
            >
              <Clock size={14} />
              History ({batches.length})
            </Button>
          )}
          {saved.length > 0 && (
            <Button
              variant={tab === "saved" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => {
                setTab(tab === "saved" ? "latest" : "saved");
                setPicked(null);
              }}
            >
              <Bookmark size={14} />
              Saved ({saved.length})
            </Button>
          )}
          {(batches.length > 0 || tab === "saved") && (
            <Button
              variant="outline"
              size="sm"
              onClick={generateFresh}
              disabled={busy}
            >
              {busy ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <Shuffle size={14} />
              )}
              {busy ? "Thinking" : "New ideas"}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div style={{ fontSize: 12.5, color: "var(--danger)" }}>{error}</div>
      )}

      {tab === "history" && batches.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 12,
          }}
        >
          {batches.map((b, idx) => {
            const active = b.id === (selectedBatch?.id ?? null);
            const usedCount = b.ideas.filter((i) => usedHooks.has(i.hook)).length;
            return (
              <div
                key={b.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  borderRadius: 999,
                  border: active
                    ? "1px solid var(--accent)"
                    : "1px solid var(--hairline-strong)",
                  background: active ? "var(--accent-soft)" : "var(--surface-1)",
                  overflow: "hidden",
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveBatchId(b.id);
                    setPicked(null);
                  }}
                  style={{
                    border: "none",
                    background: "transparent",
                    padding: "6px 11px",
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <span>
                    {idx === 0
                      ? `Latest · ${formatBatchStamp(b.createdAt)}`
                      : formatBatchStamp(b.createdAt)}
                  </span>
                  {usedCount > 0 && (
                    <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                      ({usedCount}/{b.ideas.length} used)
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Delete batch from ${formatBatchStamp(b.createdAt)}`}
                  title="Remove this batch from history"
                  onClick={() => void removeBatch(b.id)}
                  style={{
                    border: "none",
                    borderLeft: "1px solid var(--hairline)",
                    background: "transparent",
                    padding: "6px 8px",
                    color: "var(--text-tertiary)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {showEmptyPrompt ? (
        <div className="nc-ideas-empty">
          <div>
            <div className="nc-ideas-empty-title">Stuck for a video topic?</div>
            <div className="nc-ideas-empty-sub">
              Adonis suggests six short-form video ideas from your content pillars and the clips &amp; photos already in your Content Library. Ideas stay saved here when you leave.
            </div>
          </div>
          <Button variant="outline" onClick={generateFresh} disabled={busy}>
            {busy ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Lightbulb size={15} />
            )}
            {busy ? "Thinking" : "Suggest ideas"}
          </Button>
        </div>
      ) : !loadedHistory && batches.length === 0 ? (
        <div className="nc-ideas-empty">
          <div>
            <div className="nc-ideas-empty-title">Loading your video ideas...</div>
            <div className="nc-ideas-empty-sub">
              Restoring your most recent generated video ideas.
            </div>
          </div>
        </div>
      ) : list.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--text-tertiary)", margin: 0 }}>
          Nothing saved yet. Press the bookmark on any video idea you want to keep.
        </p>
      ) : (
        <AnimatePresence initial={false} mode="wait">
          <motion.div
            key={`${tab}-${selectedBatch?.id ?? "none"}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: dur, ease: EASE }}
            className="nc-ideas"
          >
            {list.map((idea, i) => {
              const isSaved = savedHooks.has(idea.hook);
              const used =
                (idea as SavedVideoIdea).status === "used" ||
                usedHooks.has(idea.hook);
              const open = why === idea.hook;
              const chosen = picked?.hook === idea.hook;
              const showLibrary = tab === "saved";
              const isVo = idea.style === "voiceover";

              return (
                <motion.article
                  key={`${idea.hook || i}-${i}`}
                  initial={reduce ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: dur,
                    ease: EASE,
                    delay: reduce ? 0 : Math.min(i, 6) * 0.03,
                  }}
                  className={`nc-idea${chosen ? " is-chosen" : ""}${used ? " is-used" : ""}`}
                >
                  <div className="nc-idea-top">
                    <span className="nc-idea-tag">
                      {idea.pillar}
                      {used && " · used"}
                    </span>
                    <button
                      type="button"
                      className="nc-idea-save"
                      aria-label={
                        showLibrary || isSaved
                          ? "Remove from saved video ideas"
                          : "Save this video idea"
                      }
                      title={
                        showLibrary
                          ? "Remove from the library"
                          : isSaved
                            ? "Saved. Click to remove"
                            : "Save for later"
                      }
                      onClick={() => void toggleSave(idea)}
                    >
                      {showLibrary ? (
                        <Trash2 size={14} />
                      ) : isSaved ? (
                        <BookmarkCheck size={14} />
                      ) : (
                        <Bookmark size={14} />
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="nc-idea-pick"
                    onClick={() => pick(idea)}
                  >
                    <span className="nc-idea-title">{idea.hook}</span>
                    {!open && <span className="nc-idea-line">{idea.teaches}</span>}
                  </button>

                  {open && (
                    <div className="nc-idea-why">
                      <span>{idea.teaches}</span>
                      {idea.visualPlan && (
                        <span
                          className="nc-idea-rests"
                          style={{ display: "inline-flex", alignItems: "flex-start", gap: 5 }}
                        >
                          <Film size={12} style={{ marginTop: 2, flexShrink: 0 }} />
                          <span>Library visuals: {idea.visualPlan}</span>
                        </span>
                      )}
                      {idea.basis && (
                        <span className="nc-idea-rests">Rests on: {idea.basis}</span>
                      )}
                      {idea.needsSource && (
                        <span className="nc-idea-source">
                          <AlertTriangle size={12} /> Find a real source before
                          publishing: {idea.needsSource}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="nc-idea-foot">
                    <button
                      type="button"
                      className="nc-idea-whybtn"
                      aria-expanded={open}
                      onClick={() => setWhy(open ? null : idea.hook)}
                    >
                      {open ? "Hide" : "Why this works"}
                      <ChevronDown
                        size={13}
                        style={{
                          transform: open ? "rotate(180deg)" : undefined,
                        }}
                      />
                    </button>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11,
                        color: "var(--text-tertiary)",
                        marginLeft: "auto",
                      }}
                    >
                      {isVo ? <Mic size={11} /> : <Music size={11} />}
                      {isVo ? "Voiceover" : "Music + text"} · {idea.targetSeconds}s
                    </span>
                    {chosen && <span className="nc-idea-chosen">In the box</span>}
                  </div>
                </motion.article>
              );
            })}
          </motion.div>
        </AnimatePresence>
      )}
    </section>
  );
}

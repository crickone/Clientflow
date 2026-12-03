"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useState } from "react";
import { Check, Eye, FileText, Pencil, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  buildStudioMemoryStarter,
  STUDIO_MEMORY_MAX_CHARS,
  type StudioMemoryRecord,
} from "@/lib/adonis/studioMemoryModel";

interface MemoryPayload {
  ok: boolean;
  memory: StudioMemoryRecord;
  canEdit: boolean;
  maxChars: number;
  error?: string;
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

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/adonis/memory", { cache: "no-store" });
        const data = (await res.json()) as MemoryPayload;
        if (!active) return;
        if (res.ok && data.ok) {
          setSaved(data.memory);
          setDraft(data.memory.content);
          setCanEdit(data.canEdit);
          setMaxChars(data.maxChars || STUDIO_MEMORY_MAX_CHARS);
          if (!data.canEdit) setMode("preview");
        } else {
          toast.error(data.error || "Could not load Studio Memory.");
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
              One plain-Markdown file that Adonis reads before every reply, brief, and campaign draft.
              No hidden black-box profile — inspect, edit, or delete any standing rule here.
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
                  Write Markdown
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
              aria-label="Studio Memory Markdown"
              placeholder={
                "Write standing rules in plain Markdown...\n\n## Voice & tone\n- Direct, warm, and never pushy.\n\n## Booking rules\n- Offer two open slots when a lead asks about availability."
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
      </div>
    </div>
  );
}

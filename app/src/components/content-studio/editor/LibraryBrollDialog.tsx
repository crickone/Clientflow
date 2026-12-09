"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, Film, Library, Loader2, Search } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";

export interface StudioLibraryClip {
  filename: string;
  label: string;
  category?: string | null;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  source?: "media_library" | "builtin";
  previewUrl?: string | null;
}

export function formatClipSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function clipCategoryKey(clip: StudioLibraryClip): string {
  return clip.category?.trim() || "Other";
}

export function useClipCategories(clips: StudioLibraryClip[]): { name: string; count: number }[] {
  return useMemo(() => {
    const map = new Map<string, number>();
    let namedCount = 0;
    for (const c of clips) {
      const cat = c.category?.trim();
      if (cat) namedCount++;
      const key = cat || "Other";
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    // Show folder/category pills whenever at least one named category exists.
    const namedCategories = [...map.keys()].filter((k) => k !== "Other");
    if (namedCount === 0 || namedCategories.length < 1) return [];
    const sorted = namedCategories
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name, count: map.get(name) ?? 0 }));
    if (map.has("Other")) {
      sorted.push({ name: "Other", count: map.get("Other") ?? 0 });
    }
    return sorted;
  }, [clips]);
}

export function CategoryFilterPills({
  categories,
  totalCount,
  active,
  onSelect,
}: {
  categories: { name: string; count: number }[];
  totalCount: number;
  active: string;
  onSelect: (category: string) => void;
}) {
  if (categories.length === 0) return null;
  const pill = (key: string, label: string, count: number) => {
    const selected = active === key;
    return (
      <button
        key={key}
        type="button"
        onClick={() => onSelect(key)}
        style={{
          padding: "4px 9px",
          borderRadius: 999,
          border: selected ? "1px solid var(--accent)" : "1px solid var(--hairline)",
          background: selected ? "var(--surface-2)" : "var(--bg)",
          color: selected ? "var(--text-primary)" : "var(--text-secondary)",
          fontSize: 11.5,
          fontFamily: "inherit",
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          whiteSpace: "nowrap",
        }}
      >
        <span>{label}</span>
        <span style={{ color: "var(--text-tertiary)", fontSize: 10.5 }}>{count}</span>
      </button>
    );
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {pill("all", "All", totalCount)}
      {categories.map((c) => pill(c.name, c.name, c.count))}
    </div>
  );
}

export function LibraryClipCard({
  clip,
  selected,
  onToggle,
}: {
  clip: StudioLibraryClip;
  selected: boolean;
  onToggle: () => void;
}) {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible || !clip.previewUrl) return;
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, clip.previewUrl]);

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "auto",
        padding: 0,
        overflow: "hidden",
        borderRadius: "var(--radius)",
        border: selected
          ? "1.5px solid var(--accent)"
          : "1px solid var(--hairline)",
        background: selected ? "var(--surface-2)" : "var(--bg)",
        cursor: "pointer",
        textAlign: "left",
        fontFamily: "inherit",
        transition: "border-color 0.14s var(--ease), background 0.14s var(--ease)",
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "16 / 10",
          minHeight: 96,
          flexShrink: 0,
          background: "#0c0d10",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        {clip.previewUrl && visible ? (
          <video
            src={`${clip.previewUrl}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            style={{ width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" }}
          />
        ) : (
          <Film size={20} style={{ color: "var(--text-tertiary)", opacity: 0.7 }} />
        )}

        {clip.durationSeconds != null && clip.durationSeconds > 0 && (
          <span
            style={{
              position: "absolute",
              bottom: 6,
              right: 6,
              padding: "2px 6px",
              borderRadius: 4,
              background: "rgba(0, 0, 0, 0.72)",
              color: "#fff",
              fontSize: 10.5,
              fontFamily: "var(--font-mono), ui-monospace, monospace",
            }}
          >
            {clip.durationSeconds.toFixed(1)}s
          </span>
        )}

        <span
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            width: 20,
            height: 20,
            borderRadius: 999,
            border: selected ? "1px solid var(--accent)" : "1px solid rgba(255,255,255,0.4)",
            background: selected ? "var(--accent)" : "rgba(0, 0, 0, 0.45)",
            color: selected ? "var(--accent-contrast, #fff)" : "transparent",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Check size={12} strokeWidth={2.5} />
        </span>
      </div>

      <div style={{ padding: "8px 10px", display: "grid", gap: 2, minWidth: 0 }}>
        <span
          title={clip.label}
          style={{
            color: "var(--text-primary)",
            fontSize: 12.5,
            fontWeight: 500,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {clip.label}
        </span>
        <span style={{ color: "var(--text-tertiary)", fontSize: 11 }}>
          {formatClipSize(clip.sizeBytes)}
          {clip.source === "builtin" ? " · Built-in" : ""}
        </span>
      </div>
    </button>
  );
}

/**
 * Add existing video clips from this studio's Media Library into an already-open
 * video project (used from the VideoEditor B-roll tray).
 */
export function LibraryBrollDialog({
  projectId,
  onAdded,
}: {
  projectId: number;
  onAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [clips, setClips] = useState<StudioLibraryClip[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    fetch("/api/content-studio/library/broll")
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok) setClips(d.clips ?? []);
      })
      .catch(() => setError("Could not load studio library clips."))
      .finally(() => setLoading(false));
  }, [open]);

  const categories = useClipCategories(clips);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clips.filter((c) => {
      if (category !== "all" && clipCategoryKey(c) !== category) return false;
      if (!q) return true;
      return c.label.toLowerCase().includes(q) || c.filename.toLowerCase().includes(q);
    });
  }, [clips, category, query]);

  function toggle(filename: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }

  function selectVisible() {
    const cap = filtered.length > 50 ? 20 : 50;
    setPicked((prev) => {
      const next = new Set(prev);
      for (const c of filtered.slice(0, cap)) next.add(c.filename);
      return next;
    });
  }

  async function addSelected() {
    if (picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/content-studio/projects/${projectId}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "broll",
          libraryFilenames: Array.from(picked),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Could not add selected clips.");
        return;
      }
      setPicked(new Set());
      setQuery("");
      setCategory("all");
      setOpen(false);
      onAdded();
    } catch {
      setError("Could not add selected clips.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            background: "var(--surface-2)",
            border: "1px dashed var(--hairline-strong)",
            borderRadius: 4,
            padding: "4px 9px",
            fontSize: 10,
            color: "var(--text-secondary)",
            cursor: "pointer",
          }}
        >
          <Library size={11} />
          From library
        </button>
      </DialogTrigger>
      <DialogContent
        title="Add B-roll from studio library"
        description="Pick reusable video clips from this studio's Media Library. Selected clips are copied into the project so edits stay isolated."
        width={680}
      >
        <div style={{ display: "grid", gap: 12 }}>
          <CategoryFilterPills
            categories={categories}
            totalCount={clips.length}
            active={category}
            onSelect={setCategory}
          />

          {clips.length > 6 && (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ position: "relative", flex: 1 }}>
                <Search
                  size={14}
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter library clips..."
                  style={{ paddingLeft: 32 }}
                />
              </div>
              {filtered.length > 0 && (
                <button
                  type="button"
                  onClick={selectVisible}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    fontSize: 12,
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    fontFamily: "inherit",
                  }}
                >
                  {filtered.length > 50
                    ? "Select first 20"
                    : `Select ${category !== "all" ? category : "shown"} (${filtered.length})`}
                </button>
              )}
              {picked.size > 0 && (
                <button
                  type="button"
                  onClick={() => setPicked(new Set())}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    fontSize: 12,
                    color: "var(--text-tertiary)",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    fontFamily: "inherit",
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "24px 0",
                justifyContent: "center",
                color: "var(--text-tertiary)",
                fontSize: 13,
              }}
            >
              <Loader2 size={15} className="spin" />
              Loading studio library...
            </div>
          ) : clips.length === 0 ? (
            <div
              style={{
                padding: 24,
                border: "1px dashed var(--hairline)",
                borderRadius: "var(--radius)",
                textAlign: "center",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 13.5, color: "var(--text-primary)", fontWeight: 500 }}>
                No video clips in this studio&rsquo;s Media Library yet
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                Upload reusable B-roll videos in{" "}
                <Link href="/content-studio/library" style={{ color: "var(--accent-ink)" }}>
                  Content Studio &rarr; Library
                </Link>{" "}
                and they will appear here for every video project.
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 20, textAlign: "center", fontSize: 13, color: "var(--text-tertiary)" }}>
              No clips match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            <div
              style={{
                maxHeight: 380,
                overflowY: "auto",
                paddingRight: 4,
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))",
                  gap: 10,
                  alignContent: "start",
                }}
              >
                {filtered.map((clip) => (
                  <LibraryClipCard
                    key={clip.filename}
                    clip={clip}
                    selected={picked.has(clip.filename)}
                    onToggle={() => toggle(clip.filename)}
                  />
                ))}
              </div>
            </div>
          )}

          {error && <div style={{ color: "#dc2626", fontSize: 13 }}>{error}</div>}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingTop: 8,
              borderTop: "1px solid var(--hairline)",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {picked.size > 0
                ? `${picked.size} clip${picked.size === 1 ? "" : "s"} selected`
                : `${clips.length} clip${clips.length === 1 ? "" : "s"} in library`}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || picked.size === 0}
                onClick={addSelected}
              >
                {busy ? "Adding..." : `Add to B-roll tray${picked.size > 0 ? ` (${picked.size})` : ""}`}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

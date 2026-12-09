"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Upload, Library, Search, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input, Label, Textarea } from "@/components/ui/Input";
import {
  CategoryFilterPills,
  clipCategoryKey,
  formatClipSize,
  LibraryClipCard,
  useClipCategories,
  type StudioLibraryClip,
} from "@/components/content-studio/editor/LibraryBrollDialog";
import { uploadVideoStaged } from "@/lib/image/videoUploadClient";
import { videoTypeOf } from "@/lib/image/videoUploadModel";

export function NewProjectForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "1:1">("9:16");
  const [targetSeconds, setTargetSeconds] = useState(45);
  const [toneNotes, setToneNotes] = useState("");
  const [main, setMain] = useState<File | null>(null);
  const [libraryMain, setLibraryMain] = useState<StudioLibraryClip | null>(null);
  const [showMainLibrary, setShowMainLibrary] = useState(false);
  const [broll, setBroll] = useState<File[]>([]);
  const [library, setLibrary] = useState<StudioLibraryClip[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] = useState("all");
  const [mainCategory, setMainCategory] = useState("all");
  const [pickedLibrary, setPickedLibrary] = useState<Set<string>>(new Set());
  const [autoPickLibraryBroll, setAutoPickLibraryBroll] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ label: string; fraction: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLibraryLoading(true);
    fetch("/api/content-studio/library/broll")
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok) setLibrary(data.clips ?? []);
      })
      .catch(() => {})
      .finally(() => setLibraryLoading(false));
  }, []);

  const libraryCategories = useClipCategories(library);

  const filteredLibrary = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return library.filter((c) => {
      if (libraryCategory !== "all" && clipCategoryKey(c) !== libraryCategory) return false;
      if (!q) return true;
      return c.label.toLowerCase().includes(q) || c.filename.toLowerCase().includes(q);
    });
  }, [library, libraryCategory, libraryQuery]);

  const filteredMainLibrary = useMemo(() => {
    if (mainCategory === "all") return library;
    return library.filter((c) => clipCategoryKey(c) === mainCategory);
  }, [library, mainCategory]);

  const totalSize =
    (main?.size ?? 0) + broll.reduce((sum, f) => sum + f.size, 0);
  const hasMain = Boolean(main || libraryMain);

  function toggleLibrary(filename: string) {
    setPickedLibrary((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }

  function selectAllLibrary() {
    const cap = filteredLibrary.length > 50 ? 20 : filteredLibrary.length;
    setPickedLibrary((prev) => {
      const next = new Set(prev);
      for (const c of filteredLibrary.slice(0, cap)) next.add(c.filename);
      return next;
    });
  }

  function clearLibrary() {
    setPickedLibrary(new Set());
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasMain) {
      setError("Main video is required (upload a file or choose one from the library).");
      return;
    }
    setError(null);
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const localFiles: Array<{ kind: "main" | "broll"; file: File }> = [];
      if (main) localFiles.push({ kind: "main", file: main });
      for (const f of broll) localFiles.push({ kind: "broll", file: f });

      // Any video file supported by the resumable 8 MB chunked uploader is
      // streamed in pieces so big camera clips (e.g. 300 MB+) bypass Next.js's
      // 20 MB middleware request-body buffer completely.
      const totalLocalBytes = localFiles.reduce((s, item) => s + item.file.size, 0);
      const useChunkedForAll =
        localFiles.length > 0 &&
        localFiles.every((item) => videoTypeOf(item.file) !== null);

      let res: Response;
      if (useChunkedForAll || localFiles.length === 0) {
        let stagedMain: string | null = null;
        const stagedBroll: string[] = [];
        let completedBytes = 0;

        for (const item of localFiles) {
          const uploadId = await uploadVideoStaged(item.file, (frac) => {
            const overall =
              totalLocalBytes > 0
                ? (completedBytes + frac * item.file.size) / totalLocalBytes
                : frac;
            setUploadStatus({
              label: `Uploading ${item.file.name} (${Math.round(frac * 100)}%)`,
              fraction: Math.min(1, Math.max(0, overall)),
            });
          });
          completedBytes += item.file.size;
          if (item.kind === "main") stagedMain = uploadId;
          else stagedBroll.push(uploadId);
        }

        setUploadStatus({ label: "Creating project and starting transcription...", fraction: 1 });
        res = await fetch("/api/content-studio/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            aspectRatio,
            targetSeconds,
            toneNotes,
            stagedMain,
            libraryMain: stagedMain ? null : libraryMain?.filename ?? null,
            stagedBroll,
            libraryBroll: Array.from(pickedLibrary),
            autoPickLibraryBroll,
          }),
        });
      } else {
        // Fallback for non-MP4/MOV/WebM files (e.g. small .mkv) under 15 MB.
        if (totalLocalBytes > 18 * 1024 * 1024) {
          throw new Error(
            "Large files over 18 MB must be MP4, MOV, or WebM so they can upload in resumable chunks.",
          );
        }
        const fd = new FormData();
        fd.set("name", name);
        fd.set("aspectRatio", aspectRatio);
        fd.set("targetSeconds", String(targetSeconds));
        fd.set("toneNotes", toneNotes);
        if (main) {
          fd.set("main", main);
        } else if (libraryMain) {
          fd.set("libraryMain", libraryMain.filename);
        }
        for (const f of broll) fd.append("broll", f);
        for (const filename of pickedLibrary) fd.append("libraryBroll", filename);
        fd.set("autoPickLibraryBroll", String(autoPickLibraryBroll));
        res = await fetch("/api/content-studio/projects", {
          method: "POST",
          body: fd,
        });
      }

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Upload failed.");
      }
      router.push(`/content-studio/videos/${json.projectId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
      setSubmitting(false);
      setUploadStatus(null);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      style={{
        display: "grid",
        gap: 24,
        maxWidth: 740,
      }}
    >
      <div>
        <Label htmlFor="name" srOnly>Project name</Label>
        <Input
          id="name"
          required
          value={name}
          placeholder="Project name"
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          <Label>Aspect ratio</Label>
          <div style={{ display: "flex", gap: 8 }}>
            {(["9:16", "1:1"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setAspectRatio(r)}
                style={{
                  flex: 1,
                  padding: "10px 14px",
                  borderRadius: "var(--radius)",
                  border:
                    aspectRatio === r
                      ? "1px solid var(--text-primary)"
                      : "1px solid var(--hairline)",
                  background:
                    aspectRatio === r ? "var(--surface-2)" : "var(--bg)",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                  fontSize: 14,
                  fontFamily: "inherit",
                }}
              >
                {r === "9:16" ? "9:16  ·  Reel" : "1:1  ·  Square"}
              </button>
            ))}
          </div>
        </div>
        <div>
          <Label htmlFor="target">Target length (seconds)</Label>
          <Input
            id="target"
            type="number"
            min={10}
            max={120}
            value={targetSeconds}
            onChange={(e) => setTargetSeconds(Number(e.target.value))}
          />
        </div>
      </div>

      <div>
        <Label htmlFor="tone" srOnly>Tone / hook notes (optional)</Label>
        <Textarea
          id="tone"
          value={toneNotes}
          placeholder="Tone / hook notes (optional)"
          onChange={(e) => setToneNotes(e.target.value)}
        />
      </div>

      {/* Main video — upload OR pick from studio library */}
      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: "var(--text-secondary)",
              letterSpacing: "-0.005em",
            }}
          >
            Main video
          </span>
          {library.length > 0 && (
            <button
              type="button"
              onClick={() => setShowMainLibrary((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px",
                borderRadius: "var(--radius)",
                border: showMainLibrary ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                background: showMainLibrary ? "var(--surface-2)" : "transparent",
                color: "var(--text-secondary)",
                fontSize: 12,
                fontFamily: "inherit",
                cursor: "pointer",
              }}
            >
              <Library size={13} />
              {showMainLibrary ? "Hide library" : "Choose from library"}
            </button>
          )}
        </div>

        {libraryMain ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "14px 16px",
              borderRadius: "var(--radius)",
              border: "1px solid var(--accent)",
              background: "var(--surface-1)",
            }}
          >
            <div style={{ display: "grid", gap: 3, minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
                {libraryMain.label}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                From studio library
                {libraryMain.durationSeconds ? ` · ${libraryMain.durationSeconds.toFixed(1)}s` : ""}
                {` · ${formatClipSize(libraryMain.sizeBytes)}`}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setLibraryMain(null)}
            >
              <X size={14} />
              Clear
            </Button>
          </div>
        ) : (
          <FilePicker
            label=""
            helper="Your talking-head shot. We transcribe this."
            accept="video/*"
            multiple={false}
            files={main ? [main] : []}
            onChange={(files) => {
              setMain(files[0] ?? null);
              if (files[0]) setLibraryMain(null);
            }}
          />
        )}

        {showMainLibrary && library.length > 0 && (
          <div
            style={{
              display: "grid",
              gap: 10,
              padding: 12,
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius)",
              background: "var(--surface-1)",
            }}
          >
            <CategoryFilterPills
              categories={libraryCategories}
              totalCount={library.length}
              active={mainCategory}
              onSelect={setMainCategory}
            />
            <div
              style={{
                maxHeight: 300,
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
                {filteredMainLibrary.map((clip) => (
                  <LibraryClipCard
                    key={clip.filename}
                    clip={clip}
                    selected={libraryMain?.filename === clip.filename}
                    onToggle={() => {
                      if (libraryMain?.filename === clip.filename) {
                        setLibraryMain(null);
                      } else {
                        setMain(null);
                        setLibraryMain(clip);
                        setShowMainLibrary(false);
                      }
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* B-roll — upload files AND/OR pick from this studio's Media Library */}
      <div style={{ display: "grid", gap: 12 }}>
        <FilePicker
          label="B-roll (optional)"
          helper="Cutaways we can drop in over your audio. Upload files here or select clips from your studio library below."
          accept="video/*"
          multiple
          files={broll}
          onChange={(files) => setBroll(files)}
        />

        <div
          style={{
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius)",
            background: "var(--surface-1)",
            padding: 14,
            display: "grid",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
              <Library size={14} style={{ color: "var(--text-secondary)" }} />
              <span>Choose B-roll from studio library</span>
              {pickedLibrary.size > 0 ? (
                <span style={{ fontSize: 11.5, color: "var(--accent-ink)" }}>
                  ({pickedLibrary.size} selected)
                </span>
              ) : library.length > 0 && broll.length === 0 && autoPickLibraryBroll ? (
                <span
                  style={{
                    fontSize: 11,
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "var(--surface-2)",
                    border: "1px solid var(--accent)",
                    color: "var(--accent-ink)",
                  }}
                >
                  AI auto-pick ON
                </span>
              ) : null}
            </div>

            {library.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {filteredLibrary.length > 0 && (
                  <button
                    type="button"
                    onClick={selectAllLibrary}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      fontSize: 11.5,
                      color: "var(--text-secondary)",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {filteredLibrary.length > 50
                      ? "Select first 20"
                      : libraryCategory !== "all"
                        ? `Select all ${libraryCategory} (${filteredLibrary.length})`
                        : `Select all (${filteredLibrary.length})`}
                  </button>
                )}
                {pickedLibrary.size > 0 && (
                  <button
                    type="button"
                    onClick={clearLibrary}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      fontSize: 11.5,
                      color: "var(--text-tertiary)",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          <CategoryFilterPills
            categories={libraryCategories}
            totalCount={library.length}
            active={libraryCategory}
            onSelect={setLibraryCategory}
          />

          {library.length > 6 && (
            <div style={{ position: "relative" }}>
              <Search
                size={13}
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
                value={libraryQuery}
                onChange={(e) => setLibraryQuery(e.target.value)}
                placeholder="Search studio library clips..."
                style={{ paddingLeft: 30, fontSize: 12.5 }}
              />
            </div>
          )}

          {libraryLoading ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12.5,
                color: "var(--text-tertiary)",
                padding: "8px 0",
              }}
            >
              <Loader2 size={14} className="spin" />
              Loading studio media library...
            </div>
          ) : library.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
              No video clips in this studio&rsquo;s Media Library yet. Upload reusable B-roll clips in{" "}
              <Link href="/content-studio/library" style={{ color: "var(--accent-ink)" }}>
                Content Studio &rarr; Library
              </Link>{" "}
              to pick them here with one click.
            </div>
          ) : filteredLibrary.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
              No library clips match &ldquo;{libraryQuery}&rdquo;.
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
                {filteredLibrary.map((clip) => (
                  <LibraryClipCard
                    key={clip.filename}
                    clip={clip}
                    selected={pickedLibrary.has(clip.filename)}
                    onToggle={() => toggleLibrary(clip.filename)}
                  />
                ))}
              </div>
            </div>
          )}

          {library.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
                fontSize: 11.5,
                color: "var(--text-tertiary)",
              }}
            >
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                  color: "var(--text-secondary)",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoPickLibraryBroll}
                  onChange={(e) => setAutoPickLibraryBroll(e.target.checked)}
                />
                <span>
                  Auto-match B-roll from studio library when no clips are picked manually
                </span>
              </label>
              <span>Library clips are copied so your library stays untouched.</span>
            </div>
          )}
        </div>
      </div>

      {uploadStatus && (
        <div
          style={{
            display: "grid",
            gap: 6,
            padding: "10px 12px",
            borderRadius: "var(--radius)",
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--text-secondary)" }}>
            <span>{uploadStatus.label}</span>
            <span style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
              {Math.round(uploadStatus.fraction * 100)}%
            </span>
          </div>
          <div
            style={{
              height: 5,
              borderRadius: 999,
              background: "var(--surface-2)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.round(uploadStatus.fraction * 100)}%`,
                background: "var(--accent)",
                transition: "width 0.18s linear",
              }}
            />
          </div>
        </div>
      )}

      {error && (
        <div style={{ color: "#dc2626", fontSize: 13 }}>{error}</div>
      )}

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          paddingTop: 8,
        }}
      >
        <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
          Total upload: {(totalSize / (1024 * 1024)).toFixed(1)} MB
          {libraryMain && <> · 1 library main clip</>}
          {pickedLibrary.size > 0 ? (
            <> · {pickedLibrary.size} library B-roll clip{pickedLibrary.size === 1 ? "" : "s"}</>
          ) : library.length > 0 && broll.length === 0 && autoPickLibraryBroll ? (
            <> · AI auto-pick B-roll from library</>
          ) : null}
        </div>
        <Button type="submit" disabled={submitting || !hasMain || !name.trim()}>
          <Upload size={15} />
          {submitting ? "Creating..." : "Create + transcribe"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Does a dropped file match the picker's `accept`? Supports the wildcard form
 * ("video/*") and an explicit mime list, falling back to the file extension —
 * some browsers report an empty `type` for less common containers like .mkv.
 */
function matchesAccept(file: File, accept: string): boolean {
  const rules = accept
    .split(",")
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  if (rules.length === 0) return true;
  const type = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  return rules.some((rule) => {
    if (rule.endsWith("/*")) {
      const prefix = rule.slice(0, -1); // "video/"
      if (type.startsWith(prefix)) return true;
      // No mime from the browser — fall back to a sensible extension check.
      if (!type && prefix === "video/") {
        return /\.(mp4|mov|webm|mkv|m4v|avi)$/.test(name);
      }
      return false;
    }
    if (rule.startsWith(".")) return name.endsWith(rule);
    return type === rule;
  });
}

function FilePicker({
  label,
  helper,
  accept,
  multiple,
  files,
  onChange,
}: {
  label: string;
  helper: string;
  accept: string;
  multiple: boolean;
  files: File[];
  onChange: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState(false);

  function take(list: File[]) {
    const ok = list.filter((f) => matchesAccept(f, accept));
    setRejected(ok.length === 0 && list.length > 0);
    if (ok.length === 0) return;
    onChange(multiple ? ok : ok.slice(0, 1));
  }

  return (
    <div>
      {label && <Label>{label}</Label>}
      <label
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(false);
          take(Array.from(e.dataTransfer.files));
        }}
        style={{
          display: "block",
          border: `1px dashed ${dragging ? "var(--text-primary)" : "var(--hairline-strong)"}`,
          borderRadius: "var(--radius)",
          padding: 18,
          background: dragging ? "var(--surface-2)" : "var(--surface-1)",
          cursor: "pointer",
          transition: "border-color 0.15s var(--ease), background 0.15s var(--ease)",
        }}
      >
        <input
          type="file"
          accept={accept}
          multiple={multiple}
          style={{ display: "none" }}
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            take(list);
            e.target.value = "";
          }}
        />
        <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
          {dragging
            ? `Drop to add ${multiple ? "these clips" : "this clip"}`
            : files.length === 0
              ? `Drag ${multiple ? "files" : "a file"} here, or click to choose`
              : files.map((f) => (
                  <div key={f.name} style={{ color: "var(--text-primary)" }}>
                    {f.name}{" "}
                    <span style={{ color: "var(--text-tertiary)" }}>
                      · {(f.size / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  </div>
                ))}
        </div>
        <div
          style={{
            fontSize: 11,
            color: rejected ? "var(--danger)" : "var(--text-tertiary)",
            marginTop: 6,
            letterSpacing: "0.04em",
          }}
        >
          {rejected ? "That file isn't a video — try MP4, MOV, WebM or MKV." : helper}
        </div>
      </label>
    </div>
  );
}

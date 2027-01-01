"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  ImageIcon,
  Layers,
  Loader2,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Tooltip } from "@/components/ui/Tooltip";
import { uploadVideoToLibrary } from "@/lib/image/videoUploadClient";
import { videoTypeOf } from "@/lib/image/videoUploadModel";

export type LibraryAssetItem = {
  id: number;
  filename: string;
  originalName: string;
  mimeType: string;
  kind: string;
  label: string | null;
  folderId?: number | null;
  aiDescription?: string | null;
  excludeFromAi?: boolean;
};

export type LibraryFolderItem = {
  id: number;
  name: string;
  parentId: number | null;
};

type Filter = "all" | "image" | "video" | "file";
type FolderScope = "all" | "unfiled" | number;

function fileUrl(filename: string) {
  return `/api/content-studio/image-library/file/${encodeURIComponent(filename)}`;
}

function LazyVideoTile({ src }: { src: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible) return;
    const el = hostRef.current;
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
  }, [visible]);

  return (
    <div
      ref={hostRef}
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#0c0d10",
      }}
    >
      {visible ? (
        <video
          src={`${src}#t=0.1`}
          controls
          preload="metadata"
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        <Film size={22} style={{ color: "var(--text-tertiary)", opacity: 0.6 }} />
      )}
    </div>
  );
}

function readImageDimensions(
  file: File,
): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    if (!file.type.startsWith("image/")) return resolve({ width: null, height: null });
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({ width: null, height: null });
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

function kindOf(a: LibraryAssetItem): Exclude<Filter, "all"> {
  return a.kind === "video" ? "video" : a.kind === "file" ? "file" : "image";
}

export function LibraryManager({
  initialAssets,
  initialFolders = [],
}: {
  initialAssets: LibraryAssetItem[];
  initialFolders?: LibraryFolderItem[];
}) {
  const confirm = useConfirm();
  const [assets, setAssets] = useState<LibraryAssetItem[]>(initialAssets);
  const [folders, setFolders] = useState<LibraryFolderItem[]>(initialFolders);
  const [scope, setScope] = useState<FolderScope>("all");
  const [expanded, setExpanded] = useState<Set<number>>(
    () => new Set(initialFolders.filter((f) => f.parentId === null).map((f) => f.id)),
  );
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDest, setBulkDest] = useState<string>("");
  const [dragAssetIds, setDragAssetIds] = useState<number[]>([]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Folder create / rename modal
  const [folderDialog, setFolderDialog] = useState<
    | { mode: "create"; parentId: number | null }
    | { mode: "rename"; folder: LibraryFolderItem }
    | null
  >(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderSaving, setFolderSaving] = useState(false);

  // Single-asset rename / move modal
  const [editAsset, setEditAsset] = useState<LibraryAssetItem | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editFolderId, setEditFolderId] = useState<string>("");
  const [editExcludeFromAi, setEditExcludeFromAi] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  const folderById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders],
  );

  const childrenByParent = useMemo(() => {
    const map = new Map<number | null, LibraryFolderItem[]>();
    for (const f of folders) {
      const key = f.parentId != null && folderById.has(f.parentId) ? f.parentId : null;
      const list = map.get(key) ?? [];
      list.push(f);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    }
    return map;
  }, [folders, folderById]);

  // Flat list of folders with depth & readable path for <select> dropdowns.
  const folderOptions = useMemo(() => {
    const out: Array<{ id: number; name: string; depth: number; path: string }> = [];
    function visit(parentId: number | null, depth: number, prefix: string) {
      for (const f of childrenByParent.get(parentId) ?? []) {
        const nextPath = prefix ? `${prefix} / ${f.name}` : f.name;
        out.push({ id: f.id, name: f.name, depth, path: nextPath });
        visit(f.id, depth + 1, nextPath);
      }
    }
    visit(null, 0, "");
    return out;
  }, [childrenByParent]);

  const folderPathById = useMemo(
    () => new Map(folderOptions.map((o) => [o.id, o.path])),
    [folderOptions],
  );

  // Recursive item count per folder (own items + descendant folders' items).
  const recursiveCountByFolder = useMemo(() => {
    const direct = new Map<number, number>();
    for (const a of assets) {
      if (a.folderId != null) {
        direct.set(a.folderId, (direct.get(a.folderId) ?? 0) + 1);
      }
    }
    const memo = new Map<number, number>();
    function countOf(id: number, seen = new Set<number>()): number {
      if (memo.has(id)) return memo.get(id)!;
      if (seen.has(id)) return 0;
      seen.add(id);
      let total = direct.get(id) ?? 0;
      for (const child of childrenByParent.get(id) ?? []) {
        total += countOf(child.id, seen);
      }
      memo.set(id, total);
      return total;
    }
    for (const f of folders) countOf(f.id);
    return memo;
  }, [assets, folders, childrenByParent]);

  const unfiledCount = useMemo(
    () => assets.filter((a) => a.folderId == null || !folderById.has(a.folderId)).length,
    [assets, folderById],
  );

  // Breadcrumb trail for the active folder.
  const breadcrumbs = useMemo(() => {
    if (typeof scope !== "number") return [];
    const trail: LibraryFolderItem[] = [];
    const seen = new Set<number>();
    let cur = folderById.get(scope);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      trail.unshift(cur);
      cur = cur.parentId != null ? folderById.get(cur.parentId) : undefined;
    }
    return trail;
  }, [scope, folderById]);

  // Visible child folder cards in the main pane.
  const visibleSubfolders = useMemo(() => {
    if (query.trim()) return [];
    if (typeof scope === "number") return childrenByParent.get(scope) ?? [];
    if (scope === "all") return childrenByParent.get(null) ?? [];
    return [];
  }, [scope, childrenByParent, query]);

  // Assets belonging to the active folder scope (when searching, search inside
  // the current folder + its subfolders, or across all media when in All).
  const scopedAssets = useMemo(() => {
    if (scope === "all") return assets;
    if (scope === "unfiled") {
      return assets.filter((a) => a.folderId == null || !folderById.has(a.folderId));
    }
    if (query.trim()) {
      // Searching inside a folder includes its nested subfolders too.
      const allowed = new Set<number>();
      function collect(id: number) {
        if (allowed.has(id)) return;
        allowed.add(id);
        for (const c of childrenByParent.get(id) ?? []) collect(c.id);
      }
      collect(scope);
      return assets.filter((a) => a.folderId != null && allowed.has(a.folderId));
    }
    return assets.filter((a) => a.folderId === scope);
  }, [assets, scope, folderById, childrenByParent, query]);

  const counts = useMemo(
    () => ({
      all: scopedAssets.length,
      image: scopedAssets.filter((a) => kindOf(a) === "image").length,
      video: scopedAssets.filter((a) => kindOf(a) === "video").length,
      file: scopedAssets.filter((a) => kindOf(a) === "file").length,
    }),
    [scopedAssets],
  );

  const shown = useMemo(() => {
    const byKind =
      filter === "all" ? scopedAssets : scopedAssets.filter((a) => kindOf(a) === filter);
    const q = query.trim().toLowerCase();
    if (!q) return byKind;
    return byKind.filter(
      (a) =>
        (a.label || "").toLowerCase().includes(q) ||
        a.originalName.toLowerCase().includes(q) ||
        (a.folderId != null && (folderPathById.get(a.folderId) || "").toLowerCase().includes(q)),
    );
  }, [scopedAssets, filter, query, folderPathById]);

  const activeFolder = typeof scope === "number" ? folderById.get(scope) ?? null : null;

  function openFolder(id: number) {
    setScope(id);
    setSelectedIds(new Set());
    // Auto-expand ancestor path in sidebar.
    setExpanded((prev) => {
      const next = new Set(prev);
      let cur = folderById.get(id);
      const seen = new Set<number>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        next.add(cur.id);
        cur = cur.parentId != null ? folderById.get(cur.parentId) : undefined;
      }
      return next;
    });
  }

  function toggleExpand(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllShown() {
    setSelectedIds(new Set(shown.map((a) => a.id)));
  }

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const all = Array.from(files);
    const targetFolderId = typeof scope === "number" ? scope : null;
    // Videos over 12 MB go through the resumable 8 MB chunked endpoint so they
    // never hit Next.js's 20 MB middleware body cap.
    const chunkedVideos = all.filter(
      (f) => videoTypeOf(f) !== null && f.size > 12 * 1024 * 1024,
    );
    const smallFiles = all.filter((f) => !chunkedVideos.includes(f));

    setUploading(true);
    const uploaded: LibraryAssetItem[] = [];
    try {
      if (smallFiles.length > 0) {
        const fd = new FormData();
        if (targetFolderId != null) {
          fd.set("folderId", String(targetFolderId));
        }
        for (const f of smallFiles) {
          const { width, height } = await readImageDimensions(f);
          fd.append("file", f);
          fd.append("width", width == null ? "" : String(width));
          fd.append("height", height == null ? "" : String(height));
        }
        const res = await fetch("/api/content-studio/image-library", {
          method: "POST",
          body: fd,
        }).then((r) => r.json());
        if (!res.ok) {
          toast.error(res.error ?? "Upload failed");
        } else if (Array.isArray(res.assets)) {
          uploaded.push(...res.assets);
        }
      }

      for (const vid of chunkedVideos) {
        const toastId = toast.loading(`Uploading ${vid.name} (0%)...`);
        try {
          const asset = await uploadVideoToLibrary(
            vid,
            (frac) => {
              toast.loading(`Uploading ${vid.name} (${Math.round(frac * 100)}%)...`, {
                id: toastId,
              });
            },
            targetFolderId,
          );
          toast.dismiss(toastId);
          uploaded.push(asset);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : `Failed to upload ${vid.name}`, {
            id: toastId,
          });
        }
      }

      if (uploaded.length > 0) {
        setAssets((prev) => [...uploaded, ...prev]);
        toast.success(
          activeFolder
            ? `Uploaded ${uploaded.length} file(s) to ${activeFolder.name}`
            : `Uploaded ${uploaded.length} file(s)`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function removeAsset(id: number) {
    if (
      !(await confirm({
        title: "Delete this file from your library?",
        body: "This can't be undone.",
        destructive: true,
      }))
    ) {
      return;
    }
    setBusyId(id);
    try {
      const res = await fetch(`/api/content-studio/image-library/${id}`, {
        method: "DELETE",
      }).then((r) => r.json());
      if (res.ok) {
        setAssets((prev) => prev.filter((a) => a.id !== id));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      } else {
        toast.error(res.error ?? "Delete failed");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  async function moveAssetsTo(ids: number[], targetFolderId: number | null) {
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await fetch("/api/content-studio/image-library/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetIds: ids, folderId: targetFolderId }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast.error(res.error ?? "Could not move items.");
        return;
      }
      const idSet = new Set(ids);
      setAssets((prev) =>
        prev.map((a) => (idSet.has(a.id) ? { ...a, folderId: targetFolderId } : a)),
      );
      setSelectedIds(new Set());
      const destLabel =
        targetFolderId == null
          ? "Unfiled"
          : folderPathById.get(targetFolderId) ?? "folder";
      toast.success(`Moved ${ids.length} item${ids.length === 1 ? "" : "s"} to ${destLabel}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Move failed");
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkDeleteSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (
      !(await confirm({
        title: `Delete ${ids.length} selected file${ids.length === 1 ? "" : "s"}?`,
        body: "This removes them from the studio library permanently and can't be undone.",
        destructive: true,
      }))
    ) {
      return;
    }
    setBulkBusy(true);
    const deleted = new Set<number>();
    try {
      for (const id of ids) {
        const res = await fetch(`/api/content-studio/image-library/${id}`, {
          method: "DELETE",
        }).then((r) => r.json());
        if (res.ok) deleted.add(id);
      }
      if (deleted.size > 0) {
        setAssets((prev) => prev.filter((a) => !deleted.has(a.id)));
        setSelectedIds(new Set());
        toast.success(`Deleted ${deleted.size} item${deleted.size === 1 ? "" : "s"}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk delete failed");
    } finally {
      setBulkBusy(false);
    }
  }

  function openCreateFolder(parentId: number | null) {
    setFolderNameInput("");
    setFolderDialog({ mode: "create", parentId });
  }

  function openRenameFolder(folder: LibraryFolderItem) {
    setFolderNameInput(folder.name);
    setFolderDialog({ mode: "rename", folder });
  }

  async function saveFolderDialog(e: React.FormEvent) {
    e.preventDefault();
    if (!folderDialog) return;
    const trimmed = folderNameInput.trim();
    if (!trimmed) return;
    setFolderSaving(true);
    try {
      if (folderDialog.mode === "create") {
        const res = await fetch("/api/content-studio/image-library/folders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed, parentId: folderDialog.parentId }),
        }).then((r) => r.json());
        if (!res.ok) {
          toast.error(res.error ?? "Could not create folder.");
          return;
        }
        const created: LibraryFolderItem = res.folder;
        setFolders((prev) => [...prev, created]);
        if (folderDialog.parentId != null) {
          setExpanded((prev) => new Set([...prev, folderDialog.parentId!]));
        }
        setFolderDialog(null);
        toast.success(`Created folder "${created.name}"`);
      } else {
        const res = await fetch(
          `/api/content-studio/image-library/folders/${folderDialog.folder.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: trimmed }),
          },
        ).then((r) => r.json());
        if (!res.ok) {
          toast.error(res.error ?? "Could not rename folder.");
          return;
        }
        const updated: LibraryFolderItem = res.folder;
        setFolders((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
        setFolderDialog(null);
        toast.success(`Renamed folder to "${updated.name}"`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Folder save failed");
    } finally {
      setFolderSaving(false);
    }
  }

  async function removeFolder(folder: LibraryFolderItem) {
    const parentName =
      folder.parentId != null ? folderById.get(folder.parentId)?.name ?? "parent folder" : "Unfiled";
    if (
      !(await confirm({
        title: `Delete folder "${folder.name}"?`,
        body: `Your media files will NOT be deleted — any items or subfolders inside will move up to ${parentName}.`,
        destructive: true,
      }))
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/content-studio/image-library/folders/${folder.id}`, {
        method: "DELETE",
      }).then((r) => r.json());
      if (!res.ok) {
        toast.error(res.error ?? "Could not delete folder.");
        return;
      }
      const nextParent: number | null = res.promotedToParentId ?? null;
      setFolders((prev) =>
        prev
          .filter((f) => f.id !== folder.id)
          .map((f) => (f.parentId === folder.id ? { ...f, parentId: nextParent } : f)),
      );
      setAssets((prev) =>
        prev.map((a) => (a.folderId === folder.id ? { ...a, folderId: nextParent } : a)),
      );
      if (scope === folder.id) {
        setScope(nextParent ?? "all");
      }
      toast.success(`Deleted folder "${folder.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete folder failed");
    }
  }

  function openEditAssetModal(asset: LibraryAssetItem) {
    setEditAsset(asset);
    setEditLabel(asset.label ?? "");
    setEditFolderId(asset.folderId != null ? String(asset.folderId) : "");
    setEditExcludeFromAi(Boolean(asset.excludeFromAi));
  }

  async function toggleExcludeFromAi(asset: LibraryAssetItem) {
    const next = !asset.excludeFromAi;
    setBusyId(asset.id);
    try {
      const res = await fetch(`/api/content-studio/image-library/${asset.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excludeFromAi: next }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast.error(res.error ?? "Could not update AI visibility.");
        return;
      }
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? res.asset : a)));
      toast.success(next ? "Hidden from AI auto-selection" : "Visible to AI again");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function saveEditAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!editAsset) return;
    setEditSaving(true);
    try {
      const nextFolderId = editFolderId ? Number(editFolderId) : null;
      const res = await fetch(`/api/content-studio/image-library/${editAsset.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: editLabel.trim() || null,
          folderId: nextFolderId,
          excludeFromAi: editExcludeFromAi,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast.error(res.error ?? "Could not update item.");
        return;
      }
      setAssets((prev) => prev.map((a) => (a.id === editAsset.id ? res.asset : a)));
      setEditAsset(null);
      toast.success("Updated library item");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setEditSaving(false);
    }
  }

  // Drag-and-drop helpers so users can drag any media tile (or multi-selection)
  // onto any folder in the sidebar or subfolder grid.
  function startDragAsset(assetId: number) {
    const ids = selectedIds.has(assetId) ? Array.from(selectedIds) : [assetId];
    setDragAssetIds(ids);
  }

  function endDrag() {
    setDragAssetIds([]);
    setDropTarget(null);
  }

  function handleDropOn(targetKey: string, folderId: number | null) {
    setDropTarget(null);
    const ids = dragAssetIds;
    setDragAssetIds([]);
    if (ids.length === 0) return;
    void moveAssetsTo(ids, folderId);
  }

  const tab = (key: Filter, label: string) => (
    <button
      key={key}
      type="button"
      onClick={() => setFilter(key)}
      style={{
        padding: "6px 11px",
        borderRadius: 8,
        border: "1px solid var(--hairline)",
        background: filter === key ? "var(--surface-2)" : "transparent",
        color: filter === key ? "var(--text-primary)" : "var(--text-secondary)",
        fontSize: 13.5,
        cursor: "pointer",
        fontFamily: "inherit",
      }}
    >
      {label}{" "}
      {counts[key] > 0 && (
        <span style={{ color: "var(--text-tertiary)" }}>({counts[key]})</span>
      )}
    </button>
  );

  function renderFolderNodes(parentId: number | null, depth: number) {
    const list = childrenByParent.get(parentId) ?? [];
    return list.map((folder) => {
      const children = childrenByParent.get(folder.id) ?? [];
      const hasChildren = children.length > 0;
      const isExpanded = expanded.has(folder.id);
      const isActive = scope === folder.id;
      const count = recursiveCountByFolder.get(folder.id) ?? 0;
      const targetKey = `folder-${folder.id}`;
      const isDragOver = dropTarget === targetKey;

      return (
        <div key={folder.id}>
          <div
            onDragOver={(e) => {
              if (dragAssetIds.length === 0) return;
              e.preventDefault();
              setDropTarget(targetKey);
            }}
            onDragLeave={() => {
              if (dropTarget === targetKey) setDropTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOn(targetKey, folder.id);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "5px 6px",
              paddingLeft: 6 + depth * 14,
              borderRadius: 8,
              border: isDragOver
                ? "1px dashed var(--accent)"
                : "1px solid transparent",
              background: isDragOver
                ? "var(--surface-2)"
                : isActive
                  ? "var(--surface-2)"
                  : "transparent",
              color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
              fontSize: 14,
            }}
          >
            <button
              type="button"
              onClick={() => hasChildren && toggleExpand(folder.id)}
              aria-label={hasChildren ? (isExpanded ? "Collapse" : "Expand") : undefined}
              style={{
                width: 16,
                height: 16,
                border: "none",
                background: "transparent",
                color: "var(--text-tertiary)",
                padding: 0,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: hasChildren ? "pointer" : "default",
                visibility: hasChildren ? "visible" : "hidden",
                flexShrink: 0,
              }}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            <button
              type="button"
              onClick={() => openFolder(folder.id)}
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 7,
                border: "none",
                background: "transparent",
                color: "inherit",
                padding: "2px 0",
                cursor: "pointer",
                textAlign: "left",
                fontFamily: "inherit",
                fontSize: 14,
              }}
            >
              {isActive ? (
                <FolderOpen size={14} style={{ flexShrink: 0, color: "var(--accent-ink)" }} />
              ) : (
                <Folder size={14} style={{ flexShrink: 0, color: "var(--text-tertiary)" }} />
              )}
              <span
                title={folder.name}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontWeight: isActive ? 500 : 400,
                }}
              >
                {folder.name}
              </span>
              <span
                style={{
                  fontSize: 12,
                  color: "var(--text-tertiary)",
                  fontFamily: "var(--font-mono), ui-monospace, monospace",
                }}
              >
                {count}
              </span>
            </button>

            {isActive && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <Tooltip label="New subfolder">
                  <button
                    type="button"
                    aria-label="New subfolder"
                    onClick={() => openCreateFolder(folder.id)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--text-tertiary)",
                      padding: 3,
                      cursor: "pointer",
                      display: "grid",
                      placeItems: "center",
                    }}
                  >
                    <FolderPlus size={12} />
                  </button>
                </Tooltip>
                <Tooltip label="Rename folder">
                  <button
                    type="button"
                    aria-label="Rename folder"
                    onClick={() => openRenameFolder(folder)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--text-tertiary)",
                      padding: 3,
                      cursor: "pointer",
                      display: "grid",
                      placeItems: "center",
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                </Tooltip>
                <Tooltip label="Delete folder">
                  <button
                    type="button"
                    aria-label="Delete folder"
                    onClick={() => removeFolder(folder)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--text-tertiary)",
                      padding: 3,
                      cursor: "pointer",
                      display: "grid",
                      placeItems: "center",
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </Tooltip>
              </div>
            )}
          </div>

          {hasChildren && isExpanded && renderFolderNodes(folder.id, depth + 1)}
        </div>
      );
    });
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(220px, 250px) minmax(0, 1fr)",
        gap: 20,
        alignItems: "start",
      }}
    >
      {/* Left folder tree sidebar */}
      <aside
        style={{
          border: "1px solid var(--hairline)",
          borderRadius: 12,
          background: "var(--surface-1)",
          padding: 12,
          display: "grid",
          gap: 10,
          position: "sticky",
          top: 16,
        }}
      >
        <div style={{ display: "grid", gap: 2 }}>
          <button
            type="button"
            onClick={() => {
              setScope("all");
              setSelectedIds(new Set());
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "7px 8px",
              borderRadius: 8,
              border: "none",
              background: scope === "all" ? "var(--surface-2)" : "transparent",
              color: scope === "all" ? "var(--text-primary)" : "var(--text-secondary)",
              fontSize: 14,
              fontWeight: scope === "all" ? 500 : 400,
              cursor: "pointer",
              textAlign: "left",
              fontFamily: "inherit",
            }}
          >
            <Layers size={14} style={{ color: "var(--text-tertiary)" }} />
            <span style={{ flex: 1 }}>All media</span>
            <span
              style={{
                fontSize: 12,
                color: "var(--text-tertiary)",
                fontFamily: "var(--font-mono), ui-monospace, monospace",
              }}
            >
              {assets.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope("unfiled");
              setSelectedIds(new Set());
            }}
            onDragOver={(e) => {
              if (dragAssetIds.length === 0) return;
              e.preventDefault();
              setDropTarget("unfiled");
            }}
            onDragLeave={() => {
              if (dropTarget === "unfiled") setDropTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOn("unfiled", null);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "7px 8px",
              borderRadius: 8,
              border:
                dropTarget === "unfiled"
                  ? "1px dashed var(--accent)"
                  : "1px solid transparent",
              background:
                dropTarget === "unfiled" || scope === "unfiled"
                  ? "var(--surface-2)"
                  : "transparent",
              color: scope === "unfiled" ? "var(--text-primary)" : "var(--text-secondary)",
              fontSize: 14,
              fontWeight: scope === "unfiled" ? 500 : 400,
              cursor: "pointer",
              textAlign: "left",
              fontFamily: "inherit",
            }}
          >
            <FolderInput size={14} style={{ color: "var(--text-tertiary)" }} />
            <span style={{ flex: 1 }}>Unfiled</span>
            <span
              style={{
                fontSize: 12,
                color: "var(--text-tertiary)",
                fontFamily: "var(--font-mono), ui-monospace, monospace",
              }}
            >
              {unfiledCount}
            </span>
          </button>
        </div>

        <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 10, display: "grid", gap: 6 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 4px",
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "var(--text-tertiary)",
              }}
            >
              Folders
            </span>
            <button
              type="button"
              onClick={() => openCreateFolder(null)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                border: "none",
                background: "transparent",
                color: "var(--accent-ink)",
                fontSize: 12.5,
                cursor: "pointer",
                padding: "2px 4px",
                fontFamily: "inherit",
              }}
            >
              <FolderPlus size={12} />
              New
            </button>
          </div>

          {folders.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--text-tertiary)", padding: "6px 6px", lineHeight: 1.45 }}>
              No folders yet. Create folders to group B-roll, photos, and ads.
            </div>
          ) : (
            <div style={{ display: "grid", gap: 2, maxHeight: "62vh", overflowY: "auto" }}>
              {renderFolderNodes(null, 0)}
            </div>
          )}

          {folders.length > 0 && (
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", padding: "4px 6px 0", lineHeight: 1.4 }}>
              Tip: drag any file onto a folder to move it, or select multiple files to move in bulk.
            </div>
          )}
        </div>
      </aside>

      {/* Main media workspace */}
      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        {/* Breadcrumb bar when inside a folder */}
        {activeFolder && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              padding: "8px 12px",
              borderRadius: 10,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 14 }}>
              <button
                type="button"
                onClick={() => {
                  setScope("all");
                  setSelectedIds(new Set());
                }}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--text-tertiary)",
                  padding: 0,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 14,
                }}
              >
                Library
              </button>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.id} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <ChevronRight size={13} style={{ color: "var(--text-tertiary)" }} />
                  <button
                    type="button"
                    onClick={() => openFolder(crumb.id)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color:
                        idx === breadcrumbs.length - 1
                          ? "var(--text-primary)"
                          : "var(--text-secondary)",
                      fontWeight: idx === breadcrumbs.length - 1 ? 500 : 400,
                      padding: 0,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: 14,
                    }}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => openCreateFolder(activeFolder.id)}
              >
                <FolderPlus size={13} />
                New subfolder
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => openRenameFolder(activeFolder)}
              >
                <Pencil size={13} />
                Rename
              </Button>
            </div>
          </div>
        )}

        {/* Filters, Search & Upload toolbar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          {tab("all", "All")}
          {tab("image", "Images")}
          {tab("video", "Videos")}
          {tab("file", "Files")}

          {assets.length > 8 && (
            <div style={{ position: "relative", minWidth: 180, flex: "0 1 240px" }}>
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
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={activeFolder ? `Search in ${activeFolder.name}...` : "Search library..."}
                style={{ padding: "6px 10px 6px 30px", fontSize: 14 }}
              />
            </div>
          )}

          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
            {shown.length > 0 && selectedIds.size === 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={selectAllShown}>
                Select all ({shown.length})
              </Button>
            )}
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf,text/plain,text/csv,text/markdown,application/json,.docx,.xlsx,.pptx"
              multiple
              hidden
              onChange={(e) => upload(e.target.files)}
            />
            <Button onClick={() => inputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
              {uploading
                ? "Uploading..."
                : activeFolder
                  ? `Upload to ${activeFolder.name}`
                  : "Upload"}
            </Button>
          </div>
        </div>

        {/* Bulk selection action bar */}
        {selectedIds.size > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid var(--accent)",
              background: "var(--surface-2)",
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>
              {selectedIds.size} selected
            </span>
            <button
              type="button"
              onClick={selectAllShown}
              style={{
                border: "none",
                background: "transparent",
                color: "var(--text-secondary)",
                fontSize: 13,
                cursor: "pointer",
                padding: 0,
                fontFamily: "inherit",
              }}
            >
              Select all shown ({shown.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              style={{
                border: "none",
                background: "transparent",
                color: "var(--text-tertiary)",
                fontSize: 13,
                cursor: "pointer",
                padding: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontFamily: "inherit",
              }}
            >
              <X size={12} />
              Clear
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <select
                value={bulkDest}
                onChange={(e) => setBulkDest(e.target.value)}
                aria-label="Move selected items to folder"
                style={{
                  background: "var(--bg)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--hairline-strong)",
                  borderRadius: 8,
                  padding: "6px 10px",
                  fontSize: 13.5,
                  fontFamily: "inherit",
                }}
              >
                <option value="">Unfiled (root)</option>
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={String(opt.id)}>
                    {opt.path}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                disabled={bulkBusy}
                onClick={() =>
                  moveAssetsTo(
                    Array.from(selectedIds),
                    bulkDest ? Number(bulkDest) : null,
                  )
                }
              >
                <FolderInput size={13} />
                {bulkBusy ? "Moving..." : "Move"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={bulkBusy}
                onClick={bulkDeleteSelected}
                style={{ color: "#ef4444" }}
              >
                <Trash2 size={13} />
                Delete
              </Button>
            </div>
          </div>
        )}

        {/* Subfolder cards grid */}
        {visibleSubfolders.length > 0 && (
          <div style={{ display: "grid", gap: 8 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "var(--text-tertiary)",
              }}
            >
              {activeFolder ? "Subfolders" : "Folders"}
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
                gap: 10,
              }}
            >
              {visibleSubfolders.map((folder) => {
                const count = recursiveCountByFolder.get(folder.id) ?? 0;
                const targetKey = `card-folder-${folder.id}`;
                const isDragOver = dropTarget === targetKey;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => openFolder(folder.id)}
                    onDragOver={(e) => {
                      if (dragAssetIds.length === 0) return;
                      e.preventDefault();
                      setDropTarget(targetKey);
                    }}
                    onDragLeave={() => {
                      if (dropTarget === targetKey) setDropTarget(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOn(targetKey, folder.id);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "11px 12px",
                      borderRadius: 10,
                      border: isDragOver
                        ? "1.5px dashed var(--accent)"
                        : "1px solid var(--hairline)",
                      background: isDragOver ? "var(--surface-2)" : "var(--surface-1)",
                      cursor: "pointer",
                      textAlign: "left",
                      fontFamily: "inherit",
                      transition: "border-color 0.14s var(--ease), background 0.14s var(--ease)",
                    }}
                  >
                    <Folder size={18} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        title={folder.name}
                        style={{
                          fontSize: 14,
                          fontWeight: 500,
                          color: "var(--text-primary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {folder.name}
                      </div>
                      <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                        {count} item{count === 1 ? "" : "s"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Media asset cards grid */}
        {shown.length === 0 ? (
          <div
            style={{
              border: "1px dashed var(--hairline)",
              borderRadius: 12,
              padding: "48px 24px",
              textAlign: "center",
              color: "var(--text-tertiary)",
            }}
          >
            <Upload size={26} strokeWidth={1.4} style={{ marginBottom: 10, opacity: 0.6 }} />
            <div style={{ color: "var(--text-secondary)", fontWeight: 500 }}>
              {query.trim()
                ? `No matches for "${query}"`
                : activeFolder
                  ? visibleSubfolders.length > 0
                    ? `No loose files in ${activeFolder.name}`
                    : `${activeFolder.name} is empty`
                  : scope === "unfiled"
                    ? "Everything is filed into folders"
                    : "Nothing here yet"}
            </div>
            <div style={{ fontSize: 14, marginTop: 4 }}>
              {query.trim()
                ? "Try another search term or switch folder."
                : "Upload images, videos, or documents here, or drag files into this folder."}
            </div>
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              gap: 14,
            }}
          >
            {shown.map((a) => {
              const kind = kindOf(a);
              const isVideo = kind === "video";
              const isFile = kind === "file";
              const isSelected = selectedIds.has(a.id);
              const folderLabel =
                scope === "all" && a.folderId != null
                  ? folderPathById.get(a.folderId) ?? null
                  : null;

              return (
                <div
                  key={a.id}
                  draggable
                  onDragStart={() => startDragAsset(a.id)}
                  onDragEnd={endDrag}
                  style={{
                    border: isSelected
                      ? "1.5px solid var(--accent)"
                      : "1px solid var(--hairline)",
                    borderRadius: 10,
                    overflow: "hidden",
                    background: isSelected ? "var(--surface-2)" : "var(--surface-1)",
                  }}
                >
                  <div
                    style={{
                      position: "relative",
                      aspectRatio: "4 / 3",
                      background: "var(--surface-2)",
                    }}
                  >
                    {isFile ? (
                      <a
                        href={fileUrl(a.filename)}
                        download
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 6,
                          width: "100%",
                          height: "100%",
                          color: "var(--text-secondary)",
                          textDecoration: "none",
                        }}
                      >
                        <FileText size={26} strokeWidth={1.5} />
                        <span
                          style={{
                            fontFamily: "var(--font-mono), ui-monospace, monospace",
                            fontSize: 13,
                            letterSpacing: ".06em",
                            textTransform: "uppercase",
                          }}
                        >
                          {(a.originalName.split(".").pop() || "file").slice(0, 5)}
                        </span>
                      </a>
                    ) : isVideo ? (
                      <LazyVideoTile src={fileUrl(a.filename)} />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={fileUrl(a.filename)}
                        alt={a.label || a.originalName}
                        loading="lazy"
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                      />
                    )}

                    <span
                      style={{
                        position: "absolute",
                        top: 8,
                        left: 8,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        padding: "3px 7px",
                        borderRadius: 6,
                        background: "rgba(0,0,0,.6)",
                        color: "#fff",
                        fontSize: 11.5,
                        textTransform: "uppercase",
                        letterSpacing: ".06em",
                      }}
                    >
                      {isFile ? (
                        <FileText size={10} />
                      ) : isVideo ? (
                        <Film size={10} />
                      ) : (
                        <ImageIcon size={10} />
                      )}
                      {isFile ? "File" : isVideo ? "Video" : "Image"}
                    </span>
                    {!isFile && a.excludeFromAi && (
                      <span
                        style={{
                          position: "absolute",
                          bottom: 8,
                          left: 8,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background: "rgba(180,50,40,0.86)",
                          color: "#fff",
                          fontSize: 11,
                          fontWeight: 600,
                          letterSpacing: ".04em",
                        }}
                      >
                        <EyeOff size={10} />
                        Hidden from AI
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleSelect(a.id)}
                      aria-label={isSelected ? "Deselect item" : "Select item"}
                      aria-pressed={isSelected}
                      style={{
                        position: "absolute",
                        top: 8,
                        right: 8,
                        width: 22,
                        height: 22,
                        borderRadius: 999,
                        border: isSelected
                          ? "1px solid var(--accent)"
                          : "1px solid rgba(255,255,255,0.45)",
                        background: isSelected ? "var(--accent)" : "rgba(0,0,0,0.45)",
                        color: isSelected ? "var(--accent-contrast, #fff)" : "transparent",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <Check size={12} strokeWidth={2.5} />
                    </button>
                  </div>

                  <div style={{ padding: "8px 10px", display: "grid", gap: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <div
                        style={{
                          flex: 1,
                          minWidth: 0,
                          fontSize: 13,
                          color: "var(--text-primary)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={a.label || a.originalName}
                      >
                        {a.label || a.originalName}
                      </div>
                      {!isFile && (
                        <Tooltip
                          label={
                            a.excludeFromAi
                              ? "Allow AI to pick this media"
                              : "Hide from AI auto-selection"
                          }
                        >
                          <button
                            type="button"
                            onClick={() => toggleExcludeFromAi(a)}
                            disabled={busyId === a.id}
                            aria-label={
                              a.excludeFromAi
                                ? "Allow AI to pick this media"
                                : "Hide from AI auto-selection"
                            }
                            style={{
                              border: "none",
                              background: "transparent",
                              color: a.excludeFromAi ? "#ef4444" : "var(--text-tertiary)",
                              cursor: "pointer",
                              padding: 3,
                              display: "grid",
                              placeItems: "center",
                            }}
                          >
                            {a.excludeFromAi ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        </Tooltip>
                      )}
                      <Tooltip label="Rename or move">
                        <button
                          type="button"
                          onClick={() => openEditAssetModal(a)}
                          aria-label="Rename or move"
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "var(--text-tertiary)",
                            cursor: "pointer",
                            padding: 3,
                            display: "grid",
                            placeItems: "center",
                          }}
                        >
                          <FolderInput size={13} />
                        </button>
                      </Tooltip>
                      <Tooltip label="Delete">
                        <button
                          type="button"
                          onClick={() => removeAsset(a.id)}
                          disabled={busyId === a.id}
                          aria-label="Delete"
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "var(--text-tertiary)",
                            cursor: "pointer",
                            padding: 3,
                            display: "grid",
                            placeItems: "center",
                          }}
                        >
                          {busyId === a.id ? (
                            <Loader2 size={13} className="spin" />
                          ) : (
                            <Trash2 size={13} />
                          )}
                        </button>
                      </Tooltip>
                    </div>

                    {folderLabel && (
                      <button
                        type="button"
                        onClick={() => a.folderId != null && openFolder(a.folderId)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          border: "none",
                          background: "transparent",
                          padding: 0,
                          fontSize: 12,
                          color: "var(--text-tertiary)",
                          cursor: "pointer",
                          textAlign: "left",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontFamily: "inherit",
                        }}
                        title={folderLabel}
                      >
                        <Folder size={10} style={{ flexShrink: 0 }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {folderLabel}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Rename Folder Dialog */}
      <Dialog open={folderDialog !== null} onOpenChange={(o) => !o && setFolderDialog(null)}>
        <DialogContent
          title={
            folderDialog?.mode === "rename"
              ? "Rename folder"
              : folderDialog?.parentId != null
                ? `New subfolder in ${folderById.get(folderDialog.parentId)?.name ?? "folder"}`
                : "New folder"
          }
          description="Folders organise photos, B-roll clips, and files across Content Studio and the video editor."
          width={420}
        >
          <form onSubmit={saveFolderDialog} style={{ display: "grid", gap: 14 }}>
            <Input
              autoFocus
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder="e.g. B-roll, HBOT, Christmas Ads, Team Photos"
              maxLength={80}
              required
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setFolderDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={folderSaving || !folderNameInput.trim()}>
                {folderSaving
                  ? "Saving..."
                  : folderDialog?.mode === "rename"
                    ? "Save name"
                    : "Create folder"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Asset (Rename label / Move folder) Dialog */}
      <Dialog open={editAsset !== null} onOpenChange={(o) => !o && setEditAsset(null)}>
        <DialogContent
          title="Organise library item"
          description={editAsset?.originalName ?? ""}
          width={440}
        >
          <form onSubmit={saveEditAsset} style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "grid", gap: 6 }}>
              <label style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>
                Display label
              </label>
              <Input
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                placeholder={editAsset?.originalName ?? "Label"}
                maxLength={120}
              />
            </div>

            <div style={{ display: "grid", gap: 6 }}>
              <label style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>
                Folder
              </label>
              <select
                value={editFolderId}
                onChange={(e) => setEditFolderId(e.target.value)}
                style={{
                  width: "100%",
                  background: "var(--field-bg)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--field-border)",
                  borderRadius: "var(--radius-field)",
                  padding: "11px 14px",
                  fontSize: 15,
                  fontFamily: "inherit",
                }}
              >
                <option value="">Unfiled (root)</option>
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={String(opt.id)}>
                    {opt.path}
                  </option>
                ))}
              </select>
            </div>

            {editAsset && (editAsset.kind === "image" || editAsset.kind === "video") && (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 14,
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input
                  type="checkbox"
                  checked={editExcludeFromAi}
                  onChange={(e) => setEditExcludeFromAi(e.target.checked)}
                />
                <span>Exclude from AI post &amp; reel auto-selection (you can still pick it manually)</span>
              </label>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setEditAsset(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={editSaving}>
                {editSaving ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

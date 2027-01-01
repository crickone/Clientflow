"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Megaphone,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useConfirm } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import type { ImageLibraryAsset } from "@/lib/db/schema";
import type { BrandLabels } from "@/lib/image/paintSlide";
import type {
  ContentItem,
  ContentKind,
  ContentStatusBucket,
  ContentTone,
} from "@/lib/content-studio/recentWork";
import type { DesignSystem } from "@/lib/design/parse";

import { LazyMount } from "./LazyMount";
import { SlideCanvas, useCanvasFonts, useLogoImage } from "./SlideCanvas";
import "./content-studio.css";

interface Props {
  initialItems: ContentItem[];
  /** Only assets referenced by visible carousel cover slides. */
  library: ImageLibraryAsset[];
  brand?: BrandLabels;
  defaultHeadingFontId: string;
  defaultBodyFontId: string;
  logoUrl: string | null;
  designSystem?: DesignSystem | null;
  initialFilter?: KindFilter;
}

type KindFilter = "all" | ContentKind;
type StatusFilter = "all" | ContentStatusBucket;
type SortMode = "newest" | "oldest" | "title";
type ViewMode = "grid" | "list";
type TableSortKey = "title" | "kind" | "status" | "updated";

const PAGE_SIZE = 24;
const VIEW_STORAGE_KEY = "adonis.content-studio.view";

const KIND_META: Record<ContentKind, { Icon: LucideIcon; label: string }> = {
  video: { Icon: Video, label: "Reel" },
  image: { Icon: Layers, label: "Carousel" },
  blog: { Icon: FileText, label: "Blog" },
  ad: { Icon: Megaphone, label: "Ad" },
};

const CREATE_OPTIONS = [
  {
    href: "/content-studio/videos/new",
    Icon: Video,
    title: "Video / Reel",
    sub: "Suggest ideas from your library or upload a clip",
  },
  {
    href: "/content-studio/images/new",
    Icon: ImageIcon,
    title: "Carousel / Image",
    sub: "Pick a template or build a multi-slide post",
  },
  {
    href: "/content-studio/blogs/new",
    Icon: FileText,
    title: "Blog post",
    sub: "Draft an SEO article from a prompt or video",
  },
  {
    href: "/content-studio/ads/new",
    Icon: Megaphone,
    title: "Ad creative",
    sub: "Image or video ad with three test versions",
  },
] as const;

const STATUS_FILTERS: Array<{ key: ContentStatusBucket; label: string }> = [
  { key: "draft", label: "Draft" },
  { key: "ready", label: "Ready" },
  { key: "scheduled", label: "Scheduled" },
  { key: "published", label: "Published" },
  { key: "working", label: "In progress" },
  { key: "failed", label: "Failed" },
];

const SORT_LABELS: Record<SortMode, string> = {
  newest: "Newest",
  oldest: "Oldest",
  title: "Title A-Z",
};

const TONE_COLOR: Record<ContentTone, string> = {
  neutral: "var(--text-tertiary)",
  info: "var(--info)",
  success: "var(--success)",
  warning: "var(--warning)",
  danger: "var(--danger)",
};

function itemKey(item: Pick<ContentItem, "kind" | "id">): string {
  return `${item.kind}:${item.id}`;
}

function updatedMs(item: ContentItem): number {
  return new Date(item.updatedAt).getTime();
}

function relTime(d: Date | string): string {
  const date = new Date(d);
  const diff = Date.now() - date.getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day === 1) return "Yesterday";
  if (day < 7) return `${day}d ago`;
  return date.toLocaleDateString("en-IE", { day: "2-digit", month: "short" });
}

function KindIcon({ kind, size = 13 }: { kind: ContentKind; size?: number }) {
  const { Icon, label } = KIND_META[kind];
  return <Icon size={size} strokeWidth={1.8} aria-label={label} />;
}

function StatusDot({ tone }: { tone: ContentTone }) {
  return (
    <i
      className={tone === "info" ? "badge-dot-pulse" : undefined}
      style={{
        width: 6,
        height: 6,
        borderRadius: "50%",
        background: TONE_COLOR[tone],
        flexShrink: 0,
      }}
    />
  );
}

function CardThumbnail({
  item,
  library,
  brand,
  defaultHeadingFontId,
  defaultBodyFontId,
  fontsReady,
  logo,
  system,
  hovered,
}: {
  item: ContentItem;
  library: ImageLibraryAsset[];
  brand?: BrandLabels;
  defaultHeadingFontId: string;
  defaultBodyFontId: string;
  fontsReady: boolean;
  logo: HTMLImageElement | null;
  system: DesignSystem | null;
  hovered: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);

  const hasVideo = (item.kind === "video" || item.kind === "ad") && Boolean(item.videoPosterUrl);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !hasVideo) return;
    if (hovered) {
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => setPlaying(true)).catch(() => setPlaying(false));
      } else {
        setPlaying(true);
      }
    } else {
      el.pause();
      if (el.readyState >= 1) {
        try {
          el.currentTime = 0.5;
        } catch {
          /* ignore seek errors */
        }
      }
      setPlaying(false);
    }
  }, [hovered, hasVideo]);

  // 4:5 posts & blog covers fill the 4:5 stage cleanly; 1:1 & 9:16 use contain so text is never sliced off.
  const stageFit: "cover" | "contain" =
    item.kind === "blog" || item.aspectRatio === "4:5" ? "cover" : "contain";

  if (item.kind === "image" && item.firstSlide) {
    return (
      <div className="csh-stage" data-fit={stageFit}>
        <LazyMount placeholder={<div style={{ width: "100%", height: "100%", background: "var(--surface-2)" }} />}>
          <SlideCanvas
            slide={item.firstSlide}
            slideIdx={0}
            total={item.slideCount ?? 1}
            library={library}
            fontsReady={fontsReady}
            defaultHeadingFontId={defaultHeadingFontId}
            defaultBodyFontId={defaultBodyFontId}
            brand={brand}
            logo={logo}
            system={system}
          />
        </LazyMount>
      </div>
    );
  }

  if (hasVideo && item.videoPosterUrl) {
    return (
      <div className="csh-stage" data-fit="contain">
        <video
          ref={videoRef}
          src={`${item.videoPosterUrl}#t=0.5`}
          preload="metadata"
          muted
          loop
          playsInline
        />
        <div className="csh-play" data-playing={playing}>
          <span>
            <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
          </span>
        </div>
      </div>
    );
  }

  if (item.kind === "ad" && item.imageUrl) {
    return (
      <div className="csh-stage" data-fit="cover">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.imageUrl} alt="" />
      </div>
    );
  }

  if (item.kind === "blog" && item.coverImageUrl) {
    return (
      <div className="csh-stage" data-fit="cover">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.coverImageUrl} alt="" />
      </div>
    );
  }

  return (
    <div className="csh-stage" data-fit="contain">
      <div className="csh-ph">
        <span className="csh-ph-badge">
          <KindIcon kind={item.kind} size={13} />
          {KIND_META[item.kind].label}
        </span>
        <div className="csh-ph-t">{item.title}</div>
      </div>
    </div>
  );
}

function ListMiniThumb({ item }: { item: ContentItem }) {
  if (item.kind === "ad" && item.imageUrl) {
    return (
      <span className="csh-list-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.imageUrl} alt="" />
      </span>
    );
  }
  if (item.kind === "blog" && item.coverImageUrl) {
    return (
      <span className="csh-list-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.coverImageUrl} alt="" />
      </span>
    );
  }
  if ((item.kind === "video" || item.kind === "ad") && item.videoPosterUrl) {
    return (
      <span className="csh-list-thumb">
        <video src={`${item.videoPosterUrl}#t=0.5`} preload="metadata" muted playsInline />
      </span>
    );
  }
  return (
    <span className="csh-list-thumb">
      <KindIcon kind={item.kind} size={14} />
    </span>
  );
}

function StudioGridCard({
  item,
  library,
  brand,
  defaultHeadingFontId,
  defaultBodyFontId,
  fontsReady,
  logo,
  system,
  selected,
  anySelected,
  menuOpen,
  onToggleSelect,
  onOpenMenu,
}: {
  item: ContentItem;
  library: ImageLibraryAsset[];
  brand?: BrandLabels;
  defaultHeadingFontId: string;
  defaultBodyFontId: string;
  fontsReady: boolean;
  logo: HTMLImageElement | null;
  system: DesignSystem | null;
  selected: boolean;
  anySelected: boolean;
  menuOpen: boolean;
  onToggleSelect: (e: React.MouseEvent) => void;
  onOpenMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <article
      className="csh-card"
      data-selected={selected}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="csh-card-top">
        <button
          type="button"
          className="csh-select-btn"
          data-checked={selected}
          data-visible={anySelected || selected}
          aria-label={selected ? `Deselect ${item.title}` : `Select ${item.title}`}
          aria-pressed={selected}
          onClick={onToggleSelect}
        >
          {selected && <Check size={13} strokeWidth={2.5} />}
        </button>

        <div className="csh-card-top-right">
          <span className="csh-status-pill">
            <StatusDot tone={item.status.tone} />
            {item.status.label}
          </span>
          <button
            type="button"
            className="csh-more-btn"
            data-csh-menu-trigger="true"
            data-open={menuOpen}
            aria-label={`Actions for ${item.title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={onOpenMenu}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>

      <Link href={item.href} className="csh-card-link">
        <CardThumbnail
          item={item}
          library={library}
          brand={brand}
          defaultHeadingFontId={defaultHeadingFontId}
          defaultBodyFontId={defaultBodyFontId}
          fontsReady={fontsReady}
          logo={logo}
          system={system}
          hovered={hovered}
        />
        <div className="csh-card-foot">
          <h3 className="csh-card-title">{item.title}</h3>
          <div className="csh-card-meta">
            <KindIcon kind={item.kind} />
            <span className="csh-card-meta-t">{item.meta}</span>
            <span className="csh-card-time">{relTime(item.updatedAt)}</span>
          </div>
        </div>
      </Link>
    </article>
  );
}

export function ContentStudioHome({
  initialItems,
  library,
  brand,
  defaultHeadingFontId,
  defaultBodyFontId,
  logoUrl,
  designSystem = null,
  initialFilter = "all",
}: Props) {
  const confirm = useConfirm();
  const fontsReady = useCanvasFonts();
  const logo = useLogoImage(logoUrl);

  const [items, setItems] = useState<ContentItem[]>(initialItems);
  const [kindFilter, setKindFilter] = useState<KindFilter>(initialFilter);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [tableSort, setTableSort] = useState<{ key: TableSortKey; dir: "asc" | "desc" }>({
    key: "updated",
    dir: "desc",
  });
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Floating menus (+ New, Sort, Item actions)
  const [newMenuPos, setNewMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [sortMenuPos, setSortMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [itemMenu, setItemMenu] = useState<{
    item: ContentItem;
    left: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Rename modal
  const [renameTarget, setRenameTarget] = useState<ContentItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Persist grid/list preference
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "grid" || saved === "list") setViewMode(saved);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  function changeViewMode(next: ViewMode) {
    setViewMode(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  // Close floating menus on outside click, Escape, scroll, resize
  const anyMenuOpen = Boolean(newMenuPos || sortMenuPos || itemMenu);
  useEffect(() => {
    if (!anyMenuOpen) return;
    const closeAll = () => {
      setNewMenuPos(null);
      setSortMenuPos(null);
      setItemMenu(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target)) return;
      if (target?.closest("[data-csh-menu-trigger]")) return;
      closeAll();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    const onScrollOrResize = () => closeAll();
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [anyMenuOpen]);

  // Escape closes rename modal
  useEffect(() => {
    if (!renameTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRenameTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [renameTarget]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [kindFilter, statusFilter, query, sortMode]);

  const kindCounts = useMemo(() => {
    const c: Record<ContentKind, number> = { video: 0, image: 0, blog: 0, ad: 0 };
    for (const item of items) c[item.kind]++;
    return c;
  }, [items]);

  const kindScoped = useMemo(
    () => (kindFilter === "all" ? items : items.filter((i) => i.kind === kindFilter)),
    [items, kindFilter],
  );

  const statusCounts = useMemo(() => {
    const map: Record<ContentStatusBucket, number> = {
      draft: 0,
      ready: 0,
      scheduled: 0,
      published: 0,
      working: 0,
      failed: 0,
    };
    for (const i of kindScoped) map[i.status.bucket]++;
    return map;
  }, [kindScoped]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = kindScoped.filter((i) => {
      if (statusFilter !== "all" && i.status.bucket !== statusFilter) return false;
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        i.meta.toLowerCase().includes(q) ||
        i.status.label.toLowerCase().includes(q) ||
        KIND_META[i.kind].label.toLowerCase().includes(q)
      );
    });

    if (viewMode === "list") {
      return [...list].sort((a, b) => {
        let cmp = 0;
        switch (tableSort.key) {
          case "title":
            cmp = a.title.localeCompare(b.title);
            break;
          case "kind":
            cmp = KIND_META[a.kind].label.localeCompare(KIND_META[b.kind].label);
            break;
          case "status":
            cmp = a.status.label.localeCompare(b.status.label);
            break;
          case "updated":
            cmp = updatedMs(a) - updatedMs(b);
            break;
        }
        return tableSort.dir === "asc" ? cmp : -cmp;
      });
    }

    return [...list].sort((a, b) => {
      if (sortMode === "oldest") return updatedMs(a) - updatedMs(b);
      if (sortMode === "title") return a.title.localeCompare(b.title);
      return updatedMs(b) - updatedMs(a);
    });
  }, [kindScoped, statusFilter, query, sortMode, viewMode, tableSort]);

  const shown = useMemo(
    () => (viewMode === "grid" ? filtered.slice(0, visibleCount) : filtered),
    [filtered, viewMode, visibleCount],
  );
  const remaining = Math.max(0, filtered.length - shown.length);

  function openNewMenu(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    setSortMenuPos(null);
    setItemMenu(null);
    if (newMenuPos) {
      setNewMenuPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = 276;
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    setNewMenuPos({ top: rect.bottom + 6, left });
  }

  function openSortMenu(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    setNewMenuPos(null);
    setItemMenu(null);
    if (sortMenuPos) {
      setSortMenuPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = 160;
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    setSortMenuPos({ top: rect.bottom + 6, left });
  }

  function openItemMenu(e: React.MouseEvent<HTMLButtonElement>, item: ContentItem) {
    e.preventDefault();
    e.stopPropagation();
    setNewMenuPos(null);
    setSortMenuPos(null);
    if (itemMenu && itemKey(itemMenu.item) === itemKey(item)) {
      setItemMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = 204;
    const estHeight = 175;
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    const openAbove = window.innerHeight - rect.bottom < estHeight + 16 && rect.top > estHeight;
    setItemMenu(
      openAbove
        ? { item, left, bottom: Math.max(12, window.innerHeight - rect.top + 6) }
        : { item, left, top: rect.bottom + 6 },
    );
  }

  function toggleSelectItem(item: ContentItem, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const k = itemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  function selectAllFiltered() {
    setSelectedKeys(new Set(filtered.map(itemKey)));
  }

  function clearSelection() {
    setSelectedKeys(new Set());
  }

  function toggleTableSort(key: TableSortKey) {
    setTableSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "updated" ? "desc" : "asc" },
    );
  }

  function TableSortIcon({ col }: { col: TableSortKey }) {
    if (tableSort.key !== col) return <ArrowUpDown size={12} style={{ opacity: 0.45 }} />;
    return tableSort.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  }

  async function handleSaveRename() {
    if (!renameTarget || renaming) return;
    const clean = renameValue.trim();
    if (!clean) return;
    if (clean === renameTarget.title) {
      setRenameTarget(null);
      return;
    }
    const target = renameTarget;
    const k = itemKey(target);
    setRenaming(true);
    try {
      const res = await fetch("/api/content-studio/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rename", kind: target.kind, id: target.id, title: clean }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setItems((prev) =>
          prev.map((x) => (itemKey(x) === k ? { ...x, title: data.title ?? clean, updatedAt: new Date() } : x)),
        );
        setRenameTarget(null);
        toast.success("Renamed");
      } else {
        toast.error(data.error || "Could not rename item.");
      }
    } catch {
      toast.error("Network error while renaming.");
    } finally {
      setRenaming(false);
    }
  }

  async function handleDuplicate(item: ContentItem) {
    setItemMenu(null);
    const k = itemKey(item);
    setBusyKey(k);
    try {
      const res = await fetch("/api/content-studio/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "duplicate", kind: item.kind, id: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && data.item) {
        setItems((prev) => [data.item as ContentItem, ...prev]);
        toast.success(`Duplicated "${item.title}"`);
      } else {
        toast.error(data.error || "Could not duplicate item.");
      }
    } catch {
      toast.error("Network error while duplicating.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteOne(item: ContentItem) {
    setItemMenu(null);
    const ok = await confirm({
      title: `Delete "${item.title}"?`,
      body: "This removes the item permanently and cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    const k = itemKey(item);
    setBusyKey(k);
    try {
      const res = await fetch("/api/content-studio/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", kind: item.kind, id: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setItems((prev) => prev.filter((x) => itemKey(x) !== k));
        setSelectedKeys((prev) => {
          if (!prev.has(k)) return prev;
          const next = new Set(prev);
          next.delete(k);
          return next;
        });
        toast.success(`Deleted "${item.title}"`);
      } else {
        toast.error(data.error || "Could not delete item.");
      }
    } catch {
      toast.error("Network error while deleting.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBulkDelete() {
    if (selectedKeys.size === 0 || bulkDeleting) return;
    const targets = items.filter((i) => selectedKeys.has(itemKey(i)));
    if (targets.length === 0) return;

    const ok = await confirm({
      title: `Delete ${targets.length} item${targets.length === 1 ? "" : "s"}?`,
      body: "Selected items will be deleted permanently. Any video currently rendering will be skipped.",
      confirmLabel: `Delete ${targets.length}`,
      destructive: true,
    });
    if (!ok) return;

    setBulkDeleting(true);
    try {
      const res = await fetch("/api/content-studio/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bulk-delete",
          items: targets.map((t) => ({ kind: t.kind, id: t.id })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const deletedSet = new Set<string>(
          (Array.isArray(data.deleted) ? data.deleted : []).map((d: { kind: ContentKind; id: number }) =>
            itemKey(d),
          ),
        );
        const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0;
        setItems((prev) => prev.filter((x) => !deletedSet.has(itemKey(x))));
        setSelectedKeys(new Set());
        if (skippedCount > 0) {
          toast.success(`Deleted ${deletedSet.size} (${skippedCount} still processing, skipped)`);
        } else {
          toast.success(`Deleted ${deletedSet.size} item${deletedSet.size === 1 ? "" : "s"}`);
        }
      } else {
        toast.error(data.error || "Could not delete selected items.");
      }
    } catch {
      toast.error("Network error while deleting items.");
    } finally {
      setBulkDeleting(false);
    }
  }

  const visibleStatusFilters = STATUS_FILTERS.filter(
    (sf) => statusCounts[sf.key] > 0 || statusFilter === sf.key,
  );

  const kindTabs: Array<{ key: KindFilter; label: string; count: number }> = [
    { key: "all", label: "All", count: items.length },
    { key: "video", label: "Videos", count: kindCounts.video },
    { key: "image", label: "Images", count: kindCounts.image },
    { key: "blog", label: "Blogs", count: kindCounts.blog },
    { key: "ad", label: "Ads", count: kindCounts.ad },
  ];

  const allShownSelected =
    filtered.length > 0 && filtered.every((i) => selectedKeys.has(itemKey(i)));

  return (
    <div className="csh-shell">
      <header className="csh-topbar">
        <div className="csh-topbar-left">
          <h1 className="csh-title">Content Studio</h1>
          <span className="csh-hint">
            {filtered.length === items.length
              ? `${items.length} ${items.length === 1 ? "item" : "items"}`
              : `${filtered.length} of ${items.length}`}
          </span>
        </div>

        <div className="csh-topbar-right">
          <div className="csh-search-wrap">
            <Search size={14} className="csh-search-ic" />
            <input
              type="text"
              className="csh-search"
              placeholder="Search content..."
              aria-label="Search content"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="csh-search-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="csh-btn csh-btn-primary"
            data-csh-menu-trigger="true"
            aria-haspopup="menu"
            aria-expanded={Boolean(newMenuPos)}
            onClick={openNewMenu}
          >
            <Plus size={14} />
            New
            <ChevronDown size={13} style={{ opacity: 0.75 }} />
          </button>
        </div>
      </header>

      <div className="csh-body">
        <div className="csh-toolbar">
          <div className="csh-pills" role="tablist" aria-label="Filter by content type">
            {kindTabs.map(({ key, label, count }) => (
              <button
                key={key}
                type="button"
                role="tab"
                className="csh-pill"
                aria-selected={kindFilter === key}
                data-active={kindFilter === key}
                onClick={() => setKindFilter(key)}
              >
                <span>{label}</span>
                <span className="csh-pill-count">{count}</span>
              </button>
            ))}
          </div>

          <div className="csh-toolbar-right">
            {visibleStatusFilters.length > 1 && (
              <div className="csh-pills" role="group" aria-label="Filter by status">
                <button
                  type="button"
                  className="csh-pill"
                  data-active={statusFilter === "all"}
                  onClick={() => setStatusFilter("all")}
                >
                  All statuses
                </button>
                {visibleStatusFilters.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    className="csh-pill"
                    data-active={statusFilter === key}
                    onClick={() => setStatusFilter(statusFilter === key ? "all" : key)}
                  >
                    <span>{label}</span>
                    <span className="csh-pill-count">{statusCounts[key]}</span>
                  </button>
                ))}
              </div>
            )}

            {viewMode === "grid" && (
              <button
                type="button"
                className="csh-sort-btn"
                data-csh-menu-trigger="true"
                aria-haspopup="menu"
                aria-expanded={Boolean(sortMenuPos)}
                onClick={openSortMenu}
              >
                <ArrowUpDown size={13} style={{ opacity: 0.7 }} />
                <span>{SORT_LABELS[sortMode]}</span>
                <ChevronDown size={12} style={{ opacity: 0.7 }} />
              </button>
            )}

            <div className="csh-seg" role="group" aria-label="Switch layout view">
              <button
                type="button"
                className="csh-seg-btn"
                data-active={viewMode === "grid"}
                title="Grid view"
                aria-label="Grid view"
                onClick={() => changeViewMode("grid")}
              >
                <LayoutGrid size={14} />
              </button>
              <button
                type="button"
                className="csh-seg-btn"
                data-active={viewMode === "list"}
                title="List view"
                aria-label="List view"
                onClick={() => changeViewMode("list")}
              >
                <List size={14} />
              </button>
            </div>
          </div>
        </div>

        {selectedKeys.size > 0 && (
          <div className="csh-bulk-bar" role="region" aria-label="Bulk selection actions">
            <div className="csh-bulk-left">
              <span className="csh-bulk-count">{selectedKeys.size} selected</span>
              {!allShownSelected && (
                <button type="button" className="csh-btn" onClick={selectAllFiltered}>
                  Select all ({filtered.length})
                </button>
              )}
              <button type="button" className="csh-btn" onClick={clearSelection}>
                Clear
              </button>
            </div>
            <div className="csh-bulk-right">
              <button
                type="button"
                className="csh-btn csh-btn-danger"
                disabled={bulkDeleting}
                onClick={() => void handleBulkDelete()}
              >
                <Trash2 size={13} />
                {bulkDeleting ? "Deleting..." : "Delete selected"}
              </button>
            </div>
          </div>
        )}

        {filtered.length === 0 ? (
          <EmptyState
            icon={<ImageIcon size={30} strokeWidth={1.4} />}
            title={items.length === 0 ? "Nothing here yet" : "No content matches your filter"}
            message={
              items.length === 0
                ? "Click New above to create a video, carousel, blog post, or ad."
                : "Try clearing your search or switching filters."
            }
          />
        ) : viewMode === "grid" ? (
          <>
            <div className="csh-grid">
              {shown.map((item) => {
                const k = itemKey(item);
                return (
                  <StudioGridCard
                    key={k}
                    item={item}
                    library={library}
                    brand={brand}
                    defaultHeadingFontId={defaultHeadingFontId}
                    defaultBodyFontId={defaultBodyFontId}
                    fontsReady={fontsReady}
                    logo={logo}
                    system={designSystem}
                    selected={selectedKeys.has(k)}
                    anySelected={selectedKeys.size > 0}
                    menuOpen={Boolean(itemMenu && itemKey(itemMenu.item) === k)}
                    onToggleSelect={(e) => toggleSelectItem(item, e)}
                    onOpenMenu={(e) => openItemMenu(e, item)}
                  />
                );
              })}
            </div>

            {remaining > 0 && (
              <div className="csh-load-more">
                <button
                  type="button"
                  className="csh-btn"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                >
                  Show more ({remaining} remaining)
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="csh-table-card">
            <table className="csh-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>
                    <button
                      type="button"
                      className="csh-checkbox"
                      data-checked={allShownSelected}
                      aria-label={allShownSelected ? "Deselect all" : "Select all"}
                      onClick={allShownSelected ? clearSelection : selectAllFiltered}
                    >
                      {allShownSelected && <Check size={11} strokeWidth={2.5} />}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="csh-th-btn"
                      data-sorted={tableSort.key === "title"}
                      onClick={() => toggleTableSort("title")}
                    >
                      Title <TableSortIcon col="title" />
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="csh-th-btn"
                      data-sorted={tableSort.key === "kind"}
                      onClick={() => toggleTableSort("kind")}
                    >
                      Type <TableSortIcon col="kind" />
                    </button>
                  </th>
                  <th>Details</th>
                  <th>
                    <button
                      type="button"
                      className="csh-th-btn"
                      data-sorted={tableSort.key === "status"}
                      onClick={() => toggleTableSort("status")}
                    >
                      Status <TableSortIcon col="status" />
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="csh-th-btn"
                      data-sorted={tableSort.key === "updated"}
                      onClick={() => toggleTableSort("updated")}
                    >
                      Updated <TableSortIcon col="updated" />
                    </button>
                  </th>
                  <th style={{ width: 48 }} />
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => {
                  const k = itemKey(item);
                  const selected = selectedKeys.has(k);
                  const menuOpen = Boolean(itemMenu && itemKey(itemMenu.item) === k);
                  return (
                    <tr key={k} data-selected={selected}>
                      <td>
                        <button
                          type="button"
                          className="csh-checkbox"
                          data-checked={selected}
                          aria-label={selected ? `Deselect ${item.title}` : `Select ${item.title}`}
                          onClick={(e) => toggleSelectItem(item, e)}
                        >
                          {selected && <Check size={11} strokeWidth={2.5} />}
                        </button>
                      </td>
                      <td>
                        <div className="csh-list-title-cell">
                          <ListMiniThumb item={item} />
                          <Link href={item.href} className="csh-list-link">
                            {item.title}
                          </Link>
                        </div>
                      </td>
                      <td>
                        <span className="csh-chip">
                          <KindIcon kind={item.kind} size={12} />
                          {KIND_META[item.kind].label}
                        </span>
                      </td>
                      <td>{item.meta}</td>
                      <td>
                        <span className="csh-chip">
                          <StatusDot tone={item.status.tone} />
                          {item.status.label}
                        </span>
                      </td>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{relTime(item.updatedAt)}</td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="csh-icon-btn"
                          data-csh-menu-trigger="true"
                          data-active={menuOpen}
                          aria-label={`Actions for ${item.title}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          disabled={busyKey === k}
                          onClick={(e) => openItemMenu(e, item)}
                        >
                          <MoreHorizontal size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* + New dropdown */}
      {newMenuPos && (
        <div
          ref={menuRef}
          className="csh-menu csh-new-menu"
          role="menu"
          aria-label="Create new content"
          style={{ top: newMenuPos.top, left: newMenuPos.left }}
        >
          {CREATE_OPTIONS.map(({ href, Icon, title, sub }) => (
            <Link
              key={href}
              href={href}
              role="menuitem"
              className="csh-menu-item csh-new-item"
              onClick={() => setNewMenuPos(null)}
            >
              <span className="csh-menu-item-left" style={{ alignItems: "flex-start" }}>
                <span className="csh-new-ic">
                  <Icon size={14} strokeWidth={1.8} />
                </span>
                <span>
                  <span className="csh-new-title">{title}</span>
                  <span className="csh-new-sub">{sub}</span>
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}

      {/* Sort dropdown */}
      {sortMenuPos && (
        <div
          ref={menuRef}
          className="csh-menu"
          role="menu"
          aria-label="Sort content"
          style={{ top: sortMenuPos.top, left: sortMenuPos.left, minWidth: 160 }}
        >
          {(["newest", "oldest", "title"] as SortMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={sortMode === mode}
              className="csh-menu-item"
              data-selected={sortMode === mode}
              onClick={() => {
                setSortMode(mode);
                setSortMenuPos(null);
              }}
            >
              <span>{SORT_LABELS[mode]}</span>
              {sortMode === mode && <Check size={13} />}
            </button>
          ))}
        </div>
      )}

      {/* Per-card / per-row quick actions menu */}
      {itemMenu && (
        <div
          ref={menuRef}
          className="csh-menu"
          role="menu"
          aria-label={`Actions for ${itemMenu.item.title}`}
          style={{
            left: itemMenu.left,
            top: itemMenu.top,
            bottom: itemMenu.bottom,
          }}
        >
          <Link
            href={itemMenu.item.href}
            role="menuitem"
            className="csh-menu-item"
            onClick={() => setItemMenu(null)}
          >
            <span className="csh-menu-item-left">
              <ExternalLink size={13} />
              <span>Open editor</span>
            </span>
          </Link>

          <button
            type="button"
            role="menuitem"
            className="csh-menu-item"
            onClick={() => {
              const target = itemMenu.item;
              setItemMenu(null);
              setRenameTarget(target);
              setRenameValue(target.title);
            }}
          >
            <span className="csh-menu-item-left">
              <Pencil size={13} />
              <span>Rename</span>
            </span>
          </button>

          {(itemMenu.item.kind === "image" || itemMenu.item.kind === "blog") && (
            <button
              type="button"
              role="menuitem"
              className="csh-menu-item"
              disabled={busyKey === itemKey(itemMenu.item)}
              onClick={() => void handleDuplicate(itemMenu.item)}
            >
              <span className="csh-menu-item-left">
                <Copy size={13} />
                <span>Duplicate</span>
              </span>
            </button>
          )}

          <div className="csh-menu-sep" />

          <button
            type="button"
            role="menuitem"
            className="csh-menu-item csh-menu-item-danger"
            disabled={busyKey === itemKey(itemMenu.item)}
            onClick={() => void handleDeleteOne(itemMenu.item)}
          >
            <span className="csh-menu-item-left">
              <Trash2 size={13} />
              <span>Delete</span>
            </span>
          </button>
        </div>
      )}

      {/* Rename modal */}
      {renameTarget && (
        <div
          className="csh-modal-backdrop"
          role="presentation"
          onClick={() => setRenameTarget(null)}
        >
          <div
            className="csh-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="csh-rename-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="csh-modal-head">
              <h3 id="csh-rename-title" className="csh-modal-title">
                Rename {KIND_META[renameTarget.kind].label.toLowerCase()}
              </h3>
              <button
                type="button"
                className="csh-icon-btn"
                aria-label="Close"
                onClick={() => setRenameTarget(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="csh-modal-body">
              <input
                type="text"
                className="csh-input"
                value={renameValue}
                autoFocus
                disabled={renaming}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveRename();
                }}
              />
              <div className="csh-modal-foot">
                <button
                  type="button"
                  className="csh-btn"
                  disabled={renaming}
                  onClick={() => setRenameTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="csh-btn csh-btn-primary"
                  disabled={renaming || !renameValue.trim()}
                  onClick={() => void handleSaveRename()}
                >
                  {renaming ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

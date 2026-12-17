"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, FileText, Globe, Loader2, Search, User } from "lucide-react";

import { STATIC_COMMANDS, pushRecent, rankStatic, type StaticCommand } from "@/lib/palette";
import type { SearchHit } from "@/lib/types";

const RECENT_KEY = "console.recent";
const ICON = { business: Building2, person: User, domain: Globe, invoice: FileText } as const;
const KIND_LABEL: Record<SearchHit["kind"], string> = {
  business: "Business",
  person: "Person",
  domain: "Domain",
  invoice: "Invoice",
};

const ALL_STATIC: StaticCommand[] = STATIC_COMMANDS.some((c) => c.href === "/switches")
  ? STATIC_COMMANDS
  : [...STATIC_COMMANDS, { title: "Platform switches", hint: "", href: "/switches" }];

type Row = {
  key: string;
  section: "dynamic" | "static";
  title: string;
  subtitle: string;
  kindLabel?: string;
  hint?: string;
  href: string;
  icon: typeof Building2;
  hit?: SearchHit;
};

const KINDS = ["business", "person", "domain", "invoice"] as const;
const SEARCH_ERROR = "Search is unavailable. Sign in again if this keeps happening.";

function isRecentHit(v: unknown): v is SearchHit {
  if (typeof v !== "object" || v === null) return false;
  const h = v as { kind?: unknown; href?: unknown };
  return (KINDS as readonly unknown[]).includes(h.kind) && typeof h.href === "string" && h.href.startsWith("/");
}
function readRecent(): SearchHit[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isRecentHit) : [];
  } catch {
    return [];
  }
}
function writeRecent(list: SearchHit[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // private window or blocked storage: recents are a convenience only
  }
}

/**
 * Cmd+K / Ctrl+K / "/" opens it. Static pages and recent hits show right away;
 * after 200ms of quiet the platform search runs and its hits appear on top.
 */
export function CommandK() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("console:search", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("console:search", onOpen);
    };
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      setQ("");
      setHits([]);
      setLoading(false);
      setSearchError(null);
      setActive(0);
      setRecent(readRecent());
      d.showModal();
      setTimeout(() => input.current?.focus(), 0);
    }
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setHits([]);
      setLoading(false);
      setSearchError(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, { signal: ctrl.signal });
        if (!res.ok) {
          setHits([]);
          setSearchError(res.status === 401 ? "Session expired. Sign in again to search." : SEARCH_ERROR);
          setLoading(false);
          return;
        }
        const data = (await res.json()) as { hits: SearchHit[] };
        setSearchError(null);
        setHits(data.hits ?? []);
        setLoading(false);
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          setLoading(false);
        }
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const isSearching = q.trim().length >= 2;
  const dynamic: Row[] = (isSearching ? hits : recent).map((h) => ({
    key: `${h.kind}:${h.id}:${h.href}`,
    section: "dynamic",
    title: h.title,
    subtitle: h.subtitle,
    kindLabel: KIND_LABEL[h.kind],
    href: h.href,
    icon: ICON[h.kind],
    hit: h,
  }));
  const statics: Row[] = rankStatic(q, ALL_STATIC).map((c) => ({
    key: `s:${c.href}`,
    section: "static",
    title: c.title,
    subtitle: "",
    hint: c.hint,
    href: c.href,
    icon: ArrowRight,
  }));
  const rows = [...dynamic, ...statics];
  const bounded = rows.length === 0 ? -1 : Math.min(Math.max(0, active), rows.length - 1);

  useEffect(() => {
    if (bounded < 0 || !listRef.current) return;
    const item = listRef.current.querySelector<HTMLElement>(`[data-idx="${bounded}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [bounded]);

  function go(row: Row) {
    if (row.hit) writeRecent(pushRecent(readRecent(), row.hit, 6));
    setOpen(false);
    router.push(row.href);
  }

  return (
    <dialog
      ref={dialog}
      className="palette"
      onClose={() => setOpen(false)}
      onClick={(e) => {
        if (e.target === dialog.current) setOpen(false);
      }}
    >
      <div className="palette-box" role="combobox" aria-expanded="true" aria-haspopup="listbox">
        <div className="palette-input">
          {loading ? <Loader2 size={16} className="spin" aria-hidden /> : <Search size={16} strokeWidth={1.75} aria-hidden />}
          <input
            ref={input}
            value={q}
            placeholder="Search businesses, people, domains, invoices…"
            aria-label="Search console"
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, Math.max(0, rows.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter" && bounded >= 0 && rows[bounded]) {
                e.preventDefault();
                go(rows[bounded]);
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <ul ref={listRef} className="palette-list" role="listbox">
          {searchError && <li className="palette-empty">{searchError}</li>}
          {rows.length === 0 && !searchError && (
            <li className="palette-empty">{loading ? "Searching…" : "Nothing matches."}</li>
          )}
          {dynamic.length > 0 && (
            <li className="palette-group" aria-hidden="true">
              {isSearching ? "Matches" : "Recent"}
            </li>
          )}
          {dynamic.map((row, i) => {
            const Icon = row.icon;
            return (
              <li
                key={row.key}
                data-idx={i}
                role="option"
                aria-selected={i === bounded}
                className={i === bounded ? "palette-row is-active" : "palette-row"}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(row)}
              >
                <Icon size={15} strokeWidth={1.75} aria-hidden />
                <span className="palette-title">{row.title}</span>
                {row.kindLabel && <span className="palette-kind">{row.kindLabel}</span>}
                {row.subtitle && <span className="palette-sub">{row.subtitle}</span>}
              </li>
            );
          })}
          {statics.length > 0 && (
            <li className="palette-group" aria-hidden="true">
              Pages
            </li>
          )}
          {statics.map((row, j) => {
            const idx = dynamic.length + j;
            const Icon = row.icon;
            return (
              <li
                key={row.key}
                data-idx={idx}
                role="option"
                aria-selected={idx === bounded}
                className={idx === bounded ? "palette-row is-active" : "palette-row"}
                onMouseEnter={() => setActive(idx)}
                onClick={() => go(row)}
              >
                <Icon size={14} strokeWidth={1.75} aria-hidden />
                <span className="palette-title">{row.title}</span>
                {row.hint && (
                  <span className="palette-kbd">
                    {row.hint.split(" ").map((k, ki) => (
                      <kbd key={ki}>{k}</kbd>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="palette-foot" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd>Navigate</span>
          <span><kbd>↵</kbd>Open</span>
          <span><kbd>esc</kbd>Close</span>
        </div>
      </div>
    </dialog>
  );
}

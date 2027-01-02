"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  ArrowUpDown,
  ArrowUpRight,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Columns2,
  CornerDownLeft,
  Inbox as InboxIcon,
  Layers,
  Mail,
  MailOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Send,
  Tag,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ChannelIcon } from "@/components/messaging/ChannelIcon";
import {
  composeEmailAction,
  contactContextAction,
  markConversationsReadAction,
  markReviewReadAction,
  markThreadsReadAction,
  refreshInboxAction,
  syncReviewsAction,
  type ContactContext,
} from "@/app/communication/actions";
import type { InboxChannel, InboxItem } from "@/lib/inbox/unified";
import { ContactPanel, ContactStrip, InboxAvatar } from "./ContactCard";
import { ConversationReader } from "./ConversationReader";
import { EmailReader } from "./EmailReader";
import { ReviewReader, Stars } from "./ReviewReader";
import { fullTime, initials, listTime } from "./format";
import {
  extractReceiptAmount,
  filterInboxItems,
  isBulkAutoItem,
  isBulkEmailItem,
  isOtherItem,
  isPriorityItem,
  isReceiptItem,
  isRegularEmailItem,
  isSentItem,
  MACRO_ALL_VIEWS,
  MACRO_CHANNEL_VIEWS,
  MACRO_GROUP_ORDER,
  MACRO_LIBRARY_VIEWS,
  MACRO_PRIMARY_VIEWS,
  macroTimeGroup,
  scorePriorityItem,
  type EmailSubFilter,
  type InboxSubFilter,
  type InboxViewDef,
  type MacroTimeGroup,
  type PriorityMeta,
  type PrioritySortMode,
  type StreamSubFilter,
} from "./inboxModel";

/**
 * Macro-style unified messaging workspace:
 * - Collapsible 224px left panel with "+ New", Accounts card, Inbox / Unread /
 *   Needs reply / Sent, Library, and Channels.
 * - Full-width single-line message list by default (with inline Inbox filter
 *   tabs, expandable top-bar search, bulk actions, and quick mark-read).
 * - Clicking a message opens a crisp full-width conversation reader with the
 *   Contact panel beside it; an optional Split View toggle in the top bar lets
 *   operators switch to side-by-side list + reader anytime.
 *
 * Keyboard: j / k move, Enter opens, x selects, r replies, e marks read,
 * / searches, Esc closes.
 */

const VIEW_ICONS: Record<string, LucideIcon> = {
  inbox: InboxIcon,
  unread: Mail,
  needs: CornerDownLeft,
  sent: Send,
  all: Layers,
  receipts: ReceiptText,
  notifications: Bell,
  promotions: Tag,
};

const CHANNEL_NAME: Record<InboxChannel, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  google: "Google review",
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export function UnifiedInbox({
  items: initialItems,
  memberLabel,
  connectedEmail,
  emailMode,
  initialOpen,
  initialView = null,
  connected,
  isAdmin,
  timeZone = "Europe/Dublin",
}: {
  items: InboxItem[];
  memberLabel: string;
  connectedEmail: string | null;
  emailMode: "two-way" | "sent-log";
  initialOpen: string | null;
  /** A view to start on (?view=google from the dashboard's rating tile). */
  initialView?: string | null;
  /** Which messaging channels this account has set up. */
  connected: { whatsapp: boolean; meta: boolean; google: boolean };
  isAdmin: boolean;
  /** Tenant IANA time zone for chronological grouping headings. */
  timeZone?: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  useEffect(() => setItems(initialItems), [initialItems]);

  // Quietly refresh Inbox every 90s while the tab is visible and the user is
  // not typing, so emails synced in the background appear without manual clicks.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const active = document.activeElement;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || (active as HTMLElement).isContentEditable)) {
        return;
      }
      router.refresh();
    }, 90_000);
    return () => window.clearInterval(id);
  }, [router]);

  const [viewKey, setViewKey] = useState(() => {
    if (initialView && MACRO_ALL_VIEWS.some((v) => v.key === initialView)) return initialView;
    const open = initialItems.find((i) => i.key === initialOpen);
    return open && open.bucket !== "people" ? open.bucket : "inbox";
  });
  const [subFilter, setSubFilter] = useState<InboxSubFilter>("people");
  const [emailFilter, setEmailFilter] = useState<EmailSubFilter>("regular");
  const [streamFilter, setStreamFilter] = useState<StreamSubFilter>("all");
  const [prioritySort, setPrioritySort] = useState<PrioritySortMode>("date");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(
    initialOpen && initialItems.some((i) => i.key === initialOpen) ? initialOpen : null,
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(openKey);
  const [replyToken, setReplyToken] = useState(0);
  const [ctx, setCtx] = useState<ContactContext | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setRailCollapsed(localStorage.getItem("adonis-inbox-rail-collapsed") === "1");
      setSplitView(localStorage.getItem("adonis-inbox-split") === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const toggleRail = () =>
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("adonis-inbox-rail-collapsed", next ? "1" : "0");
      } catch {}
      return next;
    });

  const toggleSplit = () =>
    setSplitView((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("adonis-inbox-split", next ? "1" : "0");
      } catch {}
      return next;
    });

  useEffect(() => {
    setNowMs(Date.now());
  }, [items]);

  const view = MACRO_ALL_VIEWS.find((v) => v.key === viewKey) ?? MACRO_PRIMARY_VIEWS[0]!;
  const visible = useMemo(
    () =>
      filterInboxItems(items, {
        viewKey,
        subFilter,
        emailFilter,
        streamFilter,
        prioritySort,
        query,
        now: nowMs,
      }),
    [items, viewKey, subFilter, emailFilter, streamFilter, prioritySort, query, nowMs],
  );
  const openItem = items.find((i) => i.key === openKey) ?? null;

  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const v of MACRO_ALL_VIEWS) {
      if (v.hideCount) {
        out[v.key] = 0;
        continue;
      }
      const hits = items.filter(v.badgeTest ?? v.test);
      out[v.key] = v.countAll ? hits.length : hits.filter((i) => i.unread).length;
    }
    return out;
  }, [items]);

  const inboxSubCounts = useMemo(() => {
    return {
      priority: items.filter((i) => isPriorityItem(i, nowMs)).length,
      receipts: items.filter(isReceiptItem).length,
      other: items.filter(isOtherItem).filter((i) => i.unread).length,
    };
  }, [items, nowMs]);

  const emailSubCounts = useMemo(() => {
    let regular = 0;
    let bulk = 0;
    let receipts = 0;
    let other = 0;
    let all = 0;
    for (const i of items) {
      if (i.channel !== "email") continue;
      all++;
      if (isRegularEmailItem(i)) regular++;
      else if (isBulkEmailItem(i)) bulk++;
      else if (isReceiptItem(i)) receipts++;
      else if (isOtherItem(i)) other++;
    }
    return { regular, bulk, receipts, other, all };
  }, [items]);

  const streamSubCounts = useMemo(() => {
    const base = viewKey === "sent" ? items.filter(isSentItem) : items;
    let regular = 0;
    let bulk = 0;
    for (const i of base) {
      if (isBulkAutoItem(i)) bulk++;
      else regular++;
    }
    return { all: base.length, regular, bulk };
  }, [items, viewKey]);

  const priorityMode = viewKey === "inbox" && subFilter === "priority" && !query.trim();
  const receiptsMode =
    !query.trim() &&
    (viewKey === "receipts" ||
      (viewKey === "inbox" && subFilter === "receipts") ||
      (viewKey === "email" && emailFilter === "receipts"));

  const recentAddresses = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const i of items) {
      const addr = i.address?.trim();
      if (addr && addr.includes("@") && !seen.has(addr.toLowerCase())) {
        seen.add(addr.toLowerCase());
        out.push(addr);
        if (out.length >= 40) break;
      }
    }
    return out;
  }, [items]);

  const presentChannels = useMemo(() => {
    const set = new Set(items.map((i) => i.channel));
    if (emailMode === "two-way") set.add("email");
    if (connected.whatsapp) set.add("whatsapp");
    if (connected.meta) {
      set.add("messenger");
      set.add("instagram");
    }
    if (connected.google) set.add("google");
    return set;
  }, [items, emailMode, connected]);

  const connectLinks = [
    !connected.whatsapp && { href: "/settings/integrations/whatsapp", label: "Connect WhatsApp", channels: ["whatsapp"] as InboxChannel[] },
    !connected.meta && { href: "/settings/integrations/facebook", label: "Connect Facebook & Instagram", channels: ["messenger", "instagram"] as InboxChannel[] },
    !connected.google && { href: "/settings/integrations/google", label: "Connect Google reviews", channels: ["google"] as InboxChannel[] },
  ].filter(Boolean) as { href: string; label: string; channels: InboxChannel[] }[];

  const patch = useCallback((key: string, p: Partial<InboxItem>) => {
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...p } : i)));
  }, []);

  const open = useCallback((key: string) => {
    setOpenKey(key);
    setCursor(key);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("open", key);
      url.searchParams.delete("c");
      window.history.replaceState(null, "", url);
    } catch {
      /* ignore */
    }
  }, []);

  const close = useCallback(() => {
    setOpenKey(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("open");
      url.searchParams.delete("c");
      window.history.replaceState(null, "", url);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!openItem || openItem.type === "review") {
      setCtx(null);
      return;
    }
    let cancelled = false;
    setCtx(null);
    contactContextAction({ contact: openItem.contact, name: openItem.name, email: openItem.address }).then((c) => {
      if (!cancelled) setCtx(c);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openItem?.key]);

  useEffect(() => {
    if (searchOpen) {
      const t = setTimeout(() => searchRef.current?.focus(), 20);
      return () => clearTimeout(t);
    }
  }, [searchOpen]);

  const markable = (i: InboxItem) =>
    i.unread &&
    ((i.type === "email" && !!i.threadId) ||
      (i.type === "conversation" && !!i.conv) ||
      (i.type === "review" && !!i.review));

  async function markRead(keys: string[]) {
    const targets = items.filter((i) => keys.includes(i.key) && markable(i));
    if (targets.length === 0) return;
    setItems((all) => all.map((i) => (targets.some((t) => t.key === i.key) ? { ...i, unread: false } : i)));
    const threads = targets.filter((t) => t.type === "email").map((t) => t.threadId!);
    const chats = targets
      .filter((t) => t.type === "conversation")
      .map((t) => ({ kind: t.conv!.kind, contactId: t.conv!.contactId, channel: t.channel, at: t.at }));
    const reviews = targets.filter((t) => t.type === "review" && t.review).map((t) => t.review!.id);
    const results = await Promise.all([
      threads.length ? markThreadsReadAction(threads) : null,
      chats.length ? markConversationsReadAction(chats) : null,
      reviews.length ? markReviewReadAction(reviews) : null,
    ]);
    for (const res of results) {
      if (res && "error" in res && res.error) toast.error(res.error);
    }
  }

  function refresh() {
    startRefresh(async () => {
      const [res, reviews] = await Promise.all([refreshInboxAction(), syncReviewsAction()]);
      if (!res.ok) toast.error(res.error);
      if (!reviews.ok) toast.error(reviews.error);
      router.refresh();
      const fresh = (res.ok ? res.synced : 0) + (reviews.ok ? reviews.fresh : 0);
      toast.success(fresh > 0 ? `${fresh} new` : "Up to date");
    });
  }

  function toggleSelect(key: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  const openIdx = openItem ? visible.findIndex((i) => i.key === openItem.key) : -1;
  const prevItem = openIdx > 0 ? visible[openIdx - 1] ?? null : null;
  const nextItem = openIdx >= 0 && openIdx < visible.length - 1 ? visible[openIdx + 1] ?? null : null;

  // Keyboard shortcuts (Superhuman / Macro rhythm).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (isTyping(e.target)) {
          (e.target as HTMLElement).blur();
          if (!query.trim()) setSearchOpen(false);
        } else if (searchOpen) {
          setQuery("");
          setSearchOpen(false);
        } else if (selected.size) {
          setSelected(new Set());
        } else if (openKey) {
          close();
        }
        return;
      }
      if (isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"]:not([data-state="closed"])')) return;

      const idx = visible.findIndex((i) => i.key === (openKey ?? cursor));
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        const next = visible[Math.min(visible.length - 1, idx + 1)];
        if (next) {
          if (splitView || openKey) open(next.key);
          else setCursor(next.key);
        }
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        const prev = visible[Math.max(0, idx - 1)];
        if (prev) {
          if (splitView || openKey) open(prev.key);
          else setCursor(prev.key);
        }
      } else if (e.key === "Enter" && !openKey && cursor) {
        e.preventDefault();
        open(cursor);
      } else if (e.key === "x" && cursor) {
        toggleSelect(cursor);
      } else if (e.key === "r" && openKey) {
        e.preventDefault();
        setReplyToken((n) => n + 1);
      } else if (e.key === "e") {
        const targets = selected.size ? [...selected] : openKey ? [openKey] : cursor ? [cursor] : [];
        if (targets.length) void markRead(targets);
      } else if (e.key === "/") {
        e.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!cursor) return;
    listRef.current?.querySelector(`[data-key="${CSS.escape(cursor)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const groups = useMemo(() => {
    if (priorityMode && prioritySort === "score") {
      return visible.length ? ([["Highest priority", visible]] as const) : [];
    }
    const by = new Map<MacroTimeGroup, InboxItem[]>();
    for (const i of visible) {
      const g = macroTimeGroup(i.at, nowMs, timeZone);
      by.set(g, [...(by.get(g) ?? []), i]);
    }
    return MACRO_GROUP_ORDER.filter((g) => by.has(g)).map((g) => [g, by.get(g)!] as const);
  }, [visible, priorityMode, prioritySort, nowMs, timeZone]);

  const selectedUnread = items.filter((i) => selected.has(i.key) && markable(i)).length;
  const viewUnread = visible.filter(markable);

  function setView(key: string) {
    setViewKey(key);
    setSubFilter("people");
    setEmailFilter("regular");
    setStreamFilter(key === "sent" ? "regular" : "all");
    setQuery("");
    setSearchOpen(false);
    setSelected(new Set());
    if (!splitView) close();
  }

  const railItem = (v: InboxViewDef) => {
    const n = counts[v.key] ?? 0;
    const Icon = VIEW_ICONS[v.key] ?? null;
    return (
      <button
        key={v.key}
        type="button"
        className="inbox-rail-item"
        aria-current={!query && viewKey === v.key ? "page" : undefined}
        onClick={() => setView(v.key)}
      >
        {v.channel ? (
          <ChannelIcon channel={v.channel} size={15} />
        ) : Icon ? (
          <Icon size={15} strokeWidth={1.75} aria-hidden />
        ) : null}
        <span className="inbox-rail-label-text">{v.label}</span>
        {n > 0 && <span className="inbox-rail-count">{n > 999 ? "999+" : n}</span>}
      </button>
    );
  };

  const fullWidthMode = !splitView;
  const showReaderOnly = fullWidthMode && Boolean(openItem);
  const showListPane = !showReaderOnly;
  const showReaderPane = splitView || Boolean(openItem);

  const inboxClass = [
    "inbox",
    fullWidthMode ? "inbox--macro" : "inbox--split",
    railCollapsed ? "inbox--rail-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <div className={inboxClass} data-open={openItem ? "true" : undefined}>
        {/* Left Macro Mail panel */}
        {!railCollapsed && (
          <nav className="inbox-rail" aria-label="Inbox views">
            <div className="inbox-rail-head">
              <span className="inbox-rail-title">Inbox</span>
              <button
                type="button"
                className="inbox-icon-btn"
                onClick={toggleRail}
                aria-label="Hide inbox sidebar"
                title="Hide sidebar"
              >
                <PanelLeftClose size={15} strokeWidth={1.8} />
              </button>
            </div>

            <div className="inbox-rail-cta-wrap">
              <button
                type="button"
                className="inbox-rail-new"
                onClick={() => setComposeOpen(true)}
              >
                <Plus size={14} strokeWidth={2} aria-hidden />
                <span>New</span>
              </button>
            </div>

            <div className="inbox-acct-card">
              <div className="inbox-acct-label">Account</div>
              {emailMode === "two-way" && connectedEmail ? (
                <div className="inbox-acct-row">
                  <span className="inbox-acct-avatar" aria-hidden>
                    {initials(connectedEmail.split("@")[0] ?? "IN")}
                  </span>
                  <span className="inbox-acct-addr" title={connectedEmail}>
                    {connectedEmail}
                  </span>
                  <button
                    type="button"
                    className="inbox-icon-btn"
                    onClick={refresh}
                    disabled={refreshing}
                    aria-label="Sync inbox"
                    title="Sync inbox"
                  >
                    <RefreshCw size={13} className={refreshing ? "spin" : undefined} />
                  </button>
                </div>
              ) : (
                <Link href="/settings/email" className="inbox-acct-connect">
                  <span>Connect email</span>
                  <ArrowUpRight size={13} />
                </Link>
              )}
              {isAdmin && connectLinks.length > 0 && (
                <Link href="/settings/connections" className="inbox-acct-sublink">
                  <Plus size={12} strokeWidth={2} />
                  <span>Connect channels</span>
                </Link>
              )}
            </div>

            <div className="inbox-rail-scroll">
              <div className="inbox-rail-sec">{MACRO_PRIMARY_VIEWS.map(railItem)}</div>

              <div className="inbox-rail-heading">Library</div>
              <div className="inbox-rail-sec">{MACRO_LIBRARY_VIEWS.map(railItem)}</div>

              <div className="inbox-rail-heading">Channels</div>
              <div className="inbox-rail-sec">
                {MACRO_CHANNEL_VIEWS.filter((v) => presentChannels.has(v.channel!)).map(railItem)}
                {connectLinks.map((c) => (
                  <ConnectLink key={c.href} {...c} isAdmin={isAdmin} />
                ))}
              </div>
            </div>
          </nav>
        )}

        {/* Message List (Full-width by default, or 380px column in Split View) */}
        {showListPane && (
          <section className="inbox-list" aria-label="Messages">
            <header className="inbox-topbar">
              {selected.size > 0 ? (
                <div className="inbox-bulk-bar">
                  <button
                    type="button"
                    className="inbox-icon-btn"
                    onClick={() => setSelected(new Set())}
                    aria-label="Clear selection"
                  >
                    <X size={15} />
                  </button>
                  <span className="inbox-bulk-count">{selected.size} selected</span>
                  <button
                    type="button"
                    className="inbox-top-pill"
                    disabled={!selectedUnread}
                    onClick={() => {
                      void markRead([...selected]);
                      setSelected(new Set());
                    }}
                  >
                    <MailOpen size={13} />
                    <span>Mark read</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="inbox-topbar-left">
                    {railCollapsed && (
                      <button
                        type="button"
                        className="inbox-icon-btn"
                        onClick={toggleRail}
                        aria-label="Show inbox sidebar"
                        title="Show sidebar"
                      >
                        <PanelLeftOpen size={15} strokeWidth={1.8} />
                      </button>
                    )}

                    {/* Mobile view selector */}
                    <select
                      className="inbox-view-select"
                      value={viewKey}
                      onChange={(e) => setView(e.target.value)}
                      aria-label="View"
                    >
                      {MACRO_ALL_VIEWS.filter((v) => !v.channel || presentChannels.has(v.channel)).map((v) => (
                        <option key={v.key} value={v.key}>
                          {v.label}
                          {counts[v.key] ? ` (${counts[v.key]})` : ""}
                        </option>
                      ))}
                    </select>

                    <h1 className="inbox-topbar-title">
                      {query.trim() ? "Search" : view.label}
                    </h1>

                    {viewKey === "inbox" && !query.trim() && (
                      <div className="inbox-subtabs" role="tablist" aria-label="Inbox filter">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={subFilter === "priority"}
                          className={`inbox-subtab${subFilter === "priority" ? " is-active" : ""}`}
                          onClick={() => setSubFilter("priority")}
                        >
                          Priority
                          {inboxSubCounts.priority > 0 && (
                            <span className="inbox-subtab-n tabular">{inboxSubCounts.priority}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={subFilter === "people"}
                          className={`inbox-subtab${subFilter === "people" ? " is-active" : ""}`}
                          onClick={() => setSubFilter("people")}
                        >
                          People
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={subFilter === "receipts"}
                          className={`inbox-subtab${subFilter === "receipts" ? " is-active" : ""}`}
                          onClick={() => setSubFilter("receipts")}
                        >
                          Receipts
                          {inboxSubCounts.receipts > 0 && (
                            <span className="inbox-subtab-n tabular">{inboxSubCounts.receipts}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={subFilter === "other"}
                          className={`inbox-subtab${subFilter === "other" ? " is-active" : ""}`}
                          onClick={() => setSubFilter("other")}
                        >
                          Other
                          {inboxSubCounts.other > 0 && (
                            <span className="inbox-subtab-n tabular">{inboxSubCounts.other}</span>
                          )}
                        </button>
                      </div>
                    )}

                    {viewKey === "email" && !query.trim() && (
                      <div className="inbox-subtabs" role="tablist" aria-label="Email filter">
                        {(
                          [
                            ["regular", "Regular", emailSubCounts.regular],
                            ["bulk", "Bulk & auto", emailSubCounts.bulk],
                            ["receipts", "Receipts", emailSubCounts.receipts],
                            ["other", "Promos & alerts", emailSubCounts.other],
                            ["all", "All", emailSubCounts.all],
                          ] as const
                        ).map(([key, label, count]) => (
                          <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={emailFilter === key}
                            className={`inbox-subtab${emailFilter === key ? " is-active" : ""}`}
                            onClick={() => setEmailFilter(key)}
                          >
                            {label}
                            {count > 0 && <span className="inbox-subtab-n tabular">{count}</span>}
                          </button>
                        ))}
                      </div>
                    )}

                    {(viewKey === "all" || viewKey === "sent") && !query.trim() && (
                      <div className="inbox-subtabs" role="tablist" aria-label={`${view.label} filter`}>
                        {(viewKey === "sent"
                          ? ([
                              ["regular", "Regular", streamSubCounts.regular],
                              ["bulk", "Bulk & auto", streamSubCounts.bulk],
                              ["all", "All", streamSubCounts.all],
                            ] as const)
                          : ([
                              ["all", "All", streamSubCounts.all],
                              ["regular", "Regular", streamSubCounts.regular],
                              ["bulk", "Bulk & auto", streamSubCounts.bulk],
                            ] as const)
                        ).map(([key, label, count]) => (
                          <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={streamFilter === key}
                            className={`inbox-subtab${streamFilter === key ? " is-active" : ""}`}
                            onClick={() => setStreamFilter(key)}
                          >
                            {label}
                            {count > 0 && <span className="inbox-subtab-n tabular">{count}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="inbox-topbar-right">
                    {searchOpen ? (
                      <div className="inbox-top-search">
                        <Search size={14} aria-hidden />
                        <input
                          ref={searchRef}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Search messages..."
                          aria-label="Search messages"
                        />
                        <button
                          type="button"
                          className="inbox-icon-btn"
                          onClick={() => {
                            setQuery("");
                            setSearchOpen(false);
                          }}
                          aria-label="Close search"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ) : (
                      <>
                        {priorityMode && (
                          <button
                            type="button"
                            className={`inbox-top-text-btn${prioritySort === "score" ? " is-active" : ""}`}
                            onClick={() => setPrioritySort((s) => (s === "date" ? "score" : "date"))}
                            title={prioritySort === "score" ? "Sorted by urgency score" : "Sorted by newest"}
                          >
                            <ArrowUpDown size={13} />
                            <span>{prioritySort === "score" ? "Score" : "Newest"}</span>
                          </button>
                        )}
                        {viewUnread.length > 0 && (
                          <button
                            type="button"
                            className="inbox-top-text-btn"
                            onClick={() => void markRead(viewUnread.map((i) => i.key))}
                            title="Mark all visible messages as read"
                          >
                            <CheckCheck size={14} />
                            <span>Mark all read</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="inbox-icon-btn"
                          onClick={refresh}
                          disabled={refreshing}
                          aria-label="Sync messages"
                          title="Sync messages"
                        >
                          <RefreshCw size={15} className={refreshing ? "spin" : undefined} />
                        </button>
                        <button
                          type="button"
                          className={`inbox-icon-btn inbox-split-toggle${splitView ? " is-active" : ""}`}
                          onClick={toggleSplit}
                          aria-pressed={splitView}
                          aria-label={splitView ? "Switch to full-width list" : "Switch to split pane view"}
                          title={splitView ? "Full-width list" : "Split view"}
                        >
                          <Columns2 size={15} strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          className="inbox-top-new"
                          onClick={() => setComposeOpen(true)}
                        >
                          <Plus size={14} strokeWidth={2} />
                          <span>New</span>
                        </button>
                        <button
                          type="button"
                          className="inbox-icon-btn"
                          onClick={() => setSearchOpen(true)}
                          aria-label="Search messages (/)"
                          title="Search (/)"
                        >
                          <Search size={15} strokeWidth={1.8} />
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </header>

            <div className="inbox-list-scroll" ref={listRef}>
              {visible.length === 0 ? (
                <div className="inbox-empty">
                  <div className="wempty-art" aria-hidden>
                    <span className="wempty-ring wempty-ring--2" />
                    <span className="wempty-ring" />
                    <span className="wempty-mark">
                      {query ? <Search size={17} strokeWidth={1.6} /> : <CheckCheck size={17} strokeWidth={1.6} />}
                    </span>
                  </div>
                  <div className="wempty-text">
                    {query
                      ? `Nothing matches "${query}".`
                      : priorityMode
                        ? "Nothing needs your attention right now."
                        : receiptsMode
                          ? "No incoming payment receipts found."
                          : (viewKey === "inbox" && subFilter === "other") || (viewKey === "email" && emailFilter === "other")
                            ? "No newsletters or automated alerts here."
                            : (viewKey === "email" && emailFilter === "bulk") || ((viewKey === "all" || viewKey === "sent") && streamFilter === "bulk")
                              ? "No bulk or automated emails here."
                              : viewKey === "email" && emailFilter === "regular"
                                ? "No regular 1-to-1 emails here yet."
                                : viewKey === "needs"
                                  ? "Nothing waiting on a reply."
                                  : viewKey === "unread"
                                    ? "All caught up."
                                    : viewKey === "sent"
                                      ? "No sent messages yet."
                                      : "Nothing here yet."}
                  </div>
                </div>
              ) : (
                groups.map(([group, rows]) => (
                  <div key={group} role="group" aria-label={group}>
                    <div className="inbox-group">{group}</div>
                    {rows.map((i) => (
                      <Row
                        key={i.key}
                        item={i}
                        memberLabel={memberLabel}
                        compact={splitView}
                        isSentView={viewKey === "sent"}
                        priorityMeta={priorityMode ? scorePriorityItem(i, nowMs) : null}
                        receiptAmount={receiptsMode ? extractReceiptAmount(i) : null}
                        isReceiptView={receiptsMode}
                        active={i.key === openKey}
                        cursor={i.key === cursor}
                        checked={selected.has(i.key)}
                        selecting={selected.size > 0}
                        canMarkRead={markable(i)}
                        onOpen={() => open(i.key)}
                        onCheck={() => toggleSelect(i.key)}
                        onQuickMarkRead={() => void markRead([i.key])}
                      />
                    ))}
                  </div>
                ))
              )}
            </div>

            {connectLinks.length > 0 && (
              <div className="inbox-list-connect">
                {connectLinks.map((c) => (
                  <ConnectLink key={c.href} {...c} isAdmin={isAdmin} />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Conversation / Email Reader */}
        {showReaderPane && (
          <section className="inbox-reader" aria-label="Conversation">
            {!openItem ? (
              <div className="inbox-reader-empty">
                <div className="wempty-art" aria-hidden>
                  <span className="wempty-ring wempty-ring--2" />
                  <span className="wempty-ring" />
                  <span className="wempty-mark">
                    <InboxIcon size={17} strokeWidth={1.6} />
                  </span>
                </div>
                <div className="inbox-reader-empty-title">
                  {counts.needs > 0 ? `${counts.needs} waiting on a reply` : "You're all caught up"}
                </div>
                <div className="wempty-text">
                  {counts.inbox > 0 ? `${counts.inbox} unread in your inbox. ` : ""}Pick a message to read it here.
                </div>
              </div>
            ) : (
              <div className="inbox-reader-inner">
                <div className="inbox-reader-main">
                  <header className="inbox-reader-head">
                    {railCollapsed && fullWidthMode && (
                      <button
                        type="button"
                        className="inbox-icon-btn"
                        onClick={toggleRail}
                        aria-label="Show inbox sidebar"
                        title="Show sidebar"
                      >
                        <PanelLeftOpen size={15} strokeWidth={1.8} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`inbox-icon-btn${fullWidthMode ? " inbox-back-always" : " inbox-back"}`}
                      onClick={close}
                      aria-label={`Back to ${view.label}`}
                      title={`Back to ${view.label} (Esc)`}
                    >
                      <ArrowLeft size={16} />
                    </button>
                    <InboxAvatar name={openItem.name} size={32} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="inbox-reader-name">{openItem.name}</div>
                      <div className="inbox-reader-meta">
                        <ChannelIcon channel={openItem.channel} size={13} />
                        <span>{openItem.address ?? CHANNEL_NAME[openItem.channel]}</span>
                      </div>
                    </div>

                    <div className="inbox-reader-actions">
                      {fullWidthMode && visible.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="inbox-icon-btn"
                            disabled={!prevItem}
                            onClick={() => prevItem && open(prevItem.key)}
                            aria-label="Previous message (k)"
                            title="Previous (k)"
                          >
                            <ChevronUp size={16} />
                          </button>
                          <button
                            type="button"
                            className="inbox-icon-btn"
                            disabled={!nextItem}
                            onClick={() => nextItem && open(nextItem.key)}
                            aria-label="Next message (j)"
                            title="Next (j)"
                          >
                            <ChevronDown size={16} />
                          </button>
                        </>
                      )}
                      {markable(openItem) && (
                        <button
                          type="button"
                          className="inbox-icon-btn"
                          onClick={() => void markRead([openItem.key])}
                          aria-label="Mark read (e)"
                          title="Mark read (e)"
                        >
                          <MailOpen size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`inbox-icon-btn inbox-split-toggle${splitView ? " is-active" : ""}`}
                        onClick={toggleSplit}
                        aria-pressed={splitView}
                        aria-label={splitView ? "Switch to full-width reader" : "Switch to split pane view"}
                        title={splitView ? "Full-width view" : "Split view"}
                      >
                        <Columns2 size={15} strokeWidth={1.8} />
                      </button>
                      {splitView && (
                        <button type="button" className="inbox-icon-btn inbox-close" onClick={close} aria-label="Close">
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  </header>

                  {openItem.type !== "review" && (
                    <ContactStrip
                      ctx={ctx}
                      memberLabel={memberLabel}
                      canAddLead={openItem.bucket === "people"}
                      onAdded={(leadId) => {
                        patch(openItem.key, { contact: { type: "lead", id: leadId } });
                        contactContextAction({ contact: { type: "lead", id: leadId }, name: openItem.name, email: openItem.address }).then(setCtx);
                      }}
                    />
                  )}

                  {openItem.type === "review" && openItem.review ? (
                    <ReviewReader
                      review={openItem.review}
                      reviewer={openItem.name}
                      at={openItem.at}
                      focusReplyToken={replyToken}
                      onOpened={() => {
                        if (openItem.unread) {
                          patch(openItem.key, { unread: false });
                          markReviewReadAction([openItem.review!.id]);
                        }
                      }}
                      onReplied={(text) =>
                        patch(openItem.key, {
                          needsReply: false,
                          outbound: true,
                          snippet: `You replied: ${text}`,
                          review: { ...openItem.review!, reply: text, repliedAt: Date.now() },
                        })
                      }
                    />
                  ) : openItem.type === "email" && openItem.threadId ? (
                    <EmailReader
                      threadId={openItem.threadId}
                      expectReply={openItem.bucket === "people"}
                      focusReplyToken={replyToken}
                      onLoaded={() => patch(openItem.key, { unread: false })}
                    />
                  ) : openItem.type === "conversation" && openItem.conv ? (
                    <ConversationReader
                      kind={openItem.conv.kind}
                      contactId={openItem.conv.contactId}
                      focusReplyToken={replyToken}
                      onLoaded={() => patch(openItem.key, { unread: false })}
                      onSent={(text, channel) =>
                        patch(openItem.key, {
                          snippet: `You: ${text}`,
                          outbound: true,
                          at: Date.now(),
                          unread: false,
                          needsReply: false,
                          channel,
                          conv: openItem.conv ? { ...openItem.conv, aiPriority: null } : null,
                        })
                      }
                    />
                  ) : (
                    <SentEmail item={openItem} fallbackFromEmail={connectedEmail} />
                  )}
                </div>

                {openItem.type !== "review" && (
                  <ContactPanel
                    ctx={ctx}
                    memberLabel={memberLabel}
                    canAddLead={openItem.bucket === "people"}
                    onAdded={(leadId) => {
                      patch(openItem.key, { contact: { type: "lead", id: leadId } });
                      contactContextAction({ contact: { type: "lead", id: leadId }, name: openItem.name, email: openItem.address }).then(setCtx);
                    }}
                  />
                )}
              </div>
            )}
          </section>
        )}
      </div>

      <ComposeEmailModal
        open={composeOpen}
        onOpenChange={setComposeOpen}
        fromEmail={connectedEmail}
        suggestions={recentAddresses}
        onSent={() => router.refresh()}
      />
    </>
  );
}

function ComposeEmailModal({
  open,
  onOpenChange,
  fromEmail,
  suggestions,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fromEmail: string | null;
  suggestions: string[];
  onSent: () => void;
}) {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, startSend] = useTransition();

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (sending) return;
    startSend(async () => {
      const res = await composeEmailAction({ to, subject, body });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Email sent");
      setTo("");
      setSubject("");
      setBody("");
      onOpenChange(false);
      onSent();
    });
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="inbox-compose-overlay" />
        <DialogPrimitive.Content className="inbox-compose-dialog" aria-describedby={undefined}>
          <div className="inbox-compose-head">
            <DialogPrimitive.Title className="inbox-compose-title">New message</DialogPrimitive.Title>
            <DialogPrimitive.Close className="inbox-icon-btn" aria-label="Close">
              <X size={16} />
            </DialogPrimitive.Close>
          </div>

          <form onSubmit={submit} className="inbox-compose-form">
            {fromEmail && (
              <div className="inbox-compose-field">
                <span className="inbox-compose-k">From</span>
                <span className="inbox-compose-static">{fromEmail}</span>
              </div>
            )}
            <label className="inbox-compose-field">
              <span className="inbox-compose-k">To</span>
              <input
                type="email"
                list="inbox-compose-contacts"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="name@example.com"
                required
                autoFocus
              />
              <datalist id="inbox-compose-contacts">
                {suggestions.map((addr) => (
                  <option key={addr} value={addr} />
                ))}
              </datalist>
            </label>
            <label className="inbox-compose-field">
              <span className="inbox-compose-k">Subject</span>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                required
              />
            </label>
            <textarea
              className="inbox-compose-body"
              rows={9}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write your message..."
              required
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="inbox-compose-foot">
              <span className="inbox-compose-hint">Cmd+Enter to send</span>
              <div className="inbox-compose-btns">
                <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={sending || !to.trim() || !subject.trim() || !body.trim()}>
                  <Send size={13} />
                  {sending ? "Sending..." : "Send"}
                </Button>
              </div>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** A rail row for a channel this account has not set up yet. */
function ConnectLink({ href, label, channels, isAdmin }: { href: string; label: string; channels: InboxChannel[]; isAdmin: boolean }) {
  const inner = (
    <>
      <span className="inbox-connect-icons">
        {channels.map((ch) => (
          <ChannelIcon key={ch} channel={ch} size={15} />
        ))}
      </span>
      <span className="inbox-rail-label-text">{label}</span>
      {isAdmin && <Plus size={13} className="inbox-connect-plus" />}
    </>
  );
  return isAdmin ? (
    <Link href={href} className="inbox-rail-item inbox-rail-connect">
      {inner}
    </Link>
  ) : (
    <span className="inbox-rail-item inbox-rail-connect is-static" title="An admin can connect this in Settings">
      {inner}
    </span>
  );
}

function Row({
  item: i,
  memberLabel,
  compact,
  isSentView,
  priorityMeta,
  receiptAmount,
  isReceiptView,
  active,
  cursor,
  checked,
  selecting,
  canMarkRead,
  onOpen,
  onCheck,
  onQuickMarkRead,
}: {
  item: InboxItem;
  memberLabel: string;
  compact: boolean;
  isSentView: boolean;
  priorityMeta: PriorityMeta | null;
  receiptAmount: string | null;
  isReceiptView: boolean;
  active: boolean;
  cursor: boolean;
  checked: boolean;
  selecting: boolean;
  canMarkRead: boolean;
  onOpen: () => void;
  onCheck: () => void;
  onQuickMarkRead: () => void;
}) {
  const displayName = isSentView && i.outbound ? i.name : i.name;
  const hasSubject = Boolean(i.subject);
  const snippetText = i.snippet?.trim() ?? "";

  return (
    <div
      role="button"
      tabIndex={0}
      data-key={i.key}
      className={`inbox-row${compact ? " inbox-row--compact" : " inbox-row--macro"}${i.unread ? " is-unread" : ""}${cursor && !active ? " is-cursor" : ""}${selecting ? " is-selecting" : ""}`}
      aria-current={active ? "true" : undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen();
      }}
    >
      {/* Col 1: Macro glowing unread dot */}
      <span className="inbox-row-dot-slot" aria-hidden>
        {i.unread && <span className="inbox-row-dot-macro" />}
      </span>

      {/* Col 2: Channel icon / hover checkbox */}
      <span className="inbox-row-ch">
        <span className="inbox-row-ch-ic">
          <ChannelIcon channel={i.channel} size={15} />
        </span>
        <label className="inbox-row-check" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={checked} onChange={onCheck} aria-label={`Select ${i.name}`} />
        </label>
      </span>

      {/* Col 3: Sender */}
      <span
        className="inbox-row-sender"
        title={
          i.channel === "email" && i.outbound && i.fromAddress
            ? `From ${i.fromAddress} -> To ${i.address ?? i.name}`
            : i.address && i.address !== i.name
              ? `${i.name} <${i.address}>`
              : i.name
        }
      >
        <span className="inbox-row-name">{displayName}</span>
        {i.messageCount > 1 && <span className="inbox-row-n">{i.messageCount}</span>}
      </span>

      {/* Col 4: Single-line subject + snippet */}
      <span className="inbox-row-preview">
        {hasSubject ? (
          <>
            <span className="inbox-row-subject">{i.subject}</span>
            {snippetText && <span className="inbox-row-snippet">{snippetText}</span>}
          </>
        ) : (
          <span className={i.unread ? "inbox-row-subject" : "inbox-row-snippet"}>{snippetText || " "}</span>
        )}
      </span>

      {/* Col 5: Priority status + 5-bar urgency meter, Receipt amount, or subtle inline tags */}
      <span className="inbox-row-meta">
        {priorityMeta ? (
          <>
            <span className={`inbox-focus-tag inbox-focus-tag--${priorityMeta.kind}`}>
              <span className="inbox-focus-dot" aria-hidden />
              {priorityMeta.label}
            </span>
            <span
              className="inbox-focus-score tabular"
              title={`Priority score ${priorityMeta.score} out of 99`}
            >
              {priorityMeta.score}
            </span>
            <span
              className="inbox-signal-bars"
              data-tone={priorityMeta.tone}
              aria-label={`Priority ${priorityMeta.bars} of 5`}
            >
              {[1, 2, 3, 4, 5].map((bar) => (
                <span
                  key={bar}
                  className={`inbox-signal-bar${bar <= priorityMeta.bars ? " is-on" : ""}`}
                />
              ))}
            </span>
          </>
        ) : isReceiptView ? (
          receiptAmount ? (
            <span className="inbox-receipt-amt tabular">{receiptAmount}</span>
          ) : (
            <span className="inbox-receipt-tag">Receipt</span>
          )
        ) : (
          <>
            {i.conv?.aiPriority === "high" && <span className="inbox-pill inbox-pill--urgent">Urgent</span>}
            {i.failed && <span className="inbox-pill inbox-pill--urgent">Not sent</span>}
            {i.isBulkAuto && <span className="inbox-pill inbox-pill--auto">Auto</span>}
            {i.review && <Stars rating={i.review.rating} size={11} />}
            {i.contact && !i.contact.inboxOnly && (
              <span className={`inbox-pill inbox-pill--${i.contact.type}`}>
                {i.contact.type === "client" ? memberLabel : "Lead"}
              </span>
            )}
          </>
        )}
      </span>

      {/* Col 6: Time or hover quick mark-read */}
      <span className="inbox-row-end">
        <span className="inbox-row-time">{listTime(i.at)}</span>
        {canMarkRead && (
          <button
            type="button"
            className="inbox-row-quick-read"
            onClick={(e) => {
              e.stopPropagation();
              onQuickMarkRead();
            }}
            aria-label="Mark as read"
            title="Mark as read (e)"
          >
            <MailOpen size={14} />
          </button>
        )}
      </span>
    </div>
  );
}

function SentEmail({ item, fallbackFromEmail }: { item: InboxItem; fallbackFromEmail: string | null }) {
  const fromEmail = item.fromAddress || fallbackFromEmail;
  return (
    <div className="inbox-reader-body">
      <div className="inbox-reader-scroll">
        <h2 className="inbox-subject">{item.subject || "(no subject)"}</h2>
        <article className="inbox-msg is-open">
          <div className="inbox-msg-head" style={{ cursor: "default" }}>
            <InboxAvatar name="You" size={30} />
            <span className="inbox-msg-from">
              <span className="inbox-msg-from-top">
                <strong>You</strong>
                {fromEmail && <span className="inbox-msg-addr">&lt;{fromEmail}&gt;</span>}
              </span>
              <span>
                {fromEmail ? `From ${fromEmail} · ` : ""}
                To {item.address}
              </span>
            </span>
            <span className="inbox-msg-time">{fullTime(item.at)}</span>
          </div>
          <div className="inbox-msg-text">{item.body ?? item.snippet}</div>
        </article>
        {item.failed && <p className="inbox-flag inbox-flag--danger" style={{ marginTop: 12 }}>This email was not delivered.</p>}
      </div>
    </div>
  );
}

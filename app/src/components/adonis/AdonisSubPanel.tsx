"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpenText,
  Inbox,
  PanelLeftClose,
  Plus,
  Repeat2,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";

import type { ConversationSummary } from "@/lib/agents/conversationModel";
import { filterHistory, groupHistory, historyTimeLabel } from "./chat/history";
import type { AdonisWorkspaceTab } from "./AdonisView";

export interface AdonisSubPanelProps {
  tab: AdonisWorkspaceTab;
  onSelectTab: (tab: AdonisWorkspaceTab) => void;
  conversations: ConversationSummary[];
  activeId: string;
  isEmptyChat: boolean;
  onNewChat: () => void;
  onOpenChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  queueCount: number;
  isAdmin: boolean;
  onCollapse: () => void;
  /** Mobile drawer mode when opened from the compact mobile header. */
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

/**
 * Macro-style 240px left Adonis sub-panel flush beside the 54px primary rail:
 * - Header: "Adonis" + Search toggle + Panel collapse
 * - Full-width "+ New" button
 * - Live Conversations list grouped by Today / Yesterday / Earlier
 * - Pinned footer links: Action Queue (with glowing emerald dot + count),
 *   Routines, Studio Memory, and admin-only Model & cap.
 */
export function AdonisSubPanel({
  tab,
  onSelectTab,
  conversations,
  activeId,
  isEmptyChat,
  onNewChat,
  onOpenChat,
  onDeleteChat,
  queueCount,
  isAdmin,
  onCollapse,
  mobileOpen = false,
  onCloseMobile,
}: AdonisSubPanelProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNow(Date.now());
  }, [conversations]);

  useEffect(() => {
    if (!searchOpen) {
      setQuery("");
      return;
    }
    const timer = setTimeout(() => searchInputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [searchOpen]);

  const at = now ?? 0;
  const groups = groupHistory(filterHistory(conversations, query), at || Date.now());

  function handleSelectChat(id: string) {
    onOpenChat(id);
    onCloseMobile?.();
  }

  function handleNew() {
    onNewChat();
    onCloseMobile?.();
  }

  function handleTab(next: AdonisWorkspaceTab) {
    onSelectTab(next);
    onCloseMobile?.();
  }

  return (
    <>
      {mobileOpen && (
        <div
          className="adonis-sub-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`adonis-subpanel${mobileOpen ? " is-mobile-open" : ""}`}
        aria-label="Adonis workspace"
      >
        <div className="adonis-sub-head">
          <span className="adonis-sub-title">Adonis</span>
          <div className="adonis-sub-head-actions">
            <button
              type="button"
              className="adonis-sub-icon-btn"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label={searchOpen ? "Close search" : "Search conversations"}
              aria-pressed={searchOpen}
              title="Search conversations"
            >
              {searchOpen ? <X size={15} strokeWidth={1.8} /> : <Search size={15} strokeWidth={1.8} />}
            </button>
            <button
              type="button"
              className="adonis-sub-icon-btn adonis-sub-collapse-desktop"
              onClick={onCollapse}
              aria-label="Hide Adonis panel"
              title="Hide panel"
            >
              <PanelLeftClose size={15} strokeWidth={1.8} />
            </button>
            {mobileOpen && onCloseMobile && (
              <button
                type="button"
                className="adonis-sub-icon-btn adonis-sub-close-mobile"
                onClick={onCloseMobile}
                aria-label="Close panel"
              >
                <X size={16} strokeWidth={1.9} />
              </button>
            )}
          </div>
        </div>

        <div className="adonis-sub-cta-wrap">
          <button type="button" className="adonis-sub-new" onClick={handleNew}>
            <Plus size={14} strokeWidth={2} aria-hidden />
            <span>New</span>
          </button>
        </div>

        {searchOpen && (
          <div className="adonis-sub-search-wrap">
            <label className="adonis-sub-search">
              <Search size={13} strokeWidth={1.8} aria-hidden />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearchOpen(false);
                }}
                placeholder="Search conversations"
                aria-label="Search conversations"
              />
            </label>
          </div>
        )}

        <div className="adonis-sub-sec-head">
          <span>Conversations</span>
        </div>

        <div className="adonis-sub-list" role="region" aria-label="Conversations">
          {groups.length === 0 ? (
            <div className="adonis-sub-empty">
              {query.trim() ? "No matching conversations." : "No conversations yet."}
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.label} className="adonis-sub-group">
                <div className="adonis-sub-group-label">{g.label}</div>
                {g.items.map((c) => {
                  const active = tab === "chat" && !isEmptyChat && c.id === activeId;
                  return (
                    <div
                      key={c.id}
                      className={`adonis-sub-conv${active ? " is-active" : ""}`}
                    >
                      <button
                        type="button"
                        className="adonis-sub-conv-btn"
                        onClick={() => handleSelectChat(c.id)}
                        aria-current={active ? "page" : undefined}
                      >
                        <span className="adonis-sub-conv-title">
                          {c.title || "Untitled"}
                        </span>
                        {c.running ? (
                          <span className="adonis-sub-live">Working</span>
                        ) : (
                          <span className="adonis-sub-time">
                            {at ? historyTimeLabel(c.updatedAt, at) : ""}
                          </span>
                        )}
                      </button>
                      {!c.running && (
                        <button
                          type="button"
                          className="adonis-sub-conv-del"
                          onClick={() => onDeleteChat(c.id)}
                          aria-label={`Delete ${c.title || "this chat"}`}
                          title="Delete"
                        >
                          <Trash2 size={13} strokeWidth={1.8} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="adonis-sub-foot">
          <button
            type="button"
            className={`adonis-sub-foot-item${tab === "queue" ? " is-active" : ""}`}
            onClick={() => handleTab("queue")}
            aria-current={tab === "queue" ? "page" : undefined}
          >
            <Inbox size={15} strokeWidth={1.75} aria-hidden />
            <span className="adonis-sub-foot-label">Action Queue</span>
            {queueCount > 0 && (
              <span className="adonis-sub-foot-badge tabular">
                <span className="adonis-sub-foot-dot" aria-hidden />
                {queueCount > 99 ? "99+" : queueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`adonis-sub-foot-item${tab === "routines" ? " is-active" : ""}`}
            onClick={() => handleTab("routines")}
            aria-current={tab === "routines" ? "page" : undefined}
          >
            <Repeat2 size={15} strokeWidth={1.75} aria-hidden />
            <span className="adonis-sub-foot-label">Routines</span>
          </button>

          <button
            type="button"
            className={`adonis-sub-foot-item${tab === "memory" ? " is-active" : ""}`}
            onClick={() => handleTab("memory")}
            aria-current={tab === "memory" ? "page" : undefined}
          >
            <BookOpenText size={15} strokeWidth={1.75} aria-hidden />
            <span className="adonis-sub-foot-label">Studio Memory</span>
          </button>

          {isAdmin && (
            <Link href="/agents" className="adonis-sub-foot-item">
              <Settings size={15} strokeWidth={1.75} aria-hidden />
              <span className="adonis-sub-foot-label">Model &amp; cap</span>
            </Link>
          )}
        </div>
      </aside>
    </>
  );
}

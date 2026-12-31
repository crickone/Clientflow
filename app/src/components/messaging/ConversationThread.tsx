"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Send } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Input";
import { isMediaPlaceholder, type MessageMedia } from "@/lib/inbox/mediaModel";
import { MessageBody } from "./MessageBody";
import { AttachButton, AttachmentTray, DropHint } from "./AttachmentTray";
import { useAttachments, type SendOutcome } from "./useAttachments";

export interface ThreadMessage {
  id: number;
  direction: "outbound" | "inbound" | "note";
  channel: string | null;
  content: string;
  status?: string | null;
  aiGenerated?: boolean;
  sentAt?: Date | string | null;
  createdAt: Date | string;
  /** Photos, video, voice notes and files that came with it. */
  media?: MessageMedia[];
  /** Why a failed message did not go (a refused file), shown under it. */
  error?: string | null;
}

/**
 * Reusable conversation thread, laid out like the chat apps it mirrors: their
 * messages on the left, yours on the right, notes centred, a day divider when
 * the date changes, newest at the bottom with the composer under it.
 * Presentational -- the parent owns the send (`onSend`) and message state.
 * The composer takes files too (paperclip, drop, paste): `onSend` gets the
 * text and the attachment tickets, and returns false when the send failed so
 * the text and files stay for another try.
 * Used by the inbox and the client profile.
 */
const dayKey = (d: Date) => d.toLocaleDateString("en-IE", { timeZone: "Europe/Dublin" });
const dayLabel = (d: Date) => {
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000));
  const k = dayKey(d);
  if (k === today) return "Today";
  if (k === yesterday) return "Yesterday";
  return d.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Dublin" });
};
const timeLabel = (d: Date) => d.toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });

export function ConversationThread({
  messages,
  canSend,
  sending,
  onSend,
  emptyHint = "No messages yet.",
  seedText,
  channelLabel = "WhatsApp",
  note,
  noteLink,
  fill = false,
  composerRef,
  aboveComposer,
}: {
  messages: ThreadMessage[];
  canSend: boolean;
  sending: boolean;
  /**
   * Returns false (or a failed outcome) when nothing went, so the text and
   * files stay. A send's outcome (`{ ok, failedFiles }`) also keeps any file
   * that was refused while the rest went, and marks expired tickets.
   */
  onSend: (text: string, attachments: string[]) => void | boolean | SendOutcome | Promise<boolean | void | SendOutcome>;
  emptyHint?: string;
  seedText?: string;
  /** The channel the reply goes out on, for the placeholder and button. */
  channelLabel?: string;
  /** Shown under the composer: why sending is off, or a channel caveat. */
  note?: string | null;
  /** A place to reply instead, shown after the note. */
  noteLink?: { label: string; href: string } | null;
  /** Fill the parent's height (the inbox reading pane) instead of capping at 62vh. */
  fill?: boolean;
  /** Lets the inbox focus the composer from a keyboard shortcut. */
  composerRef?: Ref<HTMLTextAreaElement>;
  /** Optional contextual strip (e.g. SmartActionsBar) rendered right above the composer. */
  aboveComposer?: ReactNode;
}) {
  const [text, setText] = useState("");
  const att = useAttachments({ disabled: !canSend });
  const scroller = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);
  const inFlight = useRef(false);
  // Lets the parent drop an AI draft into the composer ("Edit" on the draft bar).
  useEffect(() => {
    if (seedText) setText(seedText);
  }, [seedText]);
  // Newest at the bottom, like the apps: land there, and follow new messages.
  const lastMsgId = messages[messages.length - 1]?.id ?? 0;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    pinnedToBottom.current = true;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, lastMsgId]);

  async function send() {
    const t = text.trim();
    // One send at a time: the files stay in the tray until it answers, so a
    // second Enter before `sending` re-renders would send them twice.
    if (inFlight.current || !att.readyWith(t)) return;
    const tokens = att.tokens;
    const sentItems = att.ready;
    setText("");
    inFlight.current = true;
    let result: Awaited<ReturnType<typeof onSend>>;
    try {
      result = await onSend(t, tokens);
    } finally {
      inFlight.current = false;
    }
    const outcome: SendOutcome =
      result === false ? { ok: false, error: "" } : result && typeof result === "object" ? result : { ok: true };
    if (!outcome.ok) {
      // Keep what was written; the files stay in the tray (expired ones marked).
      setText((now) => (now.trim() ? now : t));
    }
    att.afterSend(sentItems, outcome);
  }

  let lastDay = "";

  return (
    <Card
      style={{
        padding: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        ...(fill ? { flex: 1, minHeight: 0, border: 0, borderRadius: 0, boxShadow: "none", background: "transparent" } : {}),
      }}
    >
      <div
        ref={scroller}
        onScroll={() => {
          const el = scroller.current;
          if (!el) return;
          pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        onLoadCapture={() => {
          const el = scroller.current;
          if (el && pinnedToBottom.current) el.scrollTop = el.scrollHeight;
        }}
        style={{
          ...(fill ? { flex: 1, minHeight: 0 } : { maxHeight: "min(62vh, 640px)", minHeight: 240 }),
          overflowY: "auto",
          padding: "18px 18px 8px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        {messages.length === 0 ? (
          <div style={{ margin: "auto", color: "var(--text-tertiary)", fontSize: 14 }}>{emptyHint}</div>
        ) : (
          messages.map((m) => {
            const at = new Date((m.sentAt ?? m.createdAt) as string | Date);
            const k = dayKey(at);
            const divider = k !== lastDay ? dayLabel(at) : null;
            lastDay = k;
            const inbound = m.direction === "inbound";
            const isNote = m.direction === "note";
            const failed = m.status === "failed";
            return (
              <div key={m.id} style={{ display: "contents" }}>
                {divider && (
                  <div style={{ alignSelf: "center", margin: "10px 0 6px", fontSize: 11, color: "var(--text-tertiary)", letterSpacing: "0.04em" }}>{divider}</div>
                )}
                {isNote ? (
                  <div style={{ alignSelf: "center", maxWidth: "80%", margin: "6px 0", fontSize: 12.5, color: "var(--text-tertiary)", textAlign: "center", whiteSpace: "pre-wrap" }}>
                    {m.media?.length ? <MessageBody content={m.content} media={m.media} /> : m.content}
                  </div>
                ) : (
                  <div style={{ alignSelf: inbound ? "flex-start" : "flex-end", maxWidth: "78%", display: "flex", flexDirection: "column", alignItems: inbound ? "flex-start" : "flex-end", margin: "3px 0" }}>
                    <div
                      style={{
                        padding: m.media?.length ? 4 : "9px 13px",
                        borderRadius: 18,
                        borderBottomLeftRadius: inbound ? 6 : 18,
                        borderBottomRightRadius: inbound ? 18 : 6,
                        background: inbound ? "var(--surface-2)" : "var(--accent)",
                        color: inbound ? "var(--text-primary)" : "var(--accent-contrast)",
                        fontSize: 14,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        opacity: failed ? 0.6 : 1,
                      }}
                    >
                      {m.media?.length ? (
                        <div style={{ display: "grid", gap: 0 }}>
                          <MessageBody content="" media={m.media} />
                          {m.content.trim() && !isMediaPlaceholder(m.content) && <div style={{ padding: "6px 9px 5px" }}>{m.content}</div>}
                        </div>
                      ) : (
                        m.content
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 3, fontSize: 10.5, color: "var(--text-tertiary)" }}>
                      {m.aiGenerated && !inbound && <span>AI</span>}
                      <span>{timeLabel(at)}</span>
                      {m.status && m.status !== "sent" && !inbound && (
                        <Badge tone={failed ? "red" : "neutral"}>{failed ? "Not delivered" : m.status}</Badge>
                      )}
                    </div>
                    {failed && m.error && !inbound && (
                      <div className="at-failed" style={{ marginTop: 2, maxWidth: 320, textAlign: "right" }}>
                        Not sent: {m.error}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {aboveComposer}

      <div className="at-dropzone" {...att.dropProps} style={{ borderTop: "1px solid var(--hairline)", padding: 12, display: "grid", gap: 8 }}>
        <DropHint att={att} />
        <AttachmentTray att={att} />
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
          <AttachButton att={att} disabled={!canSend || sending} />
          <Textarea
            ref={composerRef}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line -- as in the chat apps.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canSend && !sending) void send();
              }
            }}
            placeholder={canSend ? `Message on ${channelLabel}` : note ?? "No phone number on file."}
            disabled={!canSend}
            style={{ flex: 1, resize: "none" }}
          />
          <Button onClick={() => void send()} disabled={!canSend || sending || !att.readyWith(text)} aria-label={`Send on ${channelLabel}`}>
            <Send size={14} />
            {sending ? "Sending" : "Send"}
          </Button>
        </div>
        {note && (
          <span style={{ fontSize: 12, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
            {note}
            {noteLink ? (
              <>
                {" "}
                <a href={noteLink.href} target="_blank" rel="noreferrer" style={{ color: "var(--text-primary)", textDecoration: "underline" }}>
                  {noteLink.label}
                </a>
              </>
            ) : null}
          </span>
        )}
      </div>
    </Card>
  );
}

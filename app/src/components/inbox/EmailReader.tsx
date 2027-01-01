"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Send, Sparkles, Reply } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Input";
import { draftEmailReplyAction, loadEmailThreadAction, replyEmailAction } from "@/app/communication/actions";
import type { EmailMessageRow } from "@/lib/gmail";
import { cleanSnippet, decodeEntities, displaySender } from "@/lib/inbox/emailDisplay";
import { InboxAvatar } from "./ContactCard";
import { fullTime } from "./format";
import { MessageBody as FilesBody } from "@/components/messaging/MessageBody";
import { AttachButton, AttachmentTray, DropHint } from "@/components/messaging/AttachmentTray";
import { useAttachments } from "@/components/messaging/useAttachments";

/**
 * An email thread in the reading pane. Older messages fold to one line (the
 * latest, and anything unread, stay open), the reply box sits at the bottom,
 * and Adonis can write a first draft into it. Nothing sends without the Send
 * button.
 */
export function EmailReader({
  threadId,
  expectReply,
  onLoaded,
  focusReplyToken,
}: {
  threadId: string;
  /** People mail opens with the reply box ready; notifications keep it folded. */
  expectReply: boolean;
  onLoaded: () => void;
  /** Bumped by the "r" shortcut. */
  focusReplyToken: number;
}) {
  const [messages, setMessages] = useState<EmailMessageRow[] | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [composing, setComposing] = useState(expectReply);
  const [reply, setReply] = useState("");
  const [sending, startSend] = useTransition();
  const [drafting, startDraft] = useTransition();
  const aiDraftRef = useRef<string | null>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const att = useAttachments({ disabled: !messages });

  async function load() {
    const res = await loadEmailThreadAction(threadId);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setMessages(res.messages);
    const keep = new Set<number>();
    res.messages.forEach((m, i) => {
      if (i === res.messages.length - 1 || (m.direction === "in" && !m.isRead)) keep.add(m.id);
    });
    setOpen(keep);
    onLoaded();
  }

  useEffect(() => {
    setMessages(null);
    setReply("");
    aiDraftRef.current = null;
    att.clear();
    setComposing(expectReply);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  useEffect(() => {
    if (!focusReplyToken) return;
    setComposing(true);
    requestAnimationFrame(() => replyRef.current?.focus());
  }, [focusReplyToken]);

  // Land on the newest message.
  useEffect(() => {
    const el = scroller.current;
    if (el && messages) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const last = messages?.[messages.length - 1];
  const replyTo = last ? (last.direction === "in" ? displaySender(last.fromName, last.fromEmail).email : last.toEmail) : null;
  const subject = decodeEntities(last?.subject ?? "") || "(no subject)";

  const canSend = !!messages && att.readyWith(reply);

  function send() {
    if (!last || !att.readyWith(reply)) return;
    const tokens = att.tokens;
    const sentItems = att.ready;
    const originalAiDraft = aiDraftRef.current ?? undefined;
    startSend(async () => {
      const res = await replyEmailAction(last.id, reply, tokens.length ? tokens : undefined, originalAiDraft);
      att.afterSend(sentItems, res);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      aiDraftRef.current = null;
      toast.success(res.learned ? "Reply sent — Adonis learned from your edit" : "Reply sent");
      setReply("");
      await load();
    });
  }

  function draft() {
    startDraft(async () => {
      const res = await draftEmailReplyAction(threadId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      aiDraftRef.current = res.text;
      setComposing(true);
      setReply(res.text);
      requestAnimationFrame(() => replyRef.current?.focus());
    });
  }

  return (
    <div className="inbox-reader-body">
      <div className="inbox-reader-scroll" ref={scroller}>
        <h2 className="inbox-subject">{subject}</h2>
        {!messages ? (
          <div style={{ display: "grid", gap: 10, marginTop: 18 }} aria-hidden>
            <div className="skeleton" style={{ height: 54, borderRadius: 12 }} />
            <div className="skeleton" style={{ height: 180, borderRadius: 12 }} />
          </div>
        ) : (
          <div className="inbox-thread">
            {messages.map((m) => (
              <EmailMessage
                key={m.id}
                m={m}
                expanded={open.has(m.id)}
                onToggle={() =>
                  setOpen((s) => {
                    const n = new Set(s);
                    if (n.has(m.id)) n.delete(m.id);
                    else n.add(m.id);
                    return n;
                  })
                }
              />
            ))}
          </div>
        )}
      </div>

      <div className={composing ? "inbox-composer at-dropzone" : "inbox-composer"} {...(composing ? att.dropProps : {})}>
        {composing ? (
          <>
            <DropHint att={att} />
            <div className="inbox-composer-to">
              To <strong>{replyTo ?? "..."}</strong>
            </div>
            <Textarea
              ref={replyRef}
              rows={4}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Write a reply"
              disabled={sending || !messages}
              style={{ resize: "vertical", minHeight: 96 }}
            />
            <AttachmentTray att={att} />
            <div className="inbox-composer-actions">
              <AttachButton att={att} disabled={sending || !messages} />
              <Button variant="outline" size="sm" onClick={draft} loading={drafting} disabled={!messages || sending}>
                <Sparkles size={14} /> {reply.trim() ? "Redraft with Adonis" : "Draft with Adonis"}
              </Button>
              <span className="inbox-composer-hint">Cmd + Enter to send</span>
              <Button size="sm" onClick={send} loading={sending} disabled={!canSend}>
                <Send size={14} /> Send
              </Button>
            </div>
          </>
        ) : (
          <div className="inbox-composer-actions">
            <Button variant="outline" size="sm" onClick={() => setComposing(true)} disabled={!messages}>
              <Reply size={14} /> Reply
            </Button>
            <Button variant="ghost" size="sm" onClick={draft} loading={drafting} disabled={!messages}>
              <Sparkles size={14} /> Draft with Adonis
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function sendingDomainOf(messageId: string | null | undefined, fromEmail: string): string | null {
  if (!messageId) return null;
  const m = /@([a-z0-9.-]+)>/i.exec(messageId) ?? /@([a-z0-9.-]+)$/i.exec(messageId);
  const msgDomain = m?.[1]?.toLowerCase() ?? null;
  if (!msgDomain) return null;
  const fromDomain = fromEmail.split("@")[1]?.toLowerCase() ?? "";
  // Surface Mailgun / sending subdomains (e.g. mg.optimalhealthatinspire.ie)
  // when they differ from the visible From domain so operators can see how it went out.
  if (fromDomain && msgDomain !== fromDomain && msgDomain.endsWith(`.${fromDomain}`)) {
    return msgDomain;
  }
  return null;
}

function EmailMessage({ m, expanded, onToggle }: { m: EmailMessageRow; expanded: boolean; onToggle: () => void }) {
  const out = m.direction === "out";
  const sender = displaySender(m.fromName, m.fromEmail);
  const senderEmail = sender.email || (m.fromEmail ?? "").trim();
  const displayName = out ? (m.fromName?.trim() || "You") : sender.name;
  const viaDomain = out ? sendingDomainOf(m.gmailMessageId, senderEmail) : null;
  const toEmail = (m.toEmail ?? "").trim();
  const showAddrBesideName = Boolean(senderEmail && senderEmail.toLowerCase() !== displayName.toLowerCase());
  const metaParts: string[] = [];
  if (senderEmail) metaParts.push(`From ${senderEmail}`);
  if (viaDomain) metaParts.push(`via ${viaDomain}`);
  if (toEmail) metaParts.push(`To ${toEmail}`);

  return (
    <article className={`inbox-msg${expanded ? " is-open" : ""}`}>
      <button type="button" className="inbox-msg-head" onClick={onToggle} aria-expanded={expanded}>
        <InboxAvatar name={out ? "You" : sender.name} size={30} />
        <span className="inbox-msg-from">
          <span className="inbox-msg-from-top">
            <strong>{displayName}</strong>
            {showAddrBesideName && <span className="inbox-msg-addr">&lt;{senderEmail}&gt;</span>}
          </span>
          <span>{metaParts.join(" · ") || (out ? `To ${toEmail}` : senderEmail)}</span>
        </span>
        <span className="inbox-msg-time">{fullTime(m.internalDate)}</span>
      </button>
      {expanded ? (
        <>
          <MessageBody html={m.bodyHtml} text={m.bodyText} snippet={m.snippet} />
          {m.media && (
            <div className="at-sent-files">
              <FilesBody content="" media={m.media} />
            </div>
          )}
        </>
      ) : (
        <div className="inbox-msg-snippet">{cleanSnippet(m.snippet ?? "")}</div>
      )}
    </article>
  );
}

/** Force every link in the email to open in a new browser tab (via <base>). */
function withNewTabLinks(html: string): string {
  const base = '<base target="_blank">';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (x) => x + base);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (x) => `${x}<head>${base}</head>`);
  return `<head>${base}</head>${html}`;
}

function MessageBody({ html, text, snippet }: { html: string | null; text: string | null; snippet: string | null }) {
  // Real email HTML in a sandboxed iframe (no scripts run, safe against
  // tracking/XSS) on white, since emails are written for a light background.
  // allow-popups* + <base target="_blank"> open links in a real new tab.
  if (html) {
    return (
      <div className="inbox-msg-html">
        <iframe
          title="Email body"
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={withNewTabLinks(html)}
          style={{ width: "100%", border: "none", display: "block", minHeight: 120 }}
          onLoad={(e) => {
            try {
              const doc = e.currentTarget.contentDocument;
              if (doc?.body) e.currentTarget.style.height = `${doc.body.scrollHeight + 24}px`;
            } catch {
              /* leave min-height */
            }
          }}
        />
      </div>
    );
  }
  return <div className="inbox-msg-text">{decodeEntities(text || snippet || "(no content)")}</div>;
}

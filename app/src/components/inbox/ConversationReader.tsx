"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, Check, Pencil, RefreshCw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ConversationThread, type ThreadMessage } from "@/components/messaging/ConversationThread";
import { SmartActionsBar } from "@/components/messaging/SmartActionsBar";
import { loadThreadAction, retriageAction, sendInboxMessageAction } from "@/app/communication/actions";
import type { ConversationDetail } from "@/lib/conversation";
import { failedFilesNote, type SendOutcome } from "@/components/messaging/attachmentsModel";

const CHANNEL_LABELS = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" } as const;

/**
 * A WhatsApp / Messenger / Instagram conversation in the reading pane: the AI
 * summary and flags, the staged AI reply (approve, edit or discard), and the
 * chat thread with its composer filling the rest of the pane.
 */
export function ConversationReader({
  kind,
  contactId,
  onSent,
  onLoaded,
  focusReplyToken,
}: {
  kind: "lead" | "client";
  contactId: number;
  onSent: (text: string, channel: "whatsapp" | "messenger" | "instagram") => void;
  /** The thread loaded, which marks it read on the server. */
  onLoaded?: () => void;
  focusReplyToken: number;
}) {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [sending, startSend] = useTransition();
  const [retriaging, startRetriage] = useTransition();
  const [draftDismissed, setDraftDismissed] = useState(false);
  const [seedText, setSeedText] = useState<string | undefined>(undefined);
  const aiDraftRef = useRef<string | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setDraftDismissed(false);
    setSeedText(undefined);
    aiDraftRef.current = null;
    loadThreadAction(kind, contactId).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setDetail(res.detail);
        aiDraftRef.current = res.detail.draft?.text ?? null;
        loadedRef.current?.();
      } else toast.error(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [kind, contactId]);

  useEffect(() => {
    if (focusReplyToken) composer.current?.focus();
  }, [focusReplyToken]);

  function handleSend(text: string, attachments: string[] = [], fromDraft = false): Promise<SendOutcome> {
    const originalAiDraft = fromDraft ? undefined : (aiDraftRef.current ?? undefined);
    return new Promise((resolve) => {
      startSend(async () => {
        const res = await sendInboxMessageAction(
          kind,
          contactId,
          text,
          attachments.length ? attachments : undefined,
          originalAiDraft,
        );
        if (!res.ok) {
          toast.error(res.error);
          resolve(res);
          return;
        }
        aiDraftRef.current = null;
        if (attachments.length) {
          // Each file is its own message (some may have been refused); show them as stored.
          const t = await loadThreadAction(kind, contactId);
          if (t.ok) setDetail({ ...t.detail, draft: null });
        } else {
          const now = new Date();
          const sent: ThreadMessage = { id: res.messageId, direction: "outbound", channel: res.channel, content: text, status: "sent", sentAt: now, createdAt: now };
          setDetail((prev) => (prev ? { ...prev, messages: [...prev.messages, sent], draft: null } : prev));
        }
        setDraftDismissed(true);
        onSent(text || "Sent a file", res.channel);
        const note = failedFilesNote(res.failed);
        if (note) toast.error(note);
        else if (res.learned) toast.success(`Sent on ${CHANNEL_LABELS[res.channel]} — Adonis learned from your edit.`);
        else toast.success(fromDraft ? "AI reply approved and sent." : `Sent on ${CHANNEL_LABELS[res.channel]}.`);
        resolve(res);
      });
    });
  }

  function retriage() {
    startRetriage(async () => {
      const res = await retriageAction(kind, contactId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const t = await loadThreadAction(kind, contactId);
      if (t.ok) {
        setDetail(t.detail);
        aiDraftRef.current = t.detail.draft?.text ?? null;
      }
      toast.success("Re-triaged.");
    });
  }

  if (!detail) {
    return (
      <div className="inbox-reader-body" aria-hidden>
        <div style={{ padding: 24, display: "grid", gap: 12 }}>
          <div className="skeleton" style={{ width: "60%", height: 40, borderRadius: 16 }} />
          <div className="skeleton" style={{ width: "45%", height: 40, borderRadius: 16, justifySelf: "end" }} />
          <div className="skeleton" style={{ width: "55%", height: 40, borderRadius: 16 }} />
        </div>
      </div>
    );
  }

  const channelLabel = detail.replyChannel ? CHANNEL_LABELS[detail.replyChannel] : "WhatsApp";
  const showDraft = !!detail.draft && !draftDismissed;

  return (
    <div className="inbox-reader-body">
      {(detail.aiSummary || detail.sensitive || detail.untriaged) && (
        <div className="inbox-conv-notes">
          {detail.aiSummary && (
            <div className="inbox-summary">
              <Sparkles size={12} /> <span>{detail.aiSummary}</span>
            </div>
          )}
          {detail.sensitive && (
            <div className="inbox-flag inbox-flag--danger">
              <AlertTriangle size={15} />
              <span>Flagged sensitive and held for you. The AI will never auto-reply to this; please handle it personally.</span>
            </div>
          )}
          {detail.untriaged && (
            <div className="inbox-flag">
              <span>This message was not triaged by the AI.</span>
              <Button size="sm" variant="outline" loading={retriaging} onClick={retriage}>
                <RefreshCw size={13} /> Re-run AI
              </Button>
            </div>
          )}
        </div>
      )}
      <ConversationThread
        fill
        composerRef={composer}
        messages={detail.messages}
        canSend={detail.canReply}
        sending={sending}
        onSend={handleSend}
        seedText={seedText}
        channelLabel={channelLabel}
        note={detail.replyNote}
        noteLink={detail.replyLink ?? null}
        aboveComposer={
          <>
            <SmartActionsBar
              kind={kind}
              contactId={contactId}
              messageSignal={detail.messages.length}
              onDraftReply={(reply) => {
                setSeedText(reply);
                setDraftDismissed(true);
                requestAnimationFrame(() => composer.current?.focus());
              }}
            />
            {showDraft && detail.draft && (
              <div className="inbox-draft-wrap">
                <div className="inbox-draft" role="region" aria-label="Suggested reply">
                  <span className="inbox-draft-icon" aria-hidden>
                    <Sparkles size={13} />
                  </span>
                  <div className="inbox-draft-body">
                    <span className="inbox-draft-label">Suggested reply</span>
                    <div className="inbox-draft-text">{detail.draft.text}</div>
                  </div>
                  <div className="inbox-draft-actions">
                    <button
                      type="button"
                      className="inbox-draft-btn"
                      disabled={sending}
                      onClick={() => {
                        setSeedText(detail.draft!.text);
                        setDraftDismissed(true);
                        requestAnimationFrame(() => composer.current?.focus());
                      }}
                    >
                      <Pencil size={12} />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      className="inbox-draft-btn inbox-draft-btn--send"
                      disabled={!detail.canReply || sending}
                      onClick={() => void handleSend(detail.draft!.text, [], true)}
                    >
                      <Check size={12} />
                      <span>{sending ? "Sending" : "Send"}</span>
                    </button>
                    <button
                      type="button"
                      className="inbox-draft-dismiss"
                      aria-label="Dismiss suggested reply"
                      title="Dismiss"
                      disabled={sending}
                      onClick={() => setDraftDismissed(true)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        }
        emptyHint={
          detail.canReply
            ? `No messages yet. Send a ${channelLabel} message to start the conversation.`
            : `No messages yet. ${detail.replyNote ?? ""}`.trim()
        }
      />
    </div>
  );
}

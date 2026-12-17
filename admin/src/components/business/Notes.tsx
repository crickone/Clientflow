"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pin, PinOff, Trash2 } from "lucide-react";

import { notify } from "@/lib/toast";
import { fmtDate } from "@/lib/format";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { addNoteAction, deleteNoteAction, pinNoteAction } from "@/app/(console)/gyms/[id]/business-actions";
import type { Note } from "@/lib/types";

export function Notes({
  tenantId,
  notes,
  meId,
  isOwner,
}: {
  tenantId: number;
  notes: Note[];
  meId: number;
  isOwner: boolean;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [body, setBody] = useState("");

  const after = (r: { ok: boolean; error?: string }, okMsg: string) => {
    setBusyKey(null);
    if (r.ok) {
      notify.ok(okMsg);
      router.refresh();
    } else {
      notify.fail(r.error ?? "That did not work.");
    }
  };

  const submit = () => {
    const trimmed = body.trim();
    if (!trimmed || pending) return;
    setBusyKey("add");
    start(async () => {
      const r = await addNoteAction(tenantId, trimmed);
      after(r, "Note added");
      if (r.ok) setBody("");
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{ display: "flex", gap: 8, alignItems: "flex-start" }}
      >
        <textarea
          className="input"
          rows={2}
          maxLength={4000}
          placeholder="Leave an internal note for the team… (⌘+Enter to save)"
          value={body}
          disabled={pending}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          style={{ resize: "vertical" }}
        />
        <button className="btn btn--primary btn--md" type="submit" disabled={pending || !body.trim()}>
          {busyKey === "add" ? "Saving…" : "Add"}
        </button>
      </form>

      {notes.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
          No internal notes yet. Notes are visible only to platform staff.
        </p>
      ) : (
        <ul className="notes">
          {notes.map((n) => (
            <li key={n.id} className={n.pinned ? "is-pinned" : undefined}>
              {n.pinned && (
                <div style={{ fontSize: 11.5, fontWeight: 500, color: "var(--accent-ink)", marginBottom: 4, display: "flex", alignItems: "center", gap: 4 }}>
                  <Pin size={11} aria-hidden />
                  Pinned
                </div>
              )}
              <div className="note-body">{n.body}</div>
              <div className="note-meta">
                <span>
                  {n.authorEmail} · {fmtDate(n.createdAt)}
                </span>
                <span className="note-actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    disabled={pending}
                    aria-label={n.pinned ? "Unpin note" : "Pin note"}
                    title={n.pinned ? "Unpin" : "Pin to top"}
                    onClick={() => {
                      setBusyKey(`pin-${n.id}`);
                      start(async () => after(await pinNoteAction(tenantId, n.id, !n.pinned), n.pinned ? "Note unpinned" : "Note pinned"));
                    }}
                  >
                    {n.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  </button>
                  {(n.authorUserId === meId || isOwner) && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--icon"
                      disabled={pending}
                      aria-label="Delete note"
                      title="Delete note"
                      onClick={async () => {
                        const r = await ask({
                          title: "Remove this note?",
                          body: "This removes the note permanently for the team.",
                          confirmLabel: "Remove",
                          danger: true,
                        });
                        if (r.ok) {
                          setBusyKey(`del-${n.id}`);
                          start(async () => after(await deleteNoteAction(tenantId, n.id), "Note removed"));
                        }
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

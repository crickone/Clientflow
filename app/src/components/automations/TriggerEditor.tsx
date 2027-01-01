"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, History, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { AutomationHistorySheet } from "@/components/automations/AutomationHistorySheet";
import { ComingSoonBadge, Switch } from "@/components/automations/TriggerListView";
import { saveTriggerAction } from "@/app/automations/actions";
import {
  APPOINTMENT_TRIGGER_KEYS,
  applyShortcodes,
  blankMessage,
  CHANNEL_LABEL,
  liveChannelsFor,
  supportsDelays,
  SHORTCODES,
  type Channel,
  type IntervalUnit,
  type MessageInput,
  type TriggerStatus,
} from "@/lib/automationModel";

interface Detail {
  key: string;
  label: string;
  description: string;
  status: TriggerStatus;
  enabled: boolean;
  externalEnabled: boolean;
  messages: MessageInput[];
  startColumn?: string | null;
  finishColumn?: string | null;
  finishAfterValue?: number | null;
  finishAfterUnit?: IntervalUnit | null;
  flow: { columnStarted: boolean; finishable: boolean; beforeCall: boolean; columns: { ref: string; name: string }[] } | null;
  defaults: MessageInput[];
}

export function TriggerEditor({
  initial,
  businessName,
  isAdmin = true,
  historyCounts = {},
}: {
  initial: Detail;
  businessName: string;
  isAdmin?: boolean;
  /** Per-message historical send counts keyed by 0-based message index. */
  historyCounts?: Record<number, number>;
}) {
  const router = useRouter();
  const comingSoon = initial.status === "coming_soon";
  const [enabled, setEnabled] = useState(initial.enabled);
  const [externalEnabled, setExternalEnabled] = useState(initial.externalEnabled);
  const [messages, setMessages] = useState<MessageInput[]>(
    initial.messages.length ? initial.messages : [blankMessage()],
  );
  const [startColumn, setStartColumn] = useState(initial.startColumn ?? "");
  const [finishColumn, setFinishColumn] = useState(initial.finishColumn ?? "");
  const [finishAfterValue, setFinishAfterValue] = useState<number>(initial.finishAfterValue ?? 7);
  const [finishAfterUnit, setFinishAfterUnit] = useState<IntervalUnit>(initial.finishAfterUnit ?? "days");
  const [saving, start] = useTransition();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);

  const openMessageHistory = (index: number) => {
    setHistoryIndex(index);
    setHistoryOpen(true);
  };

  const patch = (i: number, p: Partial<MessageInput>) =>
    setMessages((prev) => prev.map((m, j) => (j === i ? { ...m, ...p } : m)));
  const removeMsg = (i: number) => setMessages((prev) => prev.filter((_, j) => j !== i));
  const addMsg = () => setMessages((prev) => [...prev, blankMessage()]);

  const save = () => {
    start(async () => {
      const res = await saveTriggerAction({
        key: initial.key,
        enabled,
        externalEnabled,
        messages: messages.filter((m) => m.template.trim() || m.attachmentFilename),
        ...(initial.flow ? { startColumn, finishColumn, finishAfterValue, finishAfterUnit } : {}),
      });
      if (res.ok) {
        toast.success("Trigger saved.");
        router.push("/automations");
        router.refresh();
      } else toast.error(res.error);
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ ...card, flexDirection: "row", alignItems: "center", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
            Trigger status
          </span>
          {comingSoon && <ComingSoonBadge />}
        </div>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
            {comingSoon ? "Not available yet" : enabled ? "Active" : "Inactive"}
          </span>
          <Switch on={enabled} onClick={() => setEnabled((v) => !v)} disabled={comingSoon} />
        </div>
      </div>

      {/* External automation (Zapier) — not wired to any dispatcher yet, so the
          toggle is disabled + labelled honestly rather than silently inert. */}
      <div style={{ ...card, flexDirection: "row", alignItems: "center", gap: 16, opacity: 0.7 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
            External automation (Zapier) <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>· Coming soon</span>
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5, marginTop: 3 }}>
            Outbound Zapier webhooks aren't connected yet — this toggle won't do anything until they are.
          </div>
        </div>
        <Switch on={externalEnabled} onClick={() => setExternalEnabled((v) => !v)} disabled />
      </div>

      {/* Name */}
      <div style={card}>
        <Label>Name</Label>
        <div style={{ padding: "12px 14px", borderRadius: "var(--radius)", background: "var(--surface-2)", border: "1px solid var(--hairline)", textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--text-primary)", fontSize: 15 }}>
          {initial.label}
        </div>
      </div>

      {initial.flow && !comingSoon && (
        <div style={card}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>When it runs</div>
          {initial.flow.columnStarted && (
            <div>
              <Label htmlFor="flow-start">Starts when a lead enters</Label>
              <select id="flow-start" value={startColumn} onChange={(e) => setStartColumn(e.target.value)} style={flowSelect}>
                <option value="">No column (it never starts)</option>
                {initial.flow.columns.map((c) => (
                  <option key={c.ref} value={c.ref}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div style={flowHint}>Starting a flow stops any other flow the lead is in. Entering the column again starts it again.</div>
            </div>
          )}
          {initial.flow.finishable && (
            <div>
              <Label htmlFor="flow-finish">If they have not replied by the end, move them to</Label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <select id="flow-finish" value={finishColumn} onChange={(e) => setFinishColumn(e.target.value)} style={{ ...flowSelect, flex: "1 1 220px", width: "auto" }}>
                  <option value="">Leave them where they are</option>
                  {initial.flow.columns.map((c) => (
                    <option key={c.ref} value={c.ref}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  min={0}
                  aria-label="After"
                  value={finishAfterValue}
                  disabled={!finishColumn}
                  onChange={(e) => setFinishAfterValue(Math.max(0, Number(e.target.value) || 0))}
                  style={{ flex: "0 0 96px", width: 96, height: 40 }}
                />
                <select aria-label="Unit" value={finishAfterUnit} disabled={!finishColumn} onChange={(e) => setFinishAfterUnit(e.target.value as IntervalUnit)} style={{ ...flowSelect, flex: "0 0 130px", width: 130 }}>
                  <option value="hours">Hours</option>
                  <option value="days">Days</option>
                </select>
              </div>
              <div style={flowHint}>Counted from when the flow starts, like the message delays.</div>
            </div>
          )}
          {initial.flow.beforeCall && (
            <div style={flowHint}>The first message goes when the call is booked. Every later message is counted back from the call: 1 hour means an hour before it.</div>
          )}
          <div style={flowHint}>
            Messages only go out in your sending hours.{" "}
            {isAdmin ? (
              <>
                Set them in{" "}
                <Link href="/settings/lead-follow-ups" style={{ color: "var(--text-secondary)", textDecoration: "underline" }}>
                  Settings, Lead follow-ups
                </Link>
                .
              </>
            ) : (
              "An account admin can adjust sending hours under Settings, Lead follow-ups."
            )}
          </div>
        </div>
      )}

      {/* Message series */}
      {comingSoon ? (
        <div style={card}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Nothing to configure here yet</div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6 }}>
            This trigger isn&apos;t wired up to send anything yet — no message series exists for it today, so
            there&apos;s nothing to write or schedule here. We&apos;ll open up sending for &ldquo;{initial.label}&rdquo; in a
            future update.
          </div>
        </div>
      ) : (
        <>
          {messages.map((m, i) => (
            <MessageCard
              key={i}
              index={i}
              triggerKey={initial.key}
              message={m}
              canRemove={messages.length > 1}
              onPatch={(p) => patch(i, p)}
              onRemove={() => removeMsg(i)}
              onOpenHistory={() => openMessageHistory(i)}
              historyCount={historyCounts[i] ?? 0}
              businessName={businessName}
              delaysLive={supportsDelays(initial.key)}
              liveChannels={liveChannelsFor(initial.key)}
              interestVersions={!!initial.flow}
              beforeCall={!!initial.flow?.beforeCall}
            />
          ))}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <Button variant="outline" onClick={addMsg}>
              <Plus size={15} /> Add another message
            </Button>
            {initial.defaults.length > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  setMessages(initial.defaults.map((m) => ({ ...m })));
                  toast.success("Default wording loaded. Save to keep it.");
                }}
              >
                Use the default wording
              </Button>
            )}
          </div>
        </>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        <Button variant="ghost" onClick={() => router.push("/automations")} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} loading={saving}>
          {saving ? "Saving…" : "Save trigger"}
        </Button>
      </div>

      <AutomationHistorySheet
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        triggerKey={initial.key}
        triggerLabel={initial.label}
        initialMessageIndex={historyIndex}
      />
    </div>
  );
}

function MessageCard({
  index,
  triggerKey,
  message,
  canRemove,
  onPatch,
  onRemove,
  onOpenHistory,
  historyCount,
  businessName,
  delaysLive,
  liveChannels,
  interestVersions,
  beforeCall,
}: {
  index: number;
  triggerKey: string;
  message: MessageInput;
  canRemove: boolean;
  onPatch: (p: Partial<MessageInput>) => void;
  onRemove: () => void;
  onOpenHistory: () => void;
  historyCount: number;
  businessName: string;
  /** Whether this trigger honours the delay (the lead sequences do; see DELAYED_TRIGGER_KEYS). */
  delaysLive: boolean;
  /** Channels that actually send for this trigger (liveChannelsFor). */
  liveChannels: Channel[];
  /** Lead flows: the treatment keywords field. */
  interestVersions: boolean;
  /** Call booked: later delays count back from the call. */
  beforeCall: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/automations/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Upload failed.");
      onPatch({ attachmentFilename: data.filename, attachmentOriginal: data.originalName });
      toast.success("File attached.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ fontSize: 13.5, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
          Message {index + 1}
        </div>
        <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            onClick={onOpenHistory}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              height: 30,
              padding: "0 11px",
              borderRadius: "var(--radius)",
              border: "1px solid var(--hairline)",
              background: "var(--surface-2)",
              color: "var(--text-secondary)",
              cursor: "pointer",
              fontSize: 13.5,
              fontWeight: 500,
            }}
          >
            <History size={13} />
            <span>History</span>
            {historyCount > 0 && (
              <span
                style={{
                  fontSize: 12,
                  fontFamily: "var(--font-mono), monospace",
                  padding: "0 6px",
                  borderRadius: 999,
                  background: "var(--surface-3, rgba(255,255,255,0.08))",
                  color: "var(--text-primary)",
                }}
              >
                {historyCount}
              </span>
            )}
          </button>
          {canRemove && (
            <button type="button" onClick={onRemove} aria-label="Remove message" style={{ background: "transparent", border: "none", color: "#f87171", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 13.5 }}>
              <Trash2 size={14} /> Remove
            </button>
          )}
        </div>
      </div>

      {/* channel */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>Notifications</div>
          <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>What type of notification do you want to send?</div>
        </div>
        <div style={{ marginLeft: "auto", display: "inline-flex", border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden" }}>
          {(["email", "whatsapp", "push", "chat"] as Channel[]).filter((c) => c !== "whatsapp" || liveChannels.includes(c)).map((c) => {
            // Only the channels liveChannelsFor() returns are dispatched (email
            // everywhere; WhatsApp too for the lead sequences). Push/chat stay
            // visible (so a historically-saved value is still legible) but
            // disabled, rather than silently accepting a choice that will
            // never send (improvement-plan-2026-08.md Theme D1).
            const live = liveChannels.includes(c);
            const selected = message.channel === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => live && onPatch({ channel: c })}
                disabled={!live}
                title={live ? undefined : "Coming soon"}
                style={{
                  padding: "8px 18px",
                  border: "none",
                  cursor: live ? "pointer" : "not-allowed",
                  fontSize: 14,
                  background: selected ? "var(--accent)" : "transparent",
                  // The accent is white in the dark theme: its own ink, not a fixed white.
                  color: selected ? "var(--accent-contrast)" : live ? "var(--text-secondary)" : "var(--text-tertiary)",
                  fontWeight: selected ? 600 : 400,
                  opacity: live ? 1 : 0.6,
                }}
              >
                {CHANNEL_LABEL[c]}
                {!live && " (soon)"}
              </button>
            );
          })}
        </div>
      </div>

      {message.channel === "email" && (
        <div>
          <Label htmlFor={`subj-${index}`} srOnly>Subject</Label>
          <Input id={`subj-${index}`} value={message.subject ?? ""} onChange={(e) => onPatch({ subject: e.target.value })} placeholder="Subject" />
        </div>
      )}

      <div>
        <Label htmlFor={`tpl-${index}`} srOnly>Template</Label>
        <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginBottom: 6 }}>
          Personalise with short-codes: {SHORTCODES.map((s) => <code key={s} style={codeTag}>{s}</code>)}
        </div>
        <Textarea id={`tpl-${index}`} value={message.template} onChange={(e) => onPatch({ template: e.target.value })} rows={6} placeholder="Template" />
        {message.template.trim() && (
          <div style={{ marginTop: 8, padding: "10px 12px", border: "1px dashed var(--hairline)", borderRadius: "var(--radius)", background: "var(--surface-2)" }}>
            <div style={{ fontSize: 11.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)", marginBottom: 4 }}>
              Preview (example client)
            </div>
            <div style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
              {applyShortcodes(message.template, {
                firstName: "Aoife",
                lastName: "Brennan",
                businessName,
                ...(APPOINTMENT_TRIGGER_KEYS.has(triggerKey)
                  ? {
                      treatment: "Infrared Therapy",
                      appointmentDay: "Thu 8 Jan",
                      appointmentTime: "10:30",
                      depositLine: "",
                    }
                  : {}),
              })}
            </div>
          </div>
        )}
      </div>

      {interestVersions && (
        <div>
          <Label htmlFor={`interest-${index}`}>Only for leads interested in</Label>
          <Input id={`interest-${index}`} value={message.matchInterest ?? ""} onChange={(e) => onPatch({ matchInterest: e.target.value })} placeholder="Everyone" />
          <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 6 }}>
            Leave empty for everyone. Words separated by commas, matched against what the lead asked about (for example: hbot, hyperbaric). Type other for the version everyone else gets at the same time.
          </div>
        </div>
      )}

      {/* attachment (email only: WhatsApp follow-ups send text) */}
      <div style={message.channel === "whatsapp" ? { display: "none" } : undefined}>
        <Label>Attached file</Label>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = "";
          }}
        />
        {message.attachmentFilename ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12, border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: "10px 12px" }}>
            <FileText size={20} style={{ color: "var(--accent-ink)" }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {message.attachmentOriginal ?? message.attachmentFilename}
            </span>
            <button onClick={() => onPatch({ attachmentFilename: null, attachmentOriginal: null })} aria-label="Remove file" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer" }}>
              <X size={16} />
            </button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Choose file
          </Button>
        )}
      </div>

      {/* timing — live only for triggers that queue their messages (the nurture sequence); every other trigger sends immediately today (Theme D1) */}
      <div>
        {beforeCall && index === 0 ? (
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>Sent when the call is booked.</div>
        ) : (
          <>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, opacity: delaysLive ? 1 : 0.55 }}>
          <div>
            <Label htmlFor={`delay-${index}`}>
              {beforeCall && index > 0 ? "Send this long before the call" : delaysLive ? "Send this message after" : "When do you want to send this message?"}
            </Label>
            <Input
              id={`delay-${index}`}
              type="number"
              min={0}
              value={message.delayValue}
              disabled={!delaysLive}
              onChange={(e) => onPatch({ delayValue: Math.max(0, Number(e.target.value) || 0) })}
              style={delaysLive ? undefined : { cursor: "not-allowed" }}
            />
          </div>
          <div>
            <Label htmlFor={`unit-${index}`}>Interval</Label>
            <select
              id={`unit-${index}`}
              value={message.delayUnit}
              disabled={!delaysLive}
              onChange={(e) => onPatch({ delayUnit: e.target.value as MessageInput["delayUnit"] })}
              style={{ width: "100%", height: 40, padding: "0 12px", borderRadius: "var(--radius)", border: "1px solid var(--hairline)", background: "var(--surface-1)", color: "var(--text-primary)", fontSize: 14, cursor: delaysLive ? "pointer" : "not-allowed" }}
            >
              <option value="minutes">Minutes</option>
              <option value="hours">Hours</option>
              <option value="days">Days</option>
            </select>
          </div>
        </div>
        <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 6 }}>
          {delaysLive
            ? beforeCall
              ? "Counted back from the call. A reminder that sending hours would push past the call is not sent."
              : "Counted from when the flow starts. Messages go inside your sending hours (Settings, Lead follow-ups); with none set, WhatsApps go between 9am and 9pm Irish time and emails straight away."
            : triggerKey === "appointment_reminder"
              ? "Sends automatically via WhatsApp (with email fallback) 24 hours and 2 hours before each appointment."
              : triggerKey === "appointment_confirmed"
                ? "Sends immediately via WhatsApp (with email fallback) when an appointment is booked or rescheduled."
                : "Scheduled & multi-channel sending coming soon. For now every message sends by Email immediately."}
        </div>
          </>
        )}
      </div>

      {!delaysLive && (
        <div>
          <Button variant="ghost" size="sm" disabled title="Test sending is not available for this trigger yet">
            Send test
          </Button>
          <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 6 }}>
            Test sends are not available for this trigger yet.
          </div>
        </div>
      )}
    </div>
  );
}

const card: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  background: "var(--surface-1)",
  padding: 20,
};
const flowSelect: React.CSSProperties = {
  width: "100%",
  height: 40,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 14,
};
const flowHint: React.CSSProperties = { fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 6, lineHeight: 1.5 };
const codeTag: React.CSSProperties = {
  fontFamily: "var(--font-mono), monospace",
  fontSize: 12,
  background: "var(--surface-2)",
  padding: "1px 6px",
  borderRadius: 4,
  marginRight: 5,
  color: "var(--accent-ink)",
};

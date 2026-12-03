"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Copy, GitBranch, PhoneCall, PhoneForwarded, PhoneIncoming, PhoneOutgoing } from "lucide-react";
import { toast } from "sonner";

import {
  saveVoiceSettingsAction,
  sendTestVoiceCallAction,
} from "@/app/settings/voice/actions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel } from "@/components/ui/Card";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { formatDateTime } from "@/lib/utils";
import { SaveStatus } from "./SaveStatus";
import { SUPPORT_MAILTO, Unavailable } from "./Unavailable";
import { useAutosave } from "./useAutosave";

const VOICE_PRESETS = [
  { id: "Aoede", label: "Aoede — Warm & natural" },
  { id: "Kore", label: "Kore — Clear & professional" },
  { id: "Leda", label: "Leda — Calm & welcoming" },
  { id: "Zephyr", label: "Zephyr — Bright & conversational" },
  { id: "Puck", label: "Puck — Friendly & energetic" },
  { id: "Charon", label: "Charon — Deep & steady" },
  { id: "Fenrir", label: "Fenrir — Confident & direct" },
  { id: "Orus", label: "Orus — Reassuring & composed" },
];

const LANGUAGE_OPTIONS: Array<{ code: "en-GB" | "en-US" | "en-AU"; label: string }> = [
  { code: "en-GB", label: "English (Ireland / UK)" },
  { code: "en-US", label: "English (US)" },
  { code: "en-AU", label: "English (Australia)" },
];

interface VoiceConfig {
  fromNumber: string;
  voiceName: string;
  languageCode: string;
  inboundEnabled: boolean;
  transferNumber: string;
  recordCalls: boolean;
  persona: string;
}

interface EnvStatus {
  geminiKey: boolean;
  twilioSid: boolean;
  twilioToken: boolean;
  ready: boolean;
  missing: string[];
}

interface Money {
  balanceCents: number;
  capCents: number;
  pricePerMinuteCents: number;
  includedMinutesRemaining: number;
  trialMinutesRemaining: number;
  month: { seconds: number; billedMinutes: number; costCents: number; calls: number };
}

interface CallSummary {
  id: number;
  direction: string;
  status: string;
  toNumber: string | null;
  durationSeconds: number;
  costCents: number;
  outcome: string | null;
  createdAt: number;
  leadId: number | null;
}

const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;
const mmss = (s: number) => `${Math.floor(s / 60)}m ${s % 60}s`;

const selectStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--surface-1)",
  border: "1px solid var(--grid)",
  borderRadius: "var(--radius)",
  padding: "10px 14px",
  color: "var(--text-primary)",
  fontSize: 14,
  outline: "none",
  fontFamily: "inherit",
};

export function VoiceSettingsView({
  config,
  defaultPersona,
  outboundFirstMessage,
  inboundFirstMessage,
  envStatus,
  liveModel,
  inboundWebhookUrl,
  addonStatus,
  money,
  recentCalls,
}: {
  config: VoiceConfig;
  defaultPersona: string;
  outboundFirstMessage: string;
  inboundFirstMessage: string;
  envStatus: EnvStatus;
  liveModel: string;
  inboundWebhookUrl: string;
  addonStatus: "trial" | "active" | "cancelled" | null;
  money: Money;
  recentCalls: CallSummary[];
}) {
  const router = useRouter();
  const validLang = (
    config.languageCode === "en-US" || config.languageCode === "en-AU" ? config.languageCode : "en-GB"
  ) as "en-GB" | "en-US" | "en-AU";

  const [draft, setDraft] = useState({
    persona: config.persona,
    fromNumber: config.fromNumber,
    voiceName: config.voiceName || "Aoede",
    languageCode: validLang,
    inboundEnabled: config.inboundEnabled !== false,
    transferNumber: config.transferNumber,
    recordCalls: config.recordCalls !== false,
  });

  const [testPhone, setTestPhone] = useState("");
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [callingTest, startTestCall] = useTransition();

  const autosave = useAutosave({
    values: draft,
    save: async (v) => {
      const res = await saveVoiceSettingsAction(v);
      if (!res.ok) throw new Error(res.error);
    },
  });

  const enabled = addonStatus === "active" || addonStatus === "trial";

  function copyWebhook() {
    navigator.clipboard?.writeText(inboundWebhookUrl).then(() => {
      setCopiedWebhook(true);
      toast.success("Inbound webhook URL copied");
      window.setTimeout(() => setCopiedWebhook(false), 1800);
    });
  }

  function handleSendTestCall() {
    if (!testPhone.trim()) {
      toast.error("Enter your phone number (e.g. +353 87 ...) first.");
      return;
    }
    startTestCall(async () => {
      const res = await sendTestVoiceCallAction(testPhone.trim());
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Calling your phone now — answer to talk with your Gemini Live agent.");
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {!enabled && (
        <Unavailable
          title="The voice agent isn't switched on yet"
          body="It's an add-on: once it's on, it phones new leads and answers incoming clinic calls for you. You can still configure your voice, Twilio number, and persona below."
          action={{ label: "Ask to turn it on", href: SUPPORT_MAILTO }}
        />
      )}

      {/* Call flow */}
      <Card style={{ padding: 20, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Outbound call flow</div>
          <p style={{ fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 0", lineHeight: 1.5, maxWidth: 520 }}>
            When the agent phones a new lead, the calling hours window, and retry cadence if nobody answers.
          </p>
        </div>
        <Link href="/settings/voice/flow">
          <Button variant="outline">
            <GitBranch size={14} />
            Open the flow
          </Button>
        </Link>
      </Card>

      {/* Allowances and spend */}
      <Card style={{ padding: 20 }}>
        <CardLabel>This month</CardLabel>
        <div style={{ display: "flex", gap: 32, flexWrap: "wrap", marginTop: 10 }}>
          <Stat
            label="Calls"
            value={`${money.month.calls}`}
            sub={`${money.month.billedMinutes} min billed`}
          />
          <Stat
            label={addonStatus === "trial" ? "Trial minutes left" : "Included minutes left"}
            value={`${addonStatus === "trial" ? money.trialMinutesRemaining : money.includedMinutesRemaining}`}
            sub={addonStatus === "trial" ? "free, one-off" : "resets monthly"}
          />
          <Stat label="Spent" value={eur(money.month.costCents)} sub={`cap ${eur(money.capCents)}`} />
          <Stat
            label="Credit balance"
            value={eur(money.balanceCents)}
            sub={`${eur(money.pricePerMinuteCents)}/min after the allowance`}
          />
        </div>
        <p style={{ fontSize: 12.5, color: "var(--text-tertiary)", margin: "12px 0 0", lineHeight: 1.5 }}>
          Calls shorter than 20 seconds are never charged. Longer calls round up to the minute. When the cap is
          reached, outbound calling stops and inbound calls forward to your reception number.
        </p>
      </Card>

      {/* Engine, Voice & Phone Lines */}
      <Card style={{ padding: 20 }}>
        <CardLabel>Voice model &amp; phone lines</CardLabel>
        <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "10px 0 16px", flexWrap: "wrap" }}>
          <Badge tone={envStatus.ready ? "green" : "amber"}>
            {envStatus.ready ? `Google ${liveModel} + Twilio ready` : `Missing env: ${envStatus.missing.join(", ")}`}
          </Badge>
          {draft.fromNumber.trim() && <Badge>Clinic line: {draft.fromNumber.trim()}</Badge>}
          <Badge tone={draft.inboundEnabled ? "green" : "neutral"}>
            {draft.inboundEnabled ? "Inbound reception on" : "Inbound reception off"}
          </Badge>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <div>
            <Label htmlFor="voiceName">Google HD Voice</Label>
            <select
              id="voiceName"
              value={draft.voiceName}
              onChange={(e) => setDraft({ ...draft, voiceName: e.target.value })}
              style={selectStyle}
            >
              {VOICE_PRESETS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="languageCode">Accent &amp; speech recognition</Label>
            <select
              id="languageCode"
              value={draft.languageCode}
              onChange={(e) => setDraft({ ...draft, languageCode: e.target.value as "en-GB" | "en-US" | "en-AU" })}
              style={selectStyle}
            >
              {LANGUAGE_OPTIONS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="fromNumber">Twilio phone number (E.164)</Label>
            <Input
              id="fromNumber"
              value={draft.fromNumber}
              onChange={(e) => setDraft({ ...draft, fromNumber: e.target.value })}
              placeholder="+353 1 555 0100"
            />
            <p style={{ fontSize: 12, color: "var(--text-tertiary)", margin: "5px 0 0" }}>
              Calls go out from this number, and incoming calls to it route straight to your clinic.
            </p>
          </div>
          <div>
            <Label htmlFor="transferNumber">Reception transfer number (E.164)</Label>
            <Input
              id="transferNumber"
              value={draft.transferNumber}
              onChange={(e) => setDraft({ ...draft, transferNumber: e.target.value })}
              placeholder="+353 87 000 0000"
            />
            <p style={{ fontSize: 12, color: "var(--text-tertiary)", margin: "5px 0 0" }}>
              Used when a caller asks for a human or if the voice add-on is paused/out of credit.
            </p>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, color: "var(--text-primary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={draft.inboundEnabled}
              onChange={(e) => setDraft({ ...draft, inboundEnabled: e.target.checked })}
            />
            <span>Answer incoming calls to this Twilio number with the AI receptionist</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, color: "var(--text-primary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={draft.recordCalls}
              onChange={(e) => setDraft({ ...draft, recordCalls: e.target.checked })}
            />
            <span>Record calls in Twilio (announced automatically in the opening disclosure)</span>
          </label>
        </div>

        <div
          style={{
            marginTop: 16,
            padding: 12,
            borderRadius: "var(--radius)",
            background: "var(--surface-2)",
            border: "1px solid var(--hairline)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
              Twilio Inbound Voice Webhook (HTTP POST)
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: "var(--text-tertiary)",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                marginTop: 2,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {inboundWebhookUrl}
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={copyWebhook}>
            {copiedWebhook ? <Check size={13} /> : <Copy size={13} />}
            {copiedWebhook ? "Copied" : "Copy URL"}
          </Button>
        </div>
      </Card>

      {/* What it says */}
      <Card style={{ padding: 20 }}>
        <CardLabel>What it says</CardLabel>
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <Label>Outbound opening line</Label>
              <p style={quoteStyle}>{outboundFirstMessage}</p>
            </div>
            <div>
              <Label>Inbound opening line</Label>
              <p style={quoteStyle}>{inboundFirstMessage}</p>
            </div>
          </div>
          <p style={{ fontSize: 12.5, color: "var(--text-tertiary)", margin: 0, lineHeight: 1.5 }}>
            Opening lines are locked so callers are always informed upfront that they are speaking with an AI assistant.
          </p>

          <div>
            <Label htmlFor="persona">How it should behave</Label>
            <Textarea
              id="persona"
              rows={5}
              value={draft.persona}
              placeholder={defaultPersona}
              onChange={(e) => setDraft({ ...draft, persona: e.target.value })}
            />
            <p style={{ fontSize: 12.5, color: "var(--text-tertiary)", margin: "6px 0 0", lineHeight: 1.5 }}>
              Changes autosave and take effect on the very next call. Your business profile, live service prices,
              calendar availability, and hard safety rules are injected automatically on every call.
            </p>
          </div>
        </div>
      </Card>

      {/* Live Test Call */}
      <Card style={{ padding: 20 }}>
        <CardLabel>Test your AI voice agent</CardLabel>
        <p style={{ fontSize: 13.5, color: "var(--text-secondary)", margin: "6px 0 12px", lineHeight: 1.5 }}>
          Have Gemini call your own phone right now so you can test the voice, try interrupting mid-sentence, ask about
          live availability, or ask to be transferred to reception.
        </p>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 240px", maxWidth: 320 }}>
            <Label htmlFor="testPhone" srOnly>Your phone number</Label>
            <Input
              id="testPhone"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+353 87 123 4567"
              disabled={callingTest}
            />
          </div>
          <Button
            type="button"
            variant="primary"
            loading={callingTest}
            disabled={callingTest || !envStatus.ready || !enabled || !draft.fromNumber.trim()}
            onClick={handleSendTestCall}
          >
            <PhoneForwarded size={14} /> Send test call
          </Button>
        </div>
      </Card>

      {/* Recent calls */}
      <Card style={{ padding: 20 }}>
        <CardLabel>Recent calls</CardLabel>
        {recentCalls.length === 0 ? (
          <p style={{ fontSize: 14, color: "var(--text-secondary)", margin: "8px 0 0" }}>
            No calls yet. Send yourself a test call above or open a lead and press Call.
          </p>
        ) : (
          <div className="dt-wrap dt-wrap--flush" style={{ marginTop: 10 }}>
            <table className="dt">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Direction</Th>
                  <Th>Number</Th>
                  <Th>Result</Th>
                  <Th>Length</Th>
                  <Th>Cost</Th>
                </tr>
              </thead>
              <tbody>
                {recentCalls.map((c) => (
                  <tr key={c.id}>
                    <Td>{formatDateTime(new Date(c.createdAt))}</Td>
                    <Td>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                        {c.direction === "inbound" ? <PhoneIncoming size={13} /> : <PhoneOutgoing size={13} />}
                        {c.direction === "inbound" ? "Inbound" : "Outbound"}
                      </span>
                    </Td>
                    <Td>
                      {c.leadId ? (
                        <Link href={`/leads/${c.leadId}`}>{c.toNumber ?? "—"}</Link>
                      ) : (
                        (c.toNumber ?? "—")
                      )}
                    </Td>
                    <Td>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <PhoneCall size={13} />
                        {c.status === "no_answer"
                          ? "No answer"
                          : c.status === "failed"
                            ? "Failed"
                            : c.status === "dialling"
                              ? "In progress"
                              : "Completed"}
                      </span>
                      {c.outcome && (
                        <div style={{ color: "var(--text-tertiary)", fontSize: 12.5, marginTop: 2 }}>{c.outcome}</div>
                      )}
                    </Td>
                    <Td>{mmss(c.durationSeconds)}</Td>
                    <Td>{c.costCents > 0 ? eur(c.costCents) : "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SaveStatus autosave={autosave} />
    </div>
  );
}

const quoteStyle: React.CSSProperties = {
  fontSize: 13.5,
  color: "var(--text-secondary)",
  background: "var(--surface-2)",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  padding: "10px 12px",
  margin: "6px 0 0",
  lineHeight: 1.5,
};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
        {label}
      </div>
      <div style={{ fontSize: 20, fontWeight: 600, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th>{children}</th>;
}
function Td({ children }: { children: React.ReactNode }) {
  return <td>{children}</td>;
}

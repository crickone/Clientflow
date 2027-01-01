"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Play, Search, X } from "lucide-react";

import type {
  WorkflowSettings,
  WorkflowStep,
  WorkflowTriggerConfig,
  WorkflowTriggerType,
} from "@/lib/workflows/model";
import type { ExtendedWorkflowLookups } from "./workflowValidation";

interface TraceEntry {
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: "ok" | "skipped" | "waiting" | "failed" | "stopped";
  summary: string;
  detail?: Record<string, unknown>;
  body?: string | null;
}

function renderTracePreview(entry: TraceEntry): { title?: string; text?: string; json?: string } | null {
  if (entry.body) return { text: entry.body };
  const d = entry.detail;
  if (!d || typeof d !== "object") return null;
  const subject = typeof d.subject === "string" ? d.subject : undefined;
  const message =
    typeof d.message === "string"
      ? d.message
      : typeof d.body === "string"
        ? d.body
        : typeof d.rendered === "string"
          ? d.rendered
          : undefined;
  if (subject || message) {
    return { title: subject, text: message };
  }
  if (Object.keys(d).length > 0) {
    try {
      return { json: JSON.stringify(d, null, 2) };
    } catch {
      return null;
    }
  }
  return null;
}

export function WorkflowTestModal({
  workflowId,
  triggerType,
  triggerConfig,
  settings,
  steps,
  lookups,
  lastWebhookPayload,
  onClose,
}: {
  workflowId: number;
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  settings: WorkflowSettings;
  steps: WorkflowStep[];
  lookups: ExtendedWorkflowLookups | null;
  lastWebhookPayload?: Record<string, unknown> | null;
  onClose: () => void;
}) {
  const isWebhook = triggerType === "webhook.received";
  const isClient =
    triggerType.startsWith("client.") ||
    triggerType.startsWith("appointment.") ||
    triggerType.startsWith("class.") ||
    triggerType.startsWith("membership.");

  const [mode, setMode] = useState<"lead" | "client" | "webhook">(
    isWebhook ? "webhook" : isClient ? "client" : "lead",
  );
  const [contactSearch, setContactSearch] = useState("");
  const [leadId, setLeadId] = useState<string>(lookups?.sampleLeads[0] ? String(lookups.sampleLeads[0].id) : "");
  const [clientId, setClientId] = useState<string>(lookups?.sampleClients[0] ? String(lookups.sampleClients[0].id) : "");
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(
      lastWebhookPayload ?? {
        first_name: "Aoife",
        last_name: "Murphy",
        email: "aoife@example.com",
        phone: "+353871234567",
        interest: "HBOT",
      },
      null,
      2,
    ),
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    contactName: string | null;
    entryBlockedReason?: string | null;
    trace: TraceEntry[];
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const filteredContacts = useMemo(() => {
    const list = mode === "lead" ? (lookups?.sampleLeads ?? []) : (lookups?.sampleClients ?? []);
    const q = contactSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.email ?? "").toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q) ||
        String(c.id) === q,
    );
  }, [mode, lookups, contactSearch]);

  async function runTest() {
    setRunning(true);
    setError(null);
    let webhookPayload: Record<string, unknown> | null = null;
    if (mode === "webhook") {
      try {
        webhookPayload = JSON.parse(payloadText);
      } catch {
        setError("Webhook payload must be valid JSON.");
        setRunning(false);
        return;
      }
    }
    try {
      const res = await fetch(`/api/workflows/${workflowId}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId: mode === "lead" && leadId ? Number(leadId) : null,
          clientId: mode === "client" && clientId ? Number(clientId) : null,
          webhookPayload,
          triggerType,
          triggerConfig,
          settings,
          steps,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || "Test simulation failed.");
      } else {
        setResult({
          contactName: data.contactName ?? null,
          entryBlockedReason: data.entryBlockedReason ?? null,
          trace: data.trace ?? [],
        });
      }
    } catch {
      setError("Could not reach test endpoint.");
    } finally {
      setRunning(false);
    }
  }

  const activeSelectedId = mode === "lead" ? leadId : clientId;

  return (
    <div className="wf-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="wf-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wf-test-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wf-modal-head">
          <h3 id="wf-test-modal-title" className="wf-modal-title">
            Test workflow (dry run)
          </h3>
          <button type="button" className="wf-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="wf-modal-body">
          <div className="wf-hint">
            Simulates your current draft (including unsaved trigger filters, settings, branches, delays, and message templates) without sending real messages or changing records.
          </div>

          <div className="wf-pills">
            <button type="button" className="wf-pill" data-active={mode === "lead"} onClick={() => setMode("lead")}>
              Sample lead
            </button>
            <button type="button" className="wf-pill" data-active={mode === "client"} onClick={() => setMode("client")}>
              Sample client
            </button>
            <button type="button" className="wf-pill" data-active={mode === "webhook"} onClick={() => setMode("webhook")}>
              Webhook JSON
            </button>
          </div>

          {(mode === "lead" || mode === "client") && (
            <div className="wf-field">
              <div className="wf-field-head">
                <label className="wf-label">Choose a {mode}</label>
                <div className="wf-search-wrap" style={{ width: 220 }}>
                  <Search size={13} className="wf-search-icon" />
                  <input
                    type="text"
                    className="wf-search"
                    style={{ width: "100%", height: 27, fontSize: 12.5 }}
                    placeholder={`Filter ${mode}s...`}
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="wf-contact-list" role="listbox">
                {filteredContacts.map((c) => {
                  const sel = activeSelectedId === String(c.id);
                  return (
                    <button
                      key={`${mode}-${c.id}`}
                      type="button"
                      role="option"
                      aria-selected={sel}
                      className="wf-contact-opt"
                      data-selected={sel}
                      onClick={() => {
                        if (mode === "lead") setLeadId(String(c.id));
                        else setClientId(String(c.id));
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div>{c.name}</div>
                        <div className="wf-hint">
                          {[c.phone, c.email].filter(Boolean).join(" · ") || `${mode} #${c.id}`}
                        </div>
                      </div>
                      {sel && <Check size={14} />}
                    </button>
                  );
                })}
                {filteredContacts.length === 0 && (
                  <div className="wf-hint" style={{ padding: "14px 12px", textAlign: "center" }}>
                    No matching {mode}s found.
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === "webhook" && (
            <div className="wf-field">
              <div className="wf-field-head">
                <label className="wf-label">Sample webhook payload (JSON)</label>
                {lastWebhookPayload && (
                  <button
                    type="button"
                    className="wf-btn wf-btn-xs"
                    onClick={() => setPayloadText(JSON.stringify(lastWebhookPayload, null, 2))}
                  >
                    Load last captured payload
                  </button>
                )}
              </div>
              <textarea
                className="wf-textarea"
                style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13 }}
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
              />
            </div>
          )}

          {error && (
            <div className="wf-banner wf-banner-error" style={{ borderRadius: 8, border: "1px solid" }}>
              <span className="wf-banner-inner">
                <AlertCircle size={14} />
                {error}
              </span>
            </div>
          )}

          {result && (
            <div className="wf-card" style={{ padding: 14, gap: 10 }}>
              <div className="wf-row" style={{ justifyContent: "space-between" }}>
                <span className="wf-label" style={{ color: "var(--text-primary)" }}>
                  Simulation trace {result.contactName ? `for ${result.contactName}` : ""}
                </span>
                <span className="wf-hint">{result.trace.length} step(s)</span>
              </div>

              {result.entryBlockedReason && (
                <div className="wf-banner wf-banner-warn" style={{ borderRadius: 8, border: "1px solid" }}>
                  <span className="wf-banner-inner">
                    <AlertCircle size={14} />
                    Trigger entry blocked: {result.entryBlockedReason}
                  </span>
                </div>
              )}

              {result.trace.length === 0 ? (
                <div className="wf-hint">
                  {result.entryBlockedReason
                    ? "No steps ran because this contact did not pass the trigger entry/exclusion filters."
                    : "This workflow has no steps yet."}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {result.trace.map((entry, idx) => {
                    const preview = renderTracePreview(entry);
                    return (
                      <div key={`${entry.stepId}-${idx}`} className="wf-log-row">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                            {idx + 1}. {entry.stepLabel}
                          </div>
                          <div className="wf-hint" style={{ marginTop: 2 }}>
                            {entry.summary}
                          </div>
                          {preview && (preview.text || preview.title) && (
                            <div className="wf-preview-box" style={{ marginTop: 6, padding: "8px 10px", fontSize: 12.5 }}>
                              {preview.title && (
                                <>
                                  <strong style={{ color: "var(--text-primary)" }}>{preview.title}</strong>
                                  {preview.text ? "\n\n" : ""}
                                </>
                              )}
                              {preview.text}
                            </div>
                          )}
                          {preview?.json && (
                            <div className="wf-code-box" style={{ marginTop: 6, padding: "7px 9px", fontSize: 11.5 }}>
                              {preview.json}
                            </div>
                          )}
                        </div>
                        <span
                          className={`wf-chip ${
                            entry.status === "ok"
                              ? "wf-chip-green"
                              : entry.status === "waiting"
                                ? "wf-chip-blue"
                                : entry.status === "failed"
                                  ? "wf-chip-red"
                                  : "wf-chip-amber"
                          }`}
                        >
                          {entry.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="wf-modal-foot">
          <button type="button" className="wf-btn" onClick={onClose}>
            Close
          </button>
          <button type="button" className="wf-btn wf-btn-primary" onClick={runTest} disabled={running}>
            <Play size={13} />
            {running ? "Running..." : "Run test"}
          </button>
        </div>
      </div>
    </div>
  );
}

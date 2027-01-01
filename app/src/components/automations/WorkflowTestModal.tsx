"use client";

import { useState } from "react";
import { Play, X } from "lucide-react";

import type { WorkflowStep, WorkflowTriggerType } from "@/lib/workflows/model";
import type { WorkflowBuilderLookups } from "@/lib/workflows/store";

interface TraceEntry {
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: "ok" | "skipped" | "waiting" | "failed" | "stopped";
  summary: string;
}

export function WorkflowTestModal({
  workflowId,
  triggerType,
  steps,
  lookups,
  onClose,
}: {
  workflowId: number;
  triggerType: WorkflowTriggerType;
  steps: WorkflowStep[];
  lookups: WorkflowBuilderLookups | null;
  onClose: () => void;
}) {
  const isWebhook = triggerType === "webhook.received";
  const isClient = triggerType.startsWith("client.") || triggerType.startsWith("appointment.");
  const [mode, setMode] = useState<"lead" | "client" | "webhook">(
    isWebhook ? "webhook" : isClient ? "client" : "lead",
  );
  const [leadId, setLeadId] = useState<string>(lookups?.sampleLeads[0] ? String(lookups.sampleLeads[0].id) : "");
  const [clientId, setClientId] = useState<string>(lookups?.sampleClients[0] ? String(lookups.sampleClients[0].id) : "");
  const [payloadText, setPayloadText] = useState<string>(
    JSON.stringify(
      { first_name: "Aoife", last_name: "Murphy", email: "aoife@example.com", phone: "+353871234567", interest: "HBOT" },
      null,
      2,
    ),
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ contactName: string | null; trace: TraceEntry[] } | null>(null);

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
          steps,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || "Test simulation failed.");
      } else {
        setResult({ contactName: data.contactName ?? null, trace: data.trace ?? [] });
      }
    } catch {
      setError("Could not reach test endpoint.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="wf-modal-backdrop" onClick={onClose}>
      <div className="wf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wf-modal-head">
          <h3 className="wf-modal-title">Test workflow (dry run)</h3>
          <button type="button" className="wf-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="wf-modal-body">
          <div className="wf-hint">
            Simulates every condition, branch, delay, and message template using real data without sending emails, WhatsApps, or modifying records.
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

          {mode === "lead" && (
            <div className="wf-field">
              <label className="wf-label">Choose a lead</label>
              <select className="wf-select" value={leadId} onChange={(e) => setLeadId(e.target.value)}>
                <option value="">No lead selected</option>
                {(lookups?.sampleLeads ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} {l.phone ? `(${l.phone})` : l.email ? `(${l.email})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === "client" && (
            <div className="wf-field">
              <label className="wf-label">Choose a client</label>
              <select className="wf-select" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">No client selected</option>
                {(lookups?.sampleClients ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : c.email ? `(${c.email})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === "webhook" && (
            <div className="wf-field">
              <label className="wf-label">Sample webhook payload (JSON)</label>
              <textarea
                className="wf-textarea"
                style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13 }}
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
              />
            </div>
          )}

          {error && <div className="wf-chip wf-chip-red">{error}</div>}

          {result && (
            <div className="wf-card" style={{ padding: 14, gap: 10 }}>
              <div className="wf-row" style={{ justifyContent: "space-between" }}>
                <span className="wf-label" style={{ color: "var(--text-primary)" }}>
                  Simulation trace {result.contactName ? `for ${result.contactName}` : ""}
                </span>
                <span className="wf-hint">{result.trace.length} step(s)</span>
              </div>
              {result.trace.length === 0 ? (
                <div className="wf-hint">This workflow has no steps yet.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {result.trace.map((entry, idx) => (
                    <div key={`${entry.stepId}-${idx}`} className="wf-log-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                          {idx + 1}. {entry.stepLabel}
                        </div>
                        <div className="wf-hint" style={{ marginTop: 2 }}>
                          {entry.summary}
                        </div>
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
                  ))}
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

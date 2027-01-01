"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Play, Search, UserPlus, X } from "lucide-react";

import type { WorkflowTriggerType } from "@/lib/workflows/model";
import type { ExtendedWorkflowLookups } from "./workflowValidation";

export function WorkflowEnrollModal({
  workflowId,
  workflowName,
  triggerType,
  lookups,
  onClose,
  onEnrolled,
}: {
  workflowId: number;
  workflowName: string;
  triggerType: WorkflowTriggerType;
  lookups: ExtendedWorkflowLookups | null;
  onClose: () => void;
  onEnrolled?: () => void;
}) {
  const prefersClient =
    triggerType.startsWith("client.") ||
    triggerType.startsWith("appointment.") ||
    triggerType.startsWith("class.") ||
    triggerType.startsWith("membership.");

  const [kind, setKind] = useState<"lead" | "client">(prefersClient ? "client" : "lead");
  const [search, setSearch] = useState("");
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>([]);
  const [ignoreReentry, setIgnoreReentry] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{
    enrolled: number;
    skipped: number;
    results?: {
      contactType: string;
      id: number;
      runId?: number | null;
      skipped?: string | null;
      reason?: string | null;
    }[];
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const contacts = useMemo(() => {
    const list = kind === "lead" ? (lookups?.sampleLeads ?? []) : (lookups?.sampleClients ?? []);
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.email ?? "").toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q) ||
        String(c.id) === q,
    );
  }, [kind, lookups, search]);

  const selectedIds = kind === "lead" ? selectedLeadIds : selectedClientIds;

  function toggleId(id: number) {
    if (kind === "lead") {
      setSelectedLeadIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } else {
      setSelectedClientIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    }
  }

  const totalSelected = selectedLeadIds.length + selectedClientIds.length;

  async function handleEnroll() {
    if (totalSelected === 0 || running) return;
    setRunning(true);
    setError(null);
    setSummary(null);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadIds: selectedLeadIds,
          clientIds: selectedClientIds,
          ignoreReentry,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not enroll contact(s).");
      } else {
        const enrolled = Number(data.enrolled ?? 0);
        const skipped = Number(data.skipped ?? 0);
        setSummary({ enrolled, skipped, results: data.results });
        if (enrolled > 0) {
          toast.success(`Enrolled ${enrolled} contact${enrolled === 1 ? "" : "s"} in "${workflowName}"`);
          onEnrolled?.();
        } else {
          toast.info(`No contacts enrolled (${skipped} skipped).`);
        }
      }
    } catch {
      setError("Network error while enrolling contacts.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="wf-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="wf-modal"
        style={{ maxWidth: 560 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wf-enroll-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wf-modal-head">
          <h3 id="wf-enroll-modal-title" className="wf-modal-title">
            <span className="wf-row" style={{ gap: 7 }}>
              <UserPlus size={16} />
              Run now / Enroll contact
            </span>
          </h3>
          <button type="button" className="wf-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="wf-modal-body">
          <div className="wf-hint">
            Manually enroll one or more leads or clients into <strong>{workflowName}</strong> right now. Real messages, delays, and actions will run.
          </div>

          <div className="wf-toolbar">
            <div className="wf-pills">
              <button
                type="button"
                className="wf-pill"
                data-active={kind === "lead"}
                onClick={() => setKind("lead")}
              >
                Leads
                {selectedLeadIds.length > 0 && <span className="wf-pill-count">{selectedLeadIds.length}</span>}
              </button>
              <button
                type="button"
                className="wf-pill"
                data-active={kind === "client"}
                onClick={() => setKind("client")}
              >
                Clients
                {selectedClientIds.length > 0 && <span className="wf-pill-count">{selectedClientIds.length}</span>}
              </button>
            </div>
            <div className="wf-search-wrap" style={{ flex: 1, minWidth: 180 }}>
              <Search size={13} className="wf-search-icon" />
              <input
                type="text"
                className="wf-search"
                style={{ width: "100%" }}
                placeholder={`Search ${kind}s by name, email, phone...`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
              />
            </div>
          </div>

          <div className="wf-contact-list" role="listbox" aria-multiselectable="true">
            {contacts.map((c) => {
              const picked = selectedIds.includes(c.id);
              return (
                <button
                  key={`${kind}-${c.id}`}
                  type="button"
                  role="option"
                  aria-selected={picked}
                  className="wf-contact-opt"
                  data-selected={picked}
                  onClick={() => toggleId(c.id)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div>{c.name}</div>
                    <div className="wf-hint">
                      {[c.phone, c.email].filter(Boolean).join(" · ") || `${kind} #${c.id}`}
                    </div>
                  </div>
                  {picked && <Check size={14} />}
                </button>
              );
            })}
            {contacts.length === 0 && (
              <div className="wf-hint" style={{ padding: "18px 12px", textAlign: "center" }}>
                No matching {kind}s found.
              </div>
            )}
          </div>

          <label className="wf-check-row">
            <input
              type="checkbox"
              checked={ignoreReentry}
              onChange={(e) => setIgnoreReentry(e.target.checked)}
            />
            <span>Ignore re-entry / run-once limits for this manual enrollment</span>
          </label>

          {error && (
            <div className="wf-banner wf-banner-error" style={{ borderRadius: 8, border: "1px solid" }}>
              {error}
            </div>
          )}

          {summary && (
            <div className="wf-card" style={{ padding: 12, gap: 6 }}>
              <div className="wf-row" style={{ gap: 8 }}>
                <span className="wf-chip wf-chip-green">{summary.enrolled} enrolled</span>
                {summary.skipped > 0 && <span className="wf-chip wf-chip-amber">{summary.skipped} skipped</span>}
              </div>
              {summary.results && summary.results.some((r) => r.skipped || r.reason) && (
                <div className="wf-hint">
                  {summary.results
                    .filter((r) => r.skipped || r.reason)
                    .map((r) => `${r.contactType === "client" ? "Client" : "Lead"} #${r.id}: ${r.skipped || r.reason}`)
                    .join(" · ")}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="wf-modal-foot">
          <span className="wf-hint" style={{ marginRight: "auto" }}>
            {totalSelected} contact{totalSelected === 1 ? "" : "s"} selected
          </span>
          <button type="button" className="wf-btn" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="wf-btn wf-btn-primary"
            disabled={totalSelected === 0 || running}
            onClick={() => void handleEnroll()}
          >
            <Play size={13} />
            {running ? "Enrolling..." : `Enroll ${totalSelected || ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}

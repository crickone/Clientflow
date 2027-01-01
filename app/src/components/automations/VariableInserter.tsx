"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Braces, Search } from "lucide-react";

import { WORKFLOW_VARIABLES, type WorkflowTriggerType } from "@/lib/workflows/model";

import { extractWebhookLeafPaths } from "./workflowValidation";

export interface VariableInserterProps {
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  triggerType: WorkflowTriggerType;
  customFields?: { key: string; label: string }[];
  lastWebhookPayload?: Record<string, unknown> | null;
  disabled?: boolean;
}

interface VarGroup {
  key: string;
  title: string;
  items: { token: string; label: string }[];
}

export function VariableInserter({
  inputRef,
  value,
  onChange,
  triggerType,
  customFields,
  lastWebhookPayload,
  disabled,
}: VariableInserterProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    requestAnimationFrame(() => searchRef.current?.focus());
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const groups = useMemo<VarGroup[]>(() => {
    const contact = WORKFLOW_VARIABLES.filter(
      (v) => v.group === "contact" && v.token !== "{{custom.<key>}}",
    ).map((v) => ({ token: v.token, label: v.label }));

    const business = WORKFLOW_VARIABLES.filter((v) => v.group === "business").map((v) => ({
      token: v.token,
      label: v.label,
    }));

    const eventVars = WORKFLOW_VARIABLES.filter((v) => v.group === "event").map((v) => ({
      token: v.token,
      label: v.label,
    }));

    const out: VarGroup[] = [
      { key: "contact", title: "Contact", items: contact },
      { key: "event", title: "Event & Trigger", items: eventVars },
      { key: "business", title: "Business", items: business },
    ];

    if (customFields && customFields.length > 0) {
      out.push({
        key: "custom",
        title: "Custom fields",
        items: customFields.map((cf) => ({
          token: `{{custom.${cf.key}}}`,
          label: cf.label,
        })),
      });
    } else {
      out.push({
        key: "custom",
        title: "Custom fields",
        items: [{ token: "{{custom.field_key}}", label: "Custom field value" }],
      });
    }

    if (triggerType === "webhook.received" || lastWebhookPayload) {
      const captured = extractWebhookLeafPaths(lastWebhookPayload);
      const defaults = ["first_name", "last_name", "email", "phone", "interest", "campaign"];
      const paths = captured.length > 0 ? captured : defaults;
      out.unshift({
        key: "webhook",
        title: captured.length > 0 ? "Captured webhook payload" : "Webhook payload",
        items: paths.map((p) => ({
          token: `{{webhook.${p}}}`,
          label: p,
        })),
      });
    }

    const query = q.trim().toLowerCase();
    if (!query) return out;
    return out
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (it) => it.label.toLowerCase().includes(query) || it.token.toLowerCase().includes(query),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [customFields, lastWebhookPayload, triggerType, q]);

  function insertToken(token: string) {
    const el = inputRef.current;
    const start = el && typeof el.selectionStart === "number" ? el.selectionStart : value.length;
    const end = el && typeof el.selectionEnd === "number" ? el.selectionEnd : value.length;
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
    onChange(next);
    setOpen(false);
    setQ("");
    requestAnimationFrame(() => {
      const cur = inputRef.current;
      if (!cur) return;
      cur.focus();
      const caret = start + token.length;
      try {
        cur.setSelectionRange(caret, caret);
      } catch {
        // Inputs like type="url" on some browsers may not support setSelectionRange
      }
    });
  }

  if (disabled) return null;

  return (
    <div className="wf-var-inserter" ref={wrapRef}>
      <button
        type="button"
        className="wf-var-trigger"
        title="Insert dynamic variable at cursor"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
      >
        <Braces size={11} />
        Variables
      </button>
      {open && (
        <div className="wf-var-popover" role="dialog" aria-label="Insert variable">
          <div className="wf-var-popover-search">
            <div className="wf-search-wrap" style={{ width: "100%" }}>
              <Search size={13} className="wf-search-icon" />
              <input
                ref={searchRef}
                type="text"
                className="wf-search"
                style={{ width: "100%", height: 28, fontSize: 12.5 }}
                placeholder="Search variables..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>
          <div className="wf-var-popover-list">
            {groups.map((g) => (
              <div key={g.key} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <div className="wf-var-group-title">{g.title}</div>
                {g.items.map((it) => (
                  <button
                    key={it.token}
                    type="button"
                    className="wf-var-item"
                    onClick={() => insertToken(it.token)}
                  >
                    <span>{it.label}</span>
                    <code>{it.token}</code>
                  </button>
                ))}
              </div>
            ))}
            {groups.length === 0 && (
              <div className="wf-hint" style={{ padding: "8px 4px", textAlign: "center" }}>
                No variables match &ldquo;{q}&rdquo;.
              </div>
            )}
          </div>
          <div
            className="wf-hint"
            style={{
              padding: "6px 10px",
              borderTop: "1px solid var(--hairline)",
              fontSize: 11.5,
              background: "var(--bg)",
            }}
          >
            Tip: add a fallback like <code>{"{{first_name | there}}"}</code>
          </div>
        </div>
      )}
    </div>
  );
}

export function VarTextInput({
  label,
  value,
  onChange,
  triggerType,
  customFields,
  lastWebhookPayload,
  disabled,
  placeholder,
  type = "text",
  style,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  triggerType: WorkflowTriggerType;
  customFields?: { key: string; label: string }[];
  lastWebhookPayload?: Record<string, unknown> | null;
  disabled?: boolean;
  placeholder?: string;
  type?: "text" | "url";
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  return (
    <div className="wf-field">
      <div className="wf-field-head">
        <label className="wf-label">{label}</label>
        <VariableInserter
          inputRef={ref}
          value={value}
          onChange={onChange}
          triggerType={triggerType}
          customFields={customFields}
          lastWebhookPayload={lastWebhookPayload}
          disabled={disabled}
        />
      </div>
      <input
        ref={ref}
        type={type}
        className="wf-input"
        style={style}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function VarTextarea({
  label,
  value,
  onChange,
  triggerType,
  customFields,
  lastWebhookPayload,
  disabled,
  placeholder,
  style,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  triggerType: WorkflowTriggerType;
  customFields?: { key: string; label: string }[];
  lastWebhookPayload?: Record<string, unknown> | null;
  disabled?: boolean;
  placeholder?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  return (
    <div className="wf-field">
      <div className="wf-field-head">
        <label className="wf-label">{label}</label>
        <VariableInserter
          inputRef={ref}
          value={value}
          onChange={onChange}
          triggerType={triggerType}
          customFields={customFields}
          lastWebhookPayload={lastWebhookPayload}
          disabled={disabled}
        />
      </div>
      <textarea
        ref={ref}
        className="wf-textarea"
        style={style}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

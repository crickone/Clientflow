"use client";

import { useState } from "react";
import {
  Bell,
  CheckSquare,
  Clock,
  Filter,
  GitBranch,
  Globe,
  Mail,
  MessageCircle,
  MoveRight,
  Search,
  Tag,
  UserPlus,
  UserCog,
  X,
} from "lucide-react";

import {
  STEP_CATEGORY_LABELS,
  WORKFLOW_STEP_CATALOG,
  type StepCategory,
  type WorkflowStepType,
} from "@/lib/workflows/model";

const CATEGORIES: ("all" | StepCategory)[] = ["all", "flow", "messaging", "crm", "integrations"];

export function StepIcon({ type, size = 16 }: { type: WorkflowStepType; size?: number }) {
  switch (type) {
    case "delay":
      return <Clock size={size} />;
    case "filter":
      return <Filter size={size} />;
    case "branch":
      return <GitBranch size={size} />;
    case "send_whatsapp":
      return <MessageCircle size={size} />;
    case "send_email":
      return <Mail size={size} />;
    case "notify_staff":
      return <Bell size={size} />;
    case "move_lead_stage":
      return <MoveRight size={size} />;
    case "create_task":
      return <CheckSquare size={size} />;
    case "add_tag":
    case "remove_tag":
      return <Tag size={size} />;
    case "create_or_update_lead":
      return <UserPlus size={size} />;
    case "update_lead_field":
      return <UserCog size={size} />;
    case "send_webhook":
      return <Globe size={size} />;
  }
}

export function stepIconTone(type: WorkflowStepType): string {
  switch (type) {
    case "delay":
    case "filter":
    case "branch":
      return "flow";
    case "send_whatsapp":
      return "whatsapp";
    case "send_email":
      return "email";
    case "send_webhook":
      return "webhook";
    default:
      return "crm";
  }
}

export function StepPickerPopover({
  onPick,
  onClose,
}: {
  onPick: (type: WorkflowStepType) => void;
  onClose: () => void;
}) {
  const [cat, setCat] = useState<"all" | StepCategory>("all");
  const [q, setQ] = useState("");

  const query = q.trim().toLowerCase();
  const filtered = WORKFLOW_STEP_CATALOG.filter((item) => {
    if (cat !== "all" && item.category !== cat) return false;
    if (!query) return true;
    return item.label.toLowerCase().includes(query) || item.description.toLowerCase().includes(query);
  });

  return (
    <div className="wf-modal-backdrop" onClick={onClose}>
      <div className="wf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wf-modal-head">
          <h3 className="wf-modal-title">Add step</h3>
          <button type="button" className="wf-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="wf-modal-body">
          <div className="wf-toolbar">
            <div className="wf-pills">
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="wf-pill"
                  data-active={cat === c}
                  onClick={() => setCat(c)}
                >
                  {c === "all" ? "All" : STEP_CATEGORY_LABELS[c]}
                </button>
              ))}
            </div>
            <div className="wf-search-wrap">
              <Search size={14} className="wf-search-icon" />
              <input
                type="text"
                className="wf-search"
                placeholder="Search steps..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
                autoFocus
              />
            </div>
          </div>

          <div className="wf-grid-2">
            {filtered.map((item) => (
              <button
                key={item.type}
                type="button"
                className="wf-pick-card"
                onClick={() => onPick(item.type)}
              >
                <div className="wf-row" style={{ gap: 9 }}>
                  <span className="wf-node-icon" data-tone={stepIconTone(item.type)} style={{ width: 28, height: 28 }}>
                    <StepIcon type={item.type} size={14} />
                  </span>
                  <span className="wf-pick-title">{item.label}</span>
                </div>
                <span className="wf-pick-desc">{item.description}</span>
              </button>
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="wf-hint" style={{ textAlign: "center", padding: "20px 0" }}>
              No steps match &ldquo;{q}&rdquo;.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

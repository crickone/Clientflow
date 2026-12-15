"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, Plus, RotateCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { createCustomFieldAction, updateCustomFieldAction } from "@/app/custom-fields/actions";
import { isLikelySensitiveField } from "@/lib/customFields/model";
import type { CustomFieldSummary } from "@/lib/customFields/store";

const SOURCE_BADGE: Record<CustomFieldSummary["source"], string> = {
  facebook: "Facebook form",
  import: "Import",
  manual: "Manual",
};

export function CustomFieldsSettings({ fields }: { fields: CustomFieldSummary[] }) {
  const router = useRouter();
  const [newLabel, setNewLabel] = useState("");
  const [newSensitive, setNewSensitive] = useState(false);
  const [creating, startCreate] = useTransition();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const active = fields.filter((f) => !f.archived);
  const archived = fields.filter((f) => f.archived);

  const onCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    startCreate(async () => {
      const res = await createCustomFieldAction({ label: newLabel.trim(), sensitive: newSensitive });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Custom field created");
      setNewLabel("");
      setNewSensitive(false);
      router.refresh();
    });
  };

  const patchField = async (
    fieldId: number,
    patch: { label?: string; sensitive?: boolean; archived?: boolean },
    msg: string,
  ) => {
    setBusyId(fieldId);
    try {
      const res = await updateCustomFieldAction({ fieldId, ...patch });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(msg);
      setEditingId(null);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const renderRow = (f: CustomFieldSummary) => {
    const isEditing = editingId === f.id;
    const isBusy = busyId === f.id;
    const total = f.leadCount + f.clientCount;

    return (
      <div
        key={f.id}
        style={{
          display: "grid",
          gridTemplateColumns: "1fr auto",
          gap: 12,
          alignItems: "center",
          padding: "12px 14px",
          borderRadius: 10,
          border: "1px solid var(--hairline)",
          background: f.archived ? "transparent" : "var(--surface-1)",
          opacity: f.archived ? 0.65 : 1,
        }}
      >
        <div style={{ display: "grid", gap: 4 }}>
          {isEditing ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="text"
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                style={{
                  borderRadius: 8,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-2)",
                  color: "var(--text-primary)",
                  padding: "6px 10px",
                  fontSize: 13.5,
                  minWidth: 240,
                }}
              />
              <Button
                size="sm"
                loading={isBusy}
                onClick={() => patchField(f.id, { label: editLabel }, "Field renamed")}
              >
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setEditingId(null)} disabled={isBusy}>
                Cancel
              </Button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => {
                  setEditingId(f.id);
                  setEditLabel(f.label);
                }}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  fontSize: 14,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                  cursor: "pointer",
                  textAlign: "left",
                }}
                title="Click to rename"
              >
                {f.label}
              </button>
              <Badge tone="neutral">{SOURCE_BADGE[f.source]}</Badge>
              {f.sensitive && (
                <Badge tone="danger">
                  <ShieldAlert size={11} style={{ marginRight: 4 }} /> Staff only
                </Badge>
              )}
            </div>
          )}
          <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
            Key: <code>{f.key}</code> · {f.clientCount} client{f.clientCount === 1 ? "" : "s"}, {f.leadCount} lead
            {f.leadCount === 1 ? "" : "s"}
            {total === 0 ? " (unused)" : ""}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text-secondary)",
              cursor: "pointer",
            }}
            title="When enabled, this field is hidden from Adonis AI and outbound messages"
          >
            <input
              type="checkbox"
              checked={f.sensitive}
              disabled={isBusy}
              onChange={(e) =>
                patchField(
                  f.id,
                  { sensitive: e.target.checked },
                  e.target.checked ? "Marked Staff only (hidden from AI)" : "Visible to Adonis AI",
                )
              }
            />
            Staff only
          </label>
          <Button
            variant="ghost"
            size="sm"
            disabled={isBusy}
            onClick={() =>
              patchField(
                f.id,
                { archived: !f.archived },
                f.archived ? "Field restored" : "Field archived",
              )
            }
          >
            {f.archived ? (
              <>
                <RotateCcw size={13} /> Restore
              </>
            ) : (
              <>
                <Archive size={13} /> Archive
              </>
            )}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <Card style={{ padding: 18 }}>
        <form onSubmit={onCreate} style={{ display: "grid", gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
            Add a custom field
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="text"
              placeholder="e.g. Pain Scale, Reason for treatment, Referred by"
              value={newLabel}
              onChange={(e) => {
                const v = e.target.value;
                setNewLabel(v);
                setNewSensitive(isLikelySensitiveField(v));
              }}
              style={{
                flex: "1 1 260px",
                borderRadius: 8,
                border: "1px solid var(--hairline)",
                background: "var(--surface-2)",
                color: "var(--text-primary)",
                padding: "8px 11px",
                fontSize: 13.5,
              }}
            />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-secondary)" }}>
              <input
                type="checkbox"
                checked={newSensitive}
                onChange={(e) => setNewSensitive(e.target.checked)}
              />
              <ShieldAlert size={13} /> Staff only (hidden from AI)
            </label>
            <Button type="submit" size="sm" loading={creating} disabled={!newLabel.trim()}>
              <Plus size={14} /> Add field
            </Button>
          </div>
        </form>
      </Card>

      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)" }}>
          Active fields ({active.length})
        </div>
        {active.length === 0 ? (
          <Card style={{ padding: 18 }}>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-tertiary)" }}>
              No custom fields yet. New fields are added automatically whenever a Facebook Lead Ad form includes custom questions or when you import extra columns from a spreadsheet.
            </p>
          </Card>
        ) : (
          active.map(renderRow)
        )}
      </div>

      {archived.length > 0 && (
        <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-tertiary)" }}>
            Archived ({archived.length})
          </div>
          {archived.map(renderRow)}
        </div>
      )}
    </div>
  );
}

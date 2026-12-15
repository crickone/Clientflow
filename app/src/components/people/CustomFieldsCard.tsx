"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel } from "@/components/ui/Card";
import { saveEntityCustomFieldsAction } from "@/app/custom-fields/actions";
import { isLikelySensitiveField, type CustomFieldEntityType } from "@/lib/customFields/model";

export interface CustomFieldDisplayItem {
  fieldId: number;
  key: string;
  label: string;
  sensitive: boolean;
  value: string;
  valueSource: "facebook" | "import" | "manual" | "lead_copy";
}

export interface CustomFieldDefinitionItem {
  id: number;
  key: string;
  label: string;
  sensitive: boolean;
}

const SOURCE_LABEL: Record<CustomFieldDisplayItem["valueSource"], string> = {
  facebook: "Facebook form",
  import: "Imported",
  manual: "Staff",
  lead_copy: "From lead",
};

export function CustomFieldsCard({
  entityType,
  entityId,
  values,
  allFields,
  title = "Form answers & details",
}: {
  entityType: CustomFieldEntityType;
  entityId: number;
  values: CustomFieldDisplayItem[];
  allFields: CustomFieldDefinitionItem[];
  title?: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [saving, startSaving] = useTransition();
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [showNewField, setShowNewField] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newValue, setNewValue] = useState("");
  const [newSensitive, setNewSensitive] = useState(false);

  const openEdit = () => {
    const initial: Record<number, string> = {};
    for (const f of allFields) initial[f.id] = "";
    for (const v of values) initial[v.fieldId] = v.value;
    setDraft(initial);
    setShowNewField(allFields.length === 0);
    setNewLabel("");
    setNewValue("");
    setNewSensitive(false);
    setEditing(true);
  };

  const onSave = () => {
    startSaving(async () => {
      const updates = Object.entries(draft).map(([fieldId, value]) => ({
        fieldId: Number(fieldId),
        value,
      }));
      const res = await saveEntityCustomFieldsAction({
        entityType,
        entityId,
        updates,
        newField:
          showNewField && newLabel.trim()
            ? { label: newLabel.trim(), value: newValue.trim(), sensitive: newSensitive }
            : null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Details saved");
      setEditing(false);
      router.refresh();
    });
  };

  const regularValues = values.filter((v) => !v.sensitive);
  const sensitiveValues = values.filter((v) => v.sensitive);

  return (
    <Card style={{ padding: 18, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <CardLabel>{title}</CardLabel>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={openEdit} style={{ height: 26, padding: "0 8px", fontSize: 12 }}>
            {values.length > 0 ? (
              <>
                <Pencil size={12} /> Edit
              </>
            ) : (
              <>
                <Plus size={12} /> Add
              </>
            )}
          </Button>
        )}
      </div>

      {!editing ? (
        values.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
            No custom form answers yet. Questions from Facebook lead forms and spreadsheet imports appear here automatically.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {regularValues.length > 0 && (
              <dl style={{ margin: 0, display: "grid", gap: 10 }}>
                {regularValues.map((item) => (
                  <div key={item.fieldId} style={{ display: "grid", gap: 2 }}>
                    <dt style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 12, color: "var(--text-tertiary)" }}>
                      <span>{item.label}</span>
                      <span style={{ fontSize: 11, opacity: 0.8 }}>{SOURCE_LABEL[item.valueSource]}</span>
                    </dt>
                    <dd style={{ margin: 0, fontSize: 13.5, color: "var(--text-primary)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {sensitiveValues.map((item) => (
              <div
                key={item.fieldId}
                style={{
                  display: "grid",
                  gap: 4,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--surface-2)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <ShieldAlert size={13} aria-hidden /> {item.label}
                  </span>
                  <Badge tone="neutral">Staff only</Badge>
                </span>
                <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-primary)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {item.value}
                </p>
                <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                  Hidden from Adonis AI and outbound messages.
                </span>
              </div>
            ))}
          </div>
        )
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {allFields.map((f) => (
            <label key={f.id} style={{ display: "grid", gap: 4 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)" }}>
                {f.sensitive && <ShieldAlert size={12} aria-hidden />}
                <span>{f.label}</span>
                {f.sensitive && <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>(Staff only)</span>}
              </span>
              <textarea
                rows={Math.min(4, Math.max(1, (draft[f.id] ?? "").split("\n").length))}
                value={draft[f.id] ?? ""}
                onChange={(e) => setDraft((prev) => ({ ...prev, [f.id]: e.target.value }))}
                placeholder="Leave blank to clear"
                style={{
                  width: "100%",
                  borderRadius: 8,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  padding: "7px 9px",
                  fontSize: 13,
                  resize: "vertical",
                }}
              />
            </label>
          ))}

          {!showNewField ? (
            <button
              type="button"
              onClick={() => setShowNewField(true)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "none",
                border: "none",
                padding: 0,
                fontSize: 12.5,
                color: "var(--accent)",
                cursor: "pointer",
                justifySelf: "start",
              }}
            >
              <Plus size={13} /> Add new custom field
            </button>
          ) : (
            <div style={{ display: "grid", gap: 8, padding: 10, borderRadius: 8, border: "1px dashed var(--hairline)", background: "var(--surface-2)" }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>New custom field</div>
              <input
                type="text"
                placeholder="Field name (e.g. Referred by)"
                value={newLabel}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewLabel(val);
                  setNewSensitive(isLikelySensitiveField(val));
                }}
                style={{
                  borderRadius: 8,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  padding: "6px 9px",
                  fontSize: 13,
                }}
              />
              <input
                type="text"
                placeholder="Value"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                style={{
                  borderRadius: 8,
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  padding: "6px 9px",
                  fontSize: 13,
                }}
              />
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)" }}>
                <input
                  type="checkbox"
                  checked={newSensitive}
                  onChange={(e) => setNewSensitive(e.target.checked)}
                />
                <ShieldAlert size={12} /> Staff only (hidden from Adonis AI)
              </label>
            </div>
          )}

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" onClick={onSave} loading={saving}>
              Save
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

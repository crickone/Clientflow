"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, FileUp, Upload } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  getMigrationPlatform,
  parsePlatformCsv,
  type MigrationPlatformSpec,
} from "@/lib/platformImport/presets";
import {
  importFromPlatformAction,
  type PlatformImportResult,
} from "@/app/settings/import/[platform]/actions";

export function PlatformImportWizard({
  spec,
  existingPlanNames,
}: {
  spec: MigrationPlatformSpec;
  existingPlanNames: string[];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [csvText, setCsvText] = useState<string>("");
  const [linkMemberships, setLinkMemberships] = useState<boolean>(spec.supportsMemberships);
  const [createMissingPlans, setCreateMissingPlans] = useState<boolean>(spec.supportsMemberships);
  const [result, setResult] = useState<PlatformImportResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const existingSet = useMemo(
    () => new Set(existingPlanNames.map((n) => n.trim().toLowerCase())),
    [existingPlanNames],
  );

  const preview = useMemo(
    () => (csvText ? parsePlatformCsv(spec.id, csvText) : null),
    [csvText, spec.id],
  );

  const missingPlans = useMemo(
    () => (preview ? preview.distinctPlans.filter((p) => !existingSet.has(p.name.trim().toLowerCase())) : []),
    [preview, existingSet],
  );

  function handleFile(file: File) {
    if (file.size > 15 * 1024 * 1024) {
      toast.error("File must be under 15 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFileName(file.name);
      setCsvText(String(reader.result ?? ""));
      setResult(null);
    };
    reader.readAsText(file);
  }

  function runImport() {
    if (!csvText || !preview || preview.totals.valid === 0) return;
    startTransition(async () => {
      const res = await importFromPlatformAction({
        platform: spec.id,
        csvText,
        linkMemberships,
        createMissingPlans,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setResult(res);
      toast.success(`Imported ${res.inserted} ${spec.entityLabel} from ${spec.name}`);
    });
  }

  const detectedOther =
    preview?.detectedPlatform && preview.detectedPlatform !== spec.id
      ? getMigrationPlatform(preview.detectedPlatform)
      : null;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {/* Export guide */}
      <Card style={{ padding: 20 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginBottom: 10 }}>
          How to export from {spec.name}
        </div>
        <ol
          style={{
            margin: 0,
            paddingLeft: 20,
            display: "grid",
            gap: 6,
            fontSize: 13.5,
            color: "var(--text-secondary)",
            lineHeight: 1.55,
          }}
        >
          {spec.howToExport.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Card>

      {/* File picker */}
      <Card style={{ padding: 22 }}>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,text/csv,text/plain"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = "";
          }}
        />

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                background: "var(--accent-soft)",
                color: "var(--accent-ink)",
                display: "inline-grid",
                placeItems: "center",
              }}
            >
              <FileUp size={18} />
            </span>
            <div>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>
                {fileName ?? `Upload your ${spec.name} CSV export`}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                Existing people are matched by email or phone and updated without creating duplicates.
              </div>
            </div>
          </div>

          <Button type="button" variant={fileName ? "outline" : "primary"} onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> {fileName ? "Choose another file" : "Select CSV file"}
          </Button>
        </div>
      </Card>

      {/* Auto-detect cross-platform nudge */}
      {detectedOther && (
        <Card style={{ padding: 14, borderColor: "var(--warning)", background: "var(--warning-soft)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, color: "var(--text-primary)" }}>
              <AlertCircle size={16} style={{ color: "var(--warning)", flexShrink: 0 }} />
              <span>
                These headers look like a <strong>{detectedOther.name}</strong> export.
              </span>
            </div>
            <Link href={`/settings/import/${detectedOther.id}`}>
              <Button variant="outline" size="sm">
                Switch to {detectedOther.name} importer <ArrowRight size={13} />
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {/* Result card */}
      {result && (
        <Card style={{ padding: 22, borderColor: "var(--success)", background: "var(--success-soft)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <CheckCircle2 size={20} style={{ color: "var(--success)" }} />
            <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)" }}>
              {spec.name} import complete
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, marginBottom: 16 }}>
            <MetricTile label="Added" value={result.inserted} />
            <MetricTile label="Updated" value={result.updated} />
            <MetricTile label="Unchanged" value={result.duplicates} />
            {spec.supportsMemberships && <MetricTile label="Memberships" value={result.membershipsLinked} />}
            {result.plansCreated > 0 && <MetricTile label="Plans created" value={result.plansCreated} />}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Link href="/clients">
              <Button>View clients</Button>
            </Link>
            {spec.supportsMemberships && (
              <Link href="/memberships">
                <Button variant="outline">Review membership plans</Button>
              </Link>
            )}
          </div>
        </Card>
      )}

      {/* Dry-run preview */}
      {preview && !result && (
        <Card style={{ padding: 22, display: "grid", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ fontSize: 15.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Dry-run preview
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                Nothing has been written yet. Review the mapped rows below and click Import.
              </div>
            </div>
            <Button
              type="button"
              onClick={runImport}
              disabled={preview.totals.valid === 0 || isPending}
              loading={isPending}
            >
              Import {preview.totals.valid.toLocaleString()} {spec.entityLabel}
            </Button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
            <MetricTile label="Ready to import" value={preview.totals.valid} />
            <MetricTile label="Skipped (invalid)" value={preview.totals.invalid} />
            {spec.supportsMemberships && (
              <MetricTile label="Active memberships" value={preview.totals.withActiveMembership} />
            )}
            <MetricTile label="With notes / alerts" value={preview.totals.withMedicalNotes} />
          </div>

          {spec.supportsMemberships && preview.distinctPlans.length > 0 && (
            <div
              style={{
                padding: 14,
                borderRadius: 10,
                background: "var(--surface-2)",
                border: "1px solid var(--hairline)",
                display: "grid",
                gap: 10,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                Detected active membership plans ({preview.distinctPlans.length})
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {preview.distinctPlans.map((p) => {
                  const exists = existingSet.has(p.name.trim().toLowerCase());
                  return (
                    <Badge key={p.name} tone={exists ? "green" : "neutral"}>
                      {p.name} ({p.activeCount}) {exists ? "· matched" : "· new"}
                    </Badge>
                  );
                })}
              </div>
              <div style={{ display: "grid", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={linkMemberships}
                    onChange={(e) => setLinkMemberships(e.target.checked)}
                  />
                  Link active memberships onto imported clients
                </label>
                {linkMemberships && missingPlans.length > 0 && (
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={createMissingPlans}
                      onChange={(e) => setCreateMissingPlans(e.target.checked)}
                    />
                    Auto-create {missingPlans.length} unmatched plan{missingPlans.length === 1 ? "" : "s"} (price set to €0 until reviewed)
                  </label>
                )}
              </div>
            </div>
          )}

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left", color: "var(--text-tertiary)" }}>
                  <th style={{ padding: "8px 10px" }}>Name</th>
                  <th style={{ padding: "8px 10px" }}>Email</th>
                  <th style={{ padding: "8px 10px" }}>Phone</th>
                  {spec.supportsMemberships && <th style={{ padding: "8px 10px" }}>Membership</th>}
                  <th style={{ padding: "8px 10px" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, 8).map((r) => (
                  <tr key={r.rowNumber} style={{ borderBottom: "1px solid var(--hairline)" }}>
                    <td style={{ padding: "8px 10px", fontWeight: 500, color: "var(--text-primary)" }}>
                      {[r.firstName, r.lastName].filter(Boolean).join(" ") || "-"}
                    </td>
                    <td style={{ padding: "8px 10px", color: "var(--text-secondary)" }}>{r.email || "-"}</td>
                    <td style={{ padding: "8px 10px", color: "var(--text-secondary)" }}>{r.phone || "-"}</td>
                    {spec.supportsMemberships && (
                      <td style={{ padding: "8px 10px", color: "var(--text-secondary)" }}>
                        {r.membershipPlan ? (
                          <span>
                            {r.membershipPlan}
                            {!r.membershipActive ? " (inactive)" : ""}
                          </span>
                        ) : (
                          "-"
                        )}
                      </td>
                    )}
                    <td style={{ padding: "8px 10px" }}>
                      {r.valid ? (
                        <Badge tone="green">Ready</Badge>
                      ) : (
                        <Badge tone="red">{r.errors[0] ?? "Invalid"}</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.rows.length > 8 && (
              <div style={{ marginTop: 8, fontSize: 12, color: "var(--text-tertiary)" }}>
                Showing first 8 of {preview.rows.length.toLocaleString()} rows.
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: number }) {
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 10,
        background: "var(--surface-2)",
        border: "1px solid var(--hairline)",
        display: "grid",
        gap: 2,
      }}
    >
      <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>{label}</span>
      <strong style={{ fontSize: 20, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
        {value.toLocaleString()}
      </strong>
    </div>
  );
}

"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp, Send, ShieldAlert, Star, Upload } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dim, SectionTitle, Stat, Stepper, Warn, card, dropzone, hint, select } from "@/components/import/WizardParts";
import {
  mapRow,
  normalizeDate,
  parseCsv,
  suggestCustomFieldColumns,
  suggestMapping,
  validateRow,
  FIELD_LABELS,
  MEMBER_FIELDS,
  type ColumnMapping,
  type CustomFieldColumnMapping,
  type MemberField,
  type ParsedCsv,
} from "@/lib/memberImport";
import { classifyImportRows, type ExistingPerson, type ImportRowStatus } from "@/lib/people/importPreview";
import { importMembersAction, type ImportResult } from "@/app/clients/import/actions";
import { bulkInviteMembersAction } from "@/app/clients/appAccessActions";

const PREVIEW_LIMIT = 100;
const STEPS = ["Upload", "Map columns", "Preview", "Done"];

export function ImportWizard({
  availablePlans,
  existingPeople,
  emailReady,
  membersLabel,
}: {
  availablePlans: string[];
  existingPeople: ExistingPerson[];
  emailReady: boolean;
  membersLabel: string;
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(1);
  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [customFields, setCustomFields] = useState<CustomFieldColumnMapping[]>([]);
  const [parsingFile, setParsingFile] = useState(false);
  const [createMemberships, setCreateMemberships] = useState(true);
  const [importing, startImport] = useTransition();
  const [inviting, startInvite] = useTransition();
  const [result, setResult] = useState<ImportResult | null>(null);

  const hasPlans = availablePlans.length > 0;

  const applyParsed = (name: string, text: string, p: ParsedCsv) => {
    const suggested = suggestMapping(p.headers);
    setFileName(name);
    setCsvText(text);
    setParsed(p);
    setMapping(suggested);
    setCustomFields(suggestCustomFieldColumns(p.headers, suggested, p.rows));
    setStep(2);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const isExcel = /\.(xlsx|xls|xlsm|xlsb|ods)$/i.test(file.name);
    if (isExcel) {
      setParsingFile(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/clients/import/parse", { method: "POST", body: fd });
        const data = (await res.json()) as
          | { ok: true; headers: string[]; rows: string[][]; delimiter: string; csvText: string }
          | { ok: false; error: string };
        if (!res.ok || !data.ok) {
          toast.error(!data.ok ? data.error : "Couldn't read that spreadsheet.");
          return;
        }
        applyParsed(file.name, data.csvText, {
          headers: data.headers,
          rows: data.rows,
          delimiter: data.delimiter,
        });
      } catch {
        toast.error("Couldn't upload that spreadsheet for parsing.");
      } finally {
        setParsingFile(false);
      }
      return;
    }

    const text = await file.text();
    const p = parseCsv(text);
    if (p.headers.length === 0 || p.rows.length === 0) {
      toast.error("Couldn't read any rows from that file.");
      return;
    }
    applyParsed(file.name, text, p);
  };

  const setField = (field: MemberField, value: string) =>
    setMapping((prev) => {
      const next = { ...prev };
      if (value === "") delete next[field];
      else next[field] = Number(value);
      if (parsed) {
        setCustomFields((prevCf) => {
          const prevByCol = new Map(prevCf.map((c) => [c.colIndex, c]));
          return suggestCustomFieldColumns(parsed.headers, next, parsed.rows).map(
            (c) => prevByCol.get(c.colIndex) ?? c,
          );
        });
      }
      return next;
    });

  const updateCustomCol = (colIndex: number, patch: Partial<CustomFieldColumnMapping>) =>
    setCustomFields((prev) => prev.map((c) => (c.colIndex === colIndex ? { ...c, ...patch } : c)));

  const nameMapped = mapping.fullName !== undefined || mapping.firstName !== undefined || mapping.lastName !== undefined;
  const contactMapped = mapping.email !== undefined || mapping.phone !== undefined;
  const activeCustomFields = customFields.filter((c) => c.include && c.label.trim());

  // ── preview: validate + match people by the import's own rule (lib/people/importPreview) ──
  const preview = useMemo(() => {
    if (!parsed) return null;
    const planSet = new Set(availablePlans.map((p) => p.trim().toLowerCase()));
    const mapped = parsed.rows.map((row) => mapRow(row, mapping));
    const statuses = classifyImportRows(mapped, existingPeople);
    let nNew = 0;
    let nExisting = 0;
    let nRepeat = 0;
    let nInvalid = 0;
    let nPlans = 0;
    const view = mapped.map((m, i) => {
      const v = validateRow(m);
      const status = statuses[i];
      if (status === "invalid") nInvalid++;
      else if (status === "existing") nExisting++;
      else if (status === "repeat") nRepeat++;
      else {
        nNew++;
        if (createMemberships && m.membershipPlan && planSet.has(m.membershipPlan.trim().toLowerCase())) nPlans++;
      }
      return { m, status, warnings: v.warnings, errors: v.errors };
    });
    return { view, nNew, nExisting, nRepeat, nInvalid, nPlans, total: parsed.rows.length };
  }, [parsed, mapping, existingPeople, availablePlans, createMemberships]);
  const memberWord = membersLabel.replace(/s$/, "");

  const runImport = () =>
    startImport(async () => {
      const res = await importMembersAction({ csvText, mapping, createMemberships, customFields: activeCustomFields });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setResult(res);
      setStep(4);
    });

  const inviteAll = () =>
    startInvite(async () => {
      const res = await bulkInviteMembersAction(null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`${res.sent} invite${res.sent === 1 ? "" : "s"} sent` + (res.skipped ? ` · ${res.skipped} skipped` : ""));
      router.refresh();
    });

  return (
    <div style={{ maxWidth: 900 }}>
      <Stepper step={step} labels={STEPS} />

      {/* ── Step 1: upload ── */}
      {step === 1 && (
        <div style={card}>
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              onFile(e.dataTransfer.files?.[0]);
            }}
            style={dropzone}
          >
            <FileUp size={28} color="var(--accent)" />
            <div style={{ fontSize: 15, color: "var(--text-primary)", fontWeight: 500 }}>
              {parsingFile ? "Reading spreadsheet…" : "Drop a CSV or Excel file here, or click to choose"}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", textAlign: "center", maxWidth: 460, lineHeight: 1.5 }}>
              Supports .csv, .xls, and .xlsx exports from Mindbody, Glofox, LegitFit, TeamUp, or Facebook lead forms. Extra columns can be saved automatically as custom fields.
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.tsv,.txt,.xls,.xlsx,text/csv,text/tab-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              hidden
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </div>
        </div>
      )}

      {/* ── Step 2: map columns ── */}
      {step === 2 && parsed && (
        <div style={card}>
          <SectionTitle>Map your columns</SectionTitle>
          <p style={hint}>
            <strong>{fileName}</strong> · {parsed.headers.length} columns · {parsed.rows.length} rows.
            We&apos;ve guessed the mapping — adjust anything that looks off.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
            {MEMBER_FIELDS.map((field) => (
              <div key={field} style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: 12, alignItems: "center" }}>
                <label htmlFor={`map-${field}`} style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                  {FIELD_LABELS[field]}
                </label>
                <select
                  id={`map-${field}`}
                  value={mapping[field] ?? ""}
                  onChange={(e) => setField(field, e.target.value)}
                  style={select}
                >
                  <option value="">— Skip —</option>
                  {parsed.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {customFields.length > 0 && (
            <div style={{ borderTop: "1px solid var(--hairline)", marginTop: 16, paddingTop: 14 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Extra columns → Custom fields
              </div>
              <p style={{ ...hint, marginTop: 2, marginBottom: 10 }}>
                Tick any extra columns (such as lead-form questions) to save them as dynamic custom fields on each profile. Placeholder text like &ldquo;Type here&rdquo; is skipped automatically.
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {customFields.map((cf) => (
                  <div
                    key={cf.colIndex}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "auto 1fr auto",
                      gap: 10,
                      alignItems: "center",
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: "1px solid var(--hairline)",
                      background: cf.include ? "var(--surface-2)" : "transparent",
                      opacity: cf.include ? 1 : 0.65,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cf.include}
                      onChange={(e) => updateCustomCol(cf.colIndex, { include: e.target.checked })}
                      aria-label={`Include ${cf.label}`}
                    />
                    <input
                      type="text"
                      value={cf.label}
                      disabled={!cf.include}
                      onChange={(e) => updateCustomCol(cf.colIndex, { label: e.target.value })}
                      style={{
                        ...select,
                        padding: "6px 10px",
                        fontSize: 13,
                      }}
                    />
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        color: cf.sensitive ? "var(--text-primary)" : "var(--text-tertiary)",
                        whiteSpace: "nowrap",
                      }}
                      title="Staff-only fields are hidden from Adonis AI and outbound messages"
                    >
                      <input
                        type="checkbox"
                        checked={cf.sensitive}
                        disabled={!cf.include}
                        onChange={(e) => updateCustomCol(cf.colIndex, { sensitive: e.target.checked })}
                      />
                      <ShieldAlert size={13} /> Staff only
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!nameMapped && <Warn>Map at least a name column to continue.</Warn>}
          {nameMapped && !contactMapped && (
            <Warn>No email or phone mapped — those members won&apos;t be reachable, but you can still import them.</Warn>
          )}

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button size="sm" onClick={() => setStep(3)} disabled={!nameMapped} style={{ marginLeft: "auto" }}>
              Preview
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 3: preview + validate ── */}
      {step === 3 && preview && (
        <div style={card}>
          <SectionTitle>Preview</SectionTitle>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "2px 0 6px" }}>
            <Stat tone="good" label={`${preview.nNew} new`} />
            <Stat tone="muted" label={`${preview.nExisting} already a ${memberWord}`} />
            {preview.nRepeat > 0 && <Stat tone="muted" label={`${preview.nRepeat} repeated in the file`} />}
            <Stat tone="bad" label={`${preview.nInvalid} invalid`} />
            {activeCustomFields.length > 0 && (
              <Stat tone="accent" label={`${activeCustomFields.length} custom field${activeCustomFields.length === 1 ? "" : "s"}`} />
            )}
            {createMemberships && hasPlans && <Stat tone="accent" label={`${preview.nPlans} membership match`} />}
          </div>
          <p style={hint}>
            A row for someone who is already a {memberWord} (same email or phone and first name) fills their
            empty details. A different first name on a shared email or phone is a new {memberWord}. Invalid
            rows are skipped. Showing the first {Math.min(PREVIEW_LIMIT, preview.total)} of {preview.total}.
          </p>

          {hasPlans && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)", margin: "2px 0 6px" }}>
              <input type="checkbox" checked={createMemberships} onChange={(e) => setCreateMemberships(e.target.checked)} />
              Link members to a membership plan when the plan name matches
            </label>
          )}

          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  {["Status", "Name", "Email", "Phone", "Join date", "Plan"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.view.slice(0, PREVIEW_LIMIT).map((r, i) => (
                  <tr key={i}>
                    <td className="dt-nowrap">
                      <StatusPill status={r.status} memberWord={memberWord} />
                    </td>
                    <td className="dt-nowrap">{[r.m.firstName, r.m.lastName].filter(Boolean).join(" ") || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{r.m.email || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{r.m.phone || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{r.m.joinDate ? normalizeDate(r.m.joinDate) ?? <Dim>bad</Dim> : <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{r.m.membershipPlan || <Dim>—</Dim>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button size="sm" onClick={runImport} loading={importing} disabled={preview.nInvalid === preview.total} style={{ marginLeft: "auto" }}>
              <Upload size={14} /> {preview.nNew > 0 ? `Import ${preview.nNew} ${membersLabel}` : `Update ${preview.nExisting + preview.nRepeat} existing`}
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 4: done ── */}
      {step === 4 && result && (
        <div style={card}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <CheckCircle2 size={22} color="#22c55e" />
            <SectionTitle>Import complete</SectionTitle>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "4px 0 8px" }}>
            <Stat tone="good" label={`${result.inserted} imported`} />
            {result.updated > 0 && <Stat tone="muted" label={`${result.updated} existing updated`} />}
            <Stat tone="muted" label={`${result.duplicates} duplicates skipped`} />
            <Stat tone="bad" label={`${result.invalid} invalid skipped`} />
            {result.membershipsLinked > 0 && <Stat tone="accent" label={`${result.membershipsLinked} memberships linked`} />}
            {result.customFieldsSaved > 0 && <Stat tone="accent" label={`${result.customFieldsSaved} custom field values saved`} />}
          </div>

          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 14, marginTop: 6 }}>
            <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>Invite them to the member app</div>
            <p style={hint}>
              Email every {membersLabel.replace(/s$/, "")} with an address and no login yet a link to set their password.
              {!emailReady && " Connect Gmail or Resend in Settings → Email first."}
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" onClick={inviteAll} loading={inviting} disabled={!emailReady}>
                <Send size={14} /> Invite members to the app
              </Button>
              <Link href="/clients">
                <Button variant="outline" size="sm">
                  Done
                </Button>
              </Link>
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 14, marginTop: 14 }}>
            <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: 6 }}>
              <Star size={14} /> Recover your Google Reviews (Migration Sprint)
            </div>
            <p style={hint}>
              Moving from Fresha, LegitFit, or another marketplace? Reviews hosted on old marketplaces do not transfer automatically. Draft a 4-week Google Review sprint for your loyal {membersLabel} so you own your social proof on Google Maps.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link
                href={`/adonis?prompt=${encodeURIComponent(
                  "Plan a 4-week Google Review migration sprint for our most loyal recently imported clients: draft a warm WhatsApp and email check-in asking for an honest Google review, plus a simple 4-week cadence.",
                )}`}
              >
                <Button variant="outline" size="sm">
                  <Star size={14} /> Launch Google Review Sprint
                </Button>
              </Link>
              <Link href="/settings/integrations/google">
                <Button variant="ghost" size="sm">
                  Connect Google Business Profile
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── small presentational bits ─────────────────────────────────────────────────

function StatusPill({ status, memberWord }: { status: ImportRowStatus; memberWord: string }) {
  const map: Record<ImportRowStatus, { label: string; tone: "neutral" | "amber" | "green" | "red" }> = {
    new: { label: "New", tone: "green" },
    existing: { label: `Already a ${memberWord}`, tone: "neutral" },
    repeat: { label: "Repeat in file", tone: "neutral" },
    invalid: { label: "Invalid", tone: "red" },
  };
  const m = map[status];
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

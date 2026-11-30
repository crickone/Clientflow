"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, FileUp, Upload } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dim, SectionTitle, Stat, Stepper, Warn, card, dropzone, hint, select } from "@/components/import/WizardParts";
import { MAX_IMPORT_ROWS, parseCsv, type ParsedCsv } from "@/lib/memberImport";
import {
  LEAD_FIELDS,
  LEAD_FIELD_LABELS,
  MAX_IMPORT_PAYLOAD_BYTES,
  fieldForColumn,
  importPayloadBytes,
  leadRowDate,
  mapLeadRow,
  setColumnField,
  suggestLeadMapping,
  validateLeadRow,
  type LeadColumnMapping,
  type LeadField,
} from "@/lib/leadImport";
import {
  classifyLeadImportRows,
  type ExistingLeadPerson,
  type ExistingPerson,
  type LeadImportRowStatus,
} from "@/lib/people/importPreview";
import { importLeadsAction } from "@/app/leads/import/actions";
import type { LeadImportResult } from "@/lib/leads/importList";

const PREVIEW_LIMIT = 100;
const STEPS = ["Upload", "Match columns", "Board", "Preview", "Done"];
/** Past this the file is not even read: it could never fit the request. */
const MAX_READ_BYTES = 4 * MAX_IMPORT_PAYLOAD_BYTES;
const LIMIT_MB = Math.floor(MAX_IMPORT_PAYLOAD_BYTES / 1_000_000);

export interface BoardOption {
  id: number;
  name: string;
  entryStageId: number | null;
  stages: { id: number; name: string }[];
}

export function LeadImportWizard({
  boards,
  defaultBoardId,
  existingLeads,
  existingClients,
}: {
  boards: BoardOption[];
  defaultBoardId: number;
  existingLeads: ExistingLeadPerson[];
  existingClients: ExistingPerson[];
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(1);
  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [mapping, setMapping] = useState<LeadColumnMapping>({});
  const startBoard = boards.find((b) => b.id === defaultBoardId) ?? boards[0];
  const [boardId, setBoardId] = useState<number>(startBoard?.id ?? defaultBoardId);
  const [stageId, setStageId] = useState<number | null>(startBoard?.entryStageId ?? startBoard?.stages[0]?.id ?? null);
  const [followUps, setFollowUps] = useState(false);
  const [importing, startImport] = useTransition();
  const [result, setResult] = useState<LeadImportResult | null>(null);

  const board = boards.find((b) => b.id === boardId) ?? null;
  const stageName = board?.stages.find((s) => s.id === stageId)?.name ?? "";

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const tooBig = `That file is too big to import in one go (the limit is about ${LIMIT_MB} MB). Split it into smaller files.`;
    if (file.size > MAX_READ_BYTES) {
      toast.error(tooBig);
      return;
    }
    const text = await file.text();
    // The file goes to the server JSON-encoded in one request, so the limit is on that size, not the file's.
    if (importPayloadBytes(text) > MAX_IMPORT_PAYLOAD_BYTES) {
      toast.error(tooBig);
      return;
    }
    const p = parseCsv(text);
    if (p.headers.length === 0 || p.rows.length === 0) {
      toast.error("Couldn't read any rows from that file.");
      return;
    }
    if (p.rows.length > MAX_IMPORT_ROWS) {
      toast.error(`That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).`);
      return;
    }
    setFileName(file.name);
    setCsvText(text);
    setParsed(p);
    setMapping(suggestLeadMapping(p.headers));
    setStep(2);
  };

  const pickBoard = (id: number) => {
    const b = boards.find((x) => x.id === id);
    setBoardId(id);
    setStageId(b?.entryStageId ?? b?.stages[0]?.id ?? null);
  };

  const contactMatched = mapping.email !== undefined || mapping.phone !== undefined;
  const nameMatched = mapping.firstName !== undefined || mapping.lastName !== undefined || mapping.fullName !== undefined;

  // ── preview: check each row and match people by the import's own rule (lib/people/importPreview) ──
  // The whole file is classified once the preview step is reached, not on every column change.
  const atPreview = step === 4;
  const preview = useMemo(() => {
    if (!parsed || !atPreview) return null;
    const mapped = parsed.rows.map((row) => mapLeadRow(row, mapping));
    const statuses = classifyLeadImportRows(mapped, existingLeads, existingClients);
    const counts: Record<LeadImportRowStatus, number> = { new: 0, lead: 0, client: 0, repeat: 0, invalid: 0 };
    const view = mapped.map((r, i) => {
      counts[statuses[i]]++;
      return { r, status: statuses[i], errors: validateLeadRow(r).errors };
    });
    return { view, counts, total: parsed.rows.length };
  }, [atPreview, parsed, mapping, existingLeads, existingClients]);

  const runImport = () =>
    startImport(async () => {
      if (stageId == null) return;
      let res: Awaited<ReturnType<typeof importLeadsAction>>;
      try {
        res = await importLeadsAction({ csvText, mapping, pipelineId: boardId, stageId, followUps });
      } catch {
        toast.error("The import did not go through. Check the board, then try again or split the file into smaller files.");
        return;
      }
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setResult(res);
      setStep(5);
    });

  const toAdd = preview ? preview.counts.new + preview.counts.client : 0;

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
            <div style={{ fontSize: 15, color: "var(--text-primary)", fontWeight: 500 }}>Drop a CSV here, or click to choose</div>
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", textAlign: "center", maxWidth: 460, lineHeight: 1.5 }}>
              A lead list from GoHighLevel, Facebook lead forms or a spreadsheet. Comma, tab or semicolon separated. Up to{" "}
              {MAX_IMPORT_ROWS.toLocaleString()} rows and about {LIMIT_MB} MB. You match the columns in the next step.
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
              hidden
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </div>
        </div>
      )}

      {/* ── Step 2: match columns ── */}
      {step === 2 && parsed && (
        <div style={card}>
          <SectionTitle>Match your columns</SectionTitle>
          <p style={hint}>
            <strong>{fileName}</strong> · {parsed.headers.length} columns · {parsed.rows.length} rows. We matched what we could. Change anything
            that looks wrong.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
            {parsed.headers.map((h, col) => {
              const sample = parsed.rows.find((r) => (r[col] ?? "").trim())?.[col]?.trim() ?? "";
              return (
                <div key={col} style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: 12, alignItems: "center" }}>
                  <label htmlFor={`col-${col}`} style={{ fontSize: 13.5, color: "var(--text-secondary)", minWidth: 0 }}>
                    <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{h || `Column ${col + 1}`}</div>
                    {sample && (
                      <div style={{ fontSize: 12, color: "var(--text-tertiary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sample}</div>
                    )}
                  </label>
                  <select
                    id={`col-${col}`}
                    value={fieldForColumn(mapping, col) ?? ""}
                    onChange={(e) => setMapping((prev) => setColumnField(prev, col, (e.target.value || null) as LeadField | null))}
                    style={select}
                  >
                    <option value="">— Skip —</option>
                    {LEAD_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {LEAD_FIELD_LABELS[f]}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {!contactMatched && <Warn>Match an email or a phone column to continue.</Warn>}
          {contactMatched && !nameMatched && <Warn>No name column matched. These leads will show their email or phone.</Warn>}

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button size="sm" onClick={() => setStep(3)} disabled={!contactMatched} style={{ marginLeft: "auto" }}>
              Next
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 3: board and column ── */}
      {step === 3 && parsed && (
        <div style={card}>
          <SectionTitle>Where they go</SectionTitle>
          <p style={hint}>New leads land on this board, in this column. Leads you already have stay where they are.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
            <div style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: 12, alignItems: "center" }}>
              <label htmlFor="import-board" style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                Board
              </label>
              <select id="import-board" value={boardId} onChange={(e) => pickBoard(Number(e.target.value))} style={select}>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: 12, alignItems: "center" }}>
              <label htmlFor="import-column" style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                Column
              </label>
              <select id="import-column" value={stageId ?? ""} onChange={(e) => setStageId(Number(e.target.value))} style={select}>
                {(board?.stages ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.id === board?.entryStageId ? " (first column)" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {stageId == null && <Warn>This board has no columns yet.</Warn>}

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button size="sm" onClick={() => setStep(4)} disabled={stageId == null} style={{ marginLeft: "auto" }}>
              Preview
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 4: preview ── */}
      {step === 4 && preview && (
        <div style={card}>
          <SectionTitle>Preview</SectionTitle>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "2px 0 6px" }}>
            <Stat tone="good" label={`${preview.counts.new} new`} />
            <Stat tone="muted" label={`${preview.counts.lead} already a lead`} />
            {preview.counts.client > 0 && <Stat tone="accent" label={`${preview.counts.client} already a client`} />}
            {preview.counts.repeat > 0 && <Stat tone="muted" label={`${preview.counts.repeat} repeated in the file`} />}
            <Stat tone="bad" label={`${preview.counts.invalid} invalid`} />
          </div>
          <p style={hint}>
            A row for someone who is already a lead (same email or phone and first name) fills their empty details. Their card stays where it
            is. A row for a client adds a lead linked to them. A different first name on a shared email or phone is a new lead. Rows with no
            email or phone, or a bad one, are skipped. A repeat in the file adds any details the earlier row lacked. Showing the first {Math.min(PREVIEW_LIMIT, preview.total)} of {preview.total}.
          </p>

          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  {["Status", "Name", "Email", "Phone", "Campaign", "Source", "Date added"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.view.slice(0, PREVIEW_LIMIT).map((v, i) => (
                  <tr key={i}>
                    <td className="dt-nowrap">
                      <StatusPill status={v.status} />
                      {v.status === "invalid" && v.errors.length > 0 && <Dim> {v.errors.join(", ")}</Dim>}
                    </td>
                    <td className="dt-nowrap">{[v.r.firstName, v.r.lastName].filter(Boolean).join(" ") || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{v.r.email || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{v.r.phone || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{v.r.campaign || <Dim>—</Dim>}</td>
                    <td className="dt-nowrap">{v.r.source || <Dim>import</Dim>}</td>
                    <td className="dt-nowrap">{v.r.dateAdded ? leadRowDate(v.r) ?? <Dim>bad</Dim> : <Dim>—</Dim>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)", margin: "6px 0 0" }}>
            <input type="checkbox" checked={followUps} onChange={(e) => setFollowUps(e.target.checked)} />
            Start follow-ups for these leads
          </label>
          <p style={hint}>
            {stageId != null && stageId === board?.entryStageId
              ? "Ticked: each new lead gets the first-column messages, and where the AI call is switched on, each lead with a phone gets a call."
              : `Ticked: each new lead starts the follow-ups set for ${stageName || "this column"}.`}{" "}
            {followUps ? "You get one notification for the import." : "Not ticked: nothing is sent, nobody is called and nobody is alerted."}
          </p>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Button variant="ghost" size="sm" onClick={() => setStep(3)}>
              Back
            </Button>
            <Button size="sm" onClick={runImport} loading={importing} disabled={preview.counts.invalid === preview.total} style={{ marginLeft: "auto" }}>
              <Upload size={14} /> {toAdd > 0 ? `Import ${toAdd} lead${toAdd === 1 ? "" : "s"}` : `Update ${preview.counts.lead + preview.counts.repeat} existing`}
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 5: done ── */}
      {step === 5 && result && (
        <div style={card}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <CheckCircle2 size={22} color="#22c55e" />
            <SectionTitle>Import complete</SectionTitle>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "4px 0 8px" }}>
            <Stat tone="good" label={`${result.added} added`} />
            {result.linkedToClients > 0 && <Stat tone="accent" label={`${result.linkedToClients} linked to a client`} />}
            <Stat tone="muted" label={`${result.updated} updated`} />
            {result.skipped.nothingNew > 0 && <Stat tone="muted" label={`${result.skipped.nothingNew} already a lead, nothing new`} />}
            {result.repeats > 0 && <Stat tone="muted" label={`${result.repeats} repeated in the file`} />}
            {result.skipped.noContact > 0 && <Stat tone="bad" label={`${result.skipped.noContact} skipped: no email or phone`} />}
            {result.skipped.badEmail > 0 && <Stat tone="bad" label={`${result.skipped.badEmail} skipped: invalid email`} />}
            {result.skipped.badPhone > 0 && <Stat tone="bad" label={`${result.skipped.badPhone} skipped: invalid phone`} />}
            {result.skipped.failed > 0 && <Stat tone="bad" label={`${result.skipped.failed} could not be saved`} />}
          </div>
          {result.failures.length > 0 && (
            <p style={hint}>
              {result.failures.map((f) => (
                <span key={f} style={{ display: "block" }}>
                  {f}
                </span>
              ))}
            </p>
          )}
          <p style={hint}>
            New leads are in {result.stageName}. {result.followUps ? "Follow-ups have started." : "No follow-ups were started."}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href={`/leads?pipeline=${result.pipelineId}`}>
              <Button size="sm">Open the board</Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: LeadImportRowStatus }) {
  const map: Record<LeadImportRowStatus, { label: string; tone: "neutral" | "amber" | "green" | "red" }> = {
    new: { label: "New", tone: "green" },
    lead: { label: "Already a lead", tone: "neutral" },
    client: { label: "Already a client", tone: "amber" },
    repeat: { label: "Repeat in file", tone: "neutral" },
    invalid: { label: "Invalid", tone: "red" },
  };
  const m = map[status];
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

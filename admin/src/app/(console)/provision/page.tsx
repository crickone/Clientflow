/// <reference types="react-dom/canary" />
"use client";

import Link from "next/link";
import { useActionState, useRef, useState, type CSSProperties } from "react";
import { useFormStatus } from "react-dom";
import { Check, Copy, Plus, X } from "lucide-react";

import { OpenBusinessButton } from "@/components/OpenBusinessButton";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { defaultPlanForVenue, PLAN_OPTIONS, type PlanKey } from "@/lib/plans";
import { notify } from "@/lib/toast";
import { openTenant } from "../gyms/[id]/actions";
import { provisionGym, type ProvisionState } from "./actions";

const initialState: ProvisionState = { ok: false };

function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button variant="primary" size="md" type="submit" loading={pending}>
      {pending ? "Creating business…" : "Create business"}
    </Button>
  );
}

const labelStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
const labelText: CSSProperties = { fontSize: 12.5, color: "var(--text-secondary)", fontWeight: 500 };

interface AdminRow {
  key: number;
  email: string;
  name: string;
}

type VenueChoice = "gym" | "clinic" | "gaa_club";

const VENUE_CHOICES: Array<{ value: VenueChoice; label: string; blurb: string }> = [
  { value: "gym", label: "Gym", blurb: "Members, classes, timetables & coaching" },
  { value: "clinic", label: "Clinic", blurb: "Clients, appointments, vouchers & care" },
  { value: "gaa_club", label: "GAA Club", blurb: "Players, squads, fixtures & 1–15 team sheets" },
];

function venueLabel(v: VenueChoice): string {
  return VENUE_CHOICES.find((c) => c.value === v)?.label ?? v;
}

function CopyButton({ text, label = "Copy", done = "Copied" }: { text: string; label?: string; done?: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify.ok(done);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify.fail("Could not copy to clipboard");
    }
  }

  return (
    <Button type="button" variant="secondary" size="sm" onClick={onCopy}>
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      {copied ? "Copied" : label}
    </Button>
  );
}

export default function ProvisionPage() {
  const [state, formAction] = useActionState(provisionGym, initialState);
  const [slug, setSlug] = useState("");
  const slugTouched = useRef(false);

  const [venueType, setVenueType] = useState<VenueChoice>("gym");
  const [planKey, setPlanKey] = useState<PlanKey>("growth");
  const [monthlyPriceEur, setMonthlyPriceEur] = useState<string>("129");
  const [aiAllowanceEur, setAiAllowanceEur] = useState<string>("25");
  const [billingExempt, setBillingExempt] = useState(false);

  const nextRowKey = useRef(1);
  const [admins, setAdmins] = useState<AdminRow[]>([{ key: 0, email: "", name: "" }]);
  const [addMe, setAddMe] = useState(true);

  const selectedPreset = PLAN_OPTIONS.find((p) => p.key === planKey);
  const isCustomised =
    selectedPreset != null &&
    (monthlyPriceEur !== String(selectedPreset.monthlyEur) || aiAllowanceEur !== String(selectedPreset.aiCreditsEur));

  function selectVenue(next: VenueChoice) {
    setVenueType(next);
    const recommended = defaultPlanForVenue(next);
    setPlanKey(recommended.key);
    setMonthlyPriceEur(String(recommended.monthlyEur));
    setAiAllowanceEur(String(recommended.aiCreditsEur));
  }

  function selectPlan(key: PlanKey) {
    setPlanKey(key);
    const found = PLAN_OPTIONS.find((p) => p.key === key);
    if (found) {
      setMonthlyPriceEur(String(found.monthlyEur));
      setAiAllowanceEur(String(found.aiCreditsEur));
    }
  }

  function updateAdmin(key: number, field: "email" | "name", value: string) {
    setAdmins((rows) => rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  }
  function addAdminRow() {
    setAdmins((rows) => [...rows, { key: nextRowKey.current++, email: "", name: "" }]);
  }
  function removeAdminRow(key: number) {
    setAdmins((rows) => (rows.length > 1 ? rows.filter((r) => r.key !== key) : rows));
  }

  if (state.ok) {
    const newAdmins = state.admins.filter((a) => a.tempPassword);
    const handoverText = newAdmins
      .map(
        (a) =>
          `${state.name} — Sign-in details\nURL: https://app.adonisagent.ie/login\nEmail: ${a.email}\nTemporary password: ${a.tempPassword}`,
      )
      .join("\n\n");

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 680 }}>
        <PageHeader
          title="Business provisioned"
          sub="The tenant database, plan settings, and initial admin logins are live."
        />
        <div
          className="card"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 18,
            borderColor: "color-mix(in srgb, var(--success) 35%, transparent)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="chip active">Live</span>
              <strong style={{ fontSize: 16, color: "var(--text-primary)" }}>{state.name}</strong>
            </div>
            <span style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12, color: "var(--text-tertiary)" }}>
              {state.slug} · {venueLabel(state.venueType)}
            </span>
          </div>

          {state.plan && (
            <div
              style={{
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius)",
                padding: "12px 14px",
                background: "var(--surface-2)",
                fontSize: 13,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{state.plan.planName}</span>
              <span style={{ color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                {state.plan.billingExempt
                  ? "Billing exempt (free pilot)"
                  : `€${(state.plan.monthlyPriceCents / 100).toFixed(0)}/mo ex-VAT`}{" "}
                · €{(state.plan.aiAllowanceCents / 100).toFixed(0)}/mo AI credits
              </span>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>Admin logins</span>
              {newAdmins.length > 0 && (
                <CopyButton text={handoverText} label="Copy sign-in details" done="Sign-in details copied" />
              )}
            </div>
            {state.admins.map((a) => (
              <div
                key={a.email}
                style={{
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: "12px 14px",
                  background: "var(--surface-2)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, flexWrap: "wrap" }}>
                  <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{a.email}</span>
                  {a.owner && <span className="chip pending_payment">Owner</span>}
                </div>
                {a.tempPassword ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <code
                      style={{
                        flex: "1 1 200px",
                        background: "var(--surface-1)",
                        border: "1px solid var(--hairline)",
                        borderRadius: "var(--radius-sm)",
                        padding: "7px 10px",
                        fontSize: 13,
                        fontFamily: "var(--font-mono), ui-monospace, monospace",
                        userSelect: "all",
                      }}
                    >
                      {a.tempPassword}
                    </code>
                    <CopyButton text={a.tempPassword} label="Copy password" done="Temporary password copied" />
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    Existing AdonisAgent account — no password changed.
                  </div>
                )}
              </div>
            ))}
          </div>

          {state.addMe && (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
              You were also granted admin access — use &ldquo;Open business&rdquo; below to jump straight in.
            </p>
          )}

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
            {state.plan?.billingExempt
              ? "Billing is exempt for this pilot account — admins can jump straight in without a payment screen."
              : "New admins are prompted to set their own password on first sign-in, then taken to billing setup."}
          </p>

          <div style={{ display: "flex", gap: 10, paddingTop: 6, borderTop: "1px solid var(--grid)", flexWrap: "wrap" }}>
            <Link className="btn btn--primary btn--md" href={`/gyms/${state.tenantId}`}>
              View business
            </Link>
            <OpenBusinessButton
              action={openTenant.bind(null, state.tenantId)}
              label="Open business"
              className="btn btn--secondary btn--md"
            />
            <a className="btn btn--ghost btn--md" href="/provision">
              Provision another
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 800 }}>
      <PageHeader
        title="Provision business"
        sub="Create a tenant database, assign its venue type and plan, and set up its first admin logins."
      />

      <form action={formAction} className="card" style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        {/* Identity */}
        <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Business details</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
            <label style={labelStyle}>
              <span style={labelText}>Business name</span>
              <input
                className="input"
                name="name"
                placeholder="e.g. Na Fianna GAA Club"
                required
                onBlur={(e) => {
                  if (!slugTouched.current) setSlug(sanitizeSlug(e.target.value));
                }}
              />
            </label>

            <label style={labelStyle}>
              <span style={labelText}>Slug</span>
              <input
                className="input"
                name="slug"
                placeholder="e.g. na-fianna-gaa"
                required
                pattern="[a-z0-9-]{2,40}"
                title="2–40 lowercase letters, numbers, or hyphens"
                value={slug}
                onChange={(e) => {
                  slugTouched.current = true;
                  setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                }}
              />
              <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                Lowercase letters, numbers, and hyphens (2–40 chars).
              </span>
            </label>
          </div>

          <fieldset style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <legend style={{ ...labelText, padding: 0, marginBottom: 4 }}>Venue type</legend>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
              {VENUE_CHOICES.map((opt) => {
                const active = venueType === opt.value;
                return (
                  <label
                    key={opt.value}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: "12px 14px",
                      borderRadius: "var(--radius)",
                      border: active ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                      background: active ? "color-mix(in srgb, var(--accent) 10%, var(--surface-2))" : "var(--surface-2)",
                      cursor: "pointer",
                      transition: "border-color 0.15s var(--ease), background 0.15s var(--ease)",
                    }}
                  >
                    <input
                      type="radio"
                      name="venueType"
                      value={opt.value}
                      checked={active}
                      onChange={() => selectVenue(opt.value)}
                      style={{ marginTop: 2 }}
                    />
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{opt.label}</span>
                      <span style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.35 }}>{opt.blurb}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </section>

        {/* Plan & billing */}
        <section style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 20, borderTop: "1px solid var(--grid)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>Plan &amp; included AI credits</h2>
            {isCustomised && selectedPreset && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => selectPlan(selectedPreset.key)}
              >
                Reset to {selectedPreset.name.replace(/^Adonis /, "")} defaults
              </button>
            )}
          </div>
          <input type="hidden" name="planKey" value={planKey} />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(215px, 1fr))", gap: 10 }}>
            {PLAN_OPTIONS.map((p) => {
              const selected = planKey === p.key;
              const isRec =
                p.recommendedFor.includes(venueType) &&
                (venueType === "gaa_club" ? p.key === "gaa_club" : p.key === "growth");
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => selectPlan(p.key)}
                  aria-pressed={selected}
                  style={{
                    textAlign: "left",
                    padding: "13px 14px",
                    borderRadius: "var(--radius)",
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "color-mix(in srgb, var(--accent) 12%, var(--surface-2))" : "var(--surface-2)",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    transition: "border-color 0.15s var(--ease), background 0.15s var(--ease)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</span>
                    {isRec && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: "1px 7px",
                          borderRadius: 999,
                          background: "var(--accent-soft)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        Recommended
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
                    €{p.monthlyEur}/mo{" "}
                    <span style={{ fontWeight: 400, fontSize: 11.5, color: "var(--text-tertiary)" }}>ex-VAT</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--green)", fontWeight: 500 }}>
                    €{p.aiCreditsEur}/mo AI credits included
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.4, marginTop: 2 }}>
                    {p.tagline}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
            <label style={labelStyle}>
              <span style={labelText}>Monthly price (€ ex-VAT)</span>
              <input
                className="input"
                type="number"
                name="monthlyPriceEur"
                min={0}
                max={10000}
                step="1"
                value={monthlyPriceEur}
                onChange={(e) => setMonthlyPriceEur(e.target.value)}
              />
              {billingExempt && (
                <span style={{ fontSize: 11.5, color: "var(--amber)" }}>
                  Waived while billing exempt — stored as the rate if exemption is removed later.
                </span>
              )}
            </label>
            <label style={labelStyle}>
              <span style={labelText}>Included AI credits (€ / month)</span>
              <input
                className="input"
                type="number"
                name="aiAllowanceEur"
                min={1}
                max={1000}
                step="1"
                value={aiAllowanceEur}
                onChange={(e) => setAiAllowanceEur(e.target.value)}
              />
            </label>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13.5, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              name="billingExempt"
              checked={billingExempt}
              onChange={(e) => setBillingExempt(e.target.checked)}
            />
            Billing exempt (free pilot — skips payment screen on first login)
          </label>
        </section>

        {/* Initial admins */}
        <section style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 20, borderTop: "1px solid var(--grid)" }}>
          <h2 className="card-title" style={{ margin: 0 }}>Initial admins</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {admins.map((row, i) => (
              <div key={row.key} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  className="input"
                  type="email"
                  name="adminEmail"
                  required={i === 0}
                  placeholder={i === 0 ? "Owner email" : "Additional admin email"}
                  value={row.email}
                  onChange={(e) => updateAdmin(row.key, "email", e.target.value)}
                  style={{ flex: "1 1 220px" }}
                />
                <input
                  className="input"
                  name="adminName"
                  placeholder="Full name (optional)"
                  value={row.name}
                  onChange={(e) => updateAdmin(row.key, "name", e.target.value)}
                  style={{ flex: "1 1 180px" }}
                />
                {i === 0 ? (
                  <span className="chip pending_payment" style={{ minWidth: 74, textAlign: "center" }}>Owner</span>
                ) : (
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    onClick={() => removeAdminRow(row.key)}
                    aria-label="Remove admin"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div>
            <Button type="button" variant="secondary" size="sm" onClick={addAdminRow}>
              <Plus size={14} aria-hidden />
              Add another admin
            </Button>
          </div>

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
            The first admin is the primary owner. Any email that already has an AdonisAgent account is granted access without changing their password.
          </p>

          <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13.5, color: "var(--text-secondary)", cursor: "pointer", marginTop: 4 }}>
            <input type="checkbox" name="addMe" checked={addMe} onChange={(e) => setAddMe(e.target.checked)} />
            Also grant me (this platform admin) admin access
          </label>
        </section>

        {state.error && (
          <div
            role="alert"
            style={{
              padding: "10px 14px",
              borderRadius: "var(--radius)",
              fontSize: 13,
              color: "var(--red)",
              background: "var(--danger-soft)",
              border: "1px solid color-mix(in srgb, var(--danger) 35%, transparent)",
            }}
          >
            {state.error}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 12, paddingTop: 12, borderTop: "1px solid var(--grid)" }}>
          <SubmitButton />
          <Link href="/gyms" className="btn btn--ghost btn--md">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

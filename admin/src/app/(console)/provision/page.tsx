/// <reference types="react-dom/canary" />
"use client";

import { useRef, useState, type CSSProperties } from "react";
import { useFormStatus } from "react-dom";
import { useActionState } from "react";

import { OpenBusinessButton } from "@/components/OpenBusinessButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { defaultPlanForVenue, PLAN_OPTIONS, type PlanKey } from "@/lib/plans";
import { openTenant } from "../gyms/[id]/actions";
import { provisionGym, type ProvisionState } from "./actions";

const initialState: ProvisionState = { ok: false };

function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button className="btn btn--primary btn--md" type="submit" disabled={pending}>
      {pending ? "Creating…" : "Create business"}
    </button>
  );
}

const label: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
const labelText: CSSProperties = { fontSize: 12.5, color: "var(--muted)" };

interface AdminRow {
  key: number;
  email: string;
  name: string;
}

type VenueChoice = "gym" | "clinic" | "gaa_club";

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
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 640 }}>
        <PageHeader eyebrow="Operate" title="Provision business" sub="Create a business, its database and its first admin logins." />
        <div className="glass" style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ fontSize: 16, fontWeight: 600, color: "var(--green)" }}>✓ {state.name} is live</div>

          {state.plan && (
            <div
              style={{
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius)",
                padding: "10px 14px",
                background: "var(--surface-2)",
                fontSize: 13,
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{state.plan.planName}</span>
              <span style={{ color: "var(--text-secondary)" }}>
                {state.plan.billingExempt
                  ? "Free pilot (billing exempt)"
                  : `€${(state.plan.monthlyPriceCents / 100).toFixed(0)}/mo ex-VAT`}{" "}
                · €{(state.plan.aiAllowanceCents / 100).toFixed(0)}/mo included AI credits
              </span>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {state.admins.map((a) => (
              <div
                key={a.email}
                style={{
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: "12px 14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, flexWrap: "wrap" }}>
                  <span style={{ color: "var(--text-primary)" }}>{a.email}</span>
                  {a.owner && (
                    <span className="chip" style={{ backgroundColor: "var(--surface-2)", color: "var(--text-tertiary)" }}>
                      Owner
                    </span>
                  )}
                </div>
                {a.tempPassword ? (
                  <div>
                    <div className="mono-label" style={{ marginBottom: 4 }}>
                      Temporary password
                    </div>
                    <code
                      style={{
                        display: "block",
                        background: "var(--surface-2)",
                        border: "1px solid var(--hairline)",
                        borderRadius: "var(--radius)",
                        padding: "8px 10px",
                        fontSize: 13,
                        userSelect: "all",
                      }}
                    >
                      {a.tempPassword}
                    </code>
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Uses their existing login.</div>
                )}
              </div>
            ))}
          </div>

          {state.addMe && (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
              You&apos;ve also been added as an admin — use &quot;Open business&quot; below to jump straight in.
            </p>
          )}

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
            {state.plan?.billingExempt
              ? "Billing is exempt for this pilot account — admins can jump straight in without a payment screen."
              : "New admins will be asked to set their own password on first sign-in, then taken to the payment screen."}
          </p>

          <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
            <a className="btn btn--primary btn--md" href={`/gyms/${state.tenantId}`}>
              View business
            </a>
            <OpenBusinessButton
              action={openTenant.bind(null, state.tenantId)}
              label="Open business"
              className="btn btn--secondary btn--md"
            />
            <a className="btn btn--secondary btn--md" href="/provision">
              Provision another
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 740 }}>
      <PageHeader eyebrow="Operate" title="Provision business" sub="Create a business, pick its plan & AI credits, and set up its first admin logins." />
      <form action={formAction} className="glass" style={{ padding: 24, display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
          <label style={label}>
            <span style={labelText}>Name</span>
            <input
              className="input"
              name="name"
              required
              onBlur={(e) => {
                if (!slugTouched.current) setSlug(sanitizeSlug(e.target.value));
              }}
            />
          </label>

          <label style={label}>
            <span style={labelText}>Slug</span>
            <input
              className="input"
              name="slug"
              required
              value={slug}
              onChange={(e) => {
                slugTouched.current = true;
                setSlug(e.target.value);
              }}
            />
          </label>
        </div>

        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <legend style={{ ...labelText, padding: 0, marginBottom: 4 }}>Venue type</legend>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {(
              [
                { value: "gym", label: "Gym" },
                { value: "clinic", label: "Clinic" },
                { value: "gaa_club", label: "GAA Club" },
              ] as const
            ).map((opt) => (
              <label key={opt.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="venueType"
                  value={opt.value}
                  checked={venueType === opt.value}
                  onChange={() => selectVenue(opt.value)}
                />
                {opt.label}
              </label>
            ))}
          </div>
        </fieldset>

        {/* Plan selector */}
        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          <legend style={{ ...labelText, padding: 0, marginBottom: 2 }}>Plan & included AI credits</legend>
          <input type="hidden" name="planKey" value={planKey} />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(205px, 1fr))", gap: 10 }}>
            {PLAN_OPTIONS.map((p) => {
              const selected = planKey === p.key;
              const isRec = p.recommendedFor.includes(venueType) && (venueType === "gaa_club" ? p.key === "gaa_club" : p.key === "growth");
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => selectPlan(p.key)}
                  style={{
                    textAlign: "left",
                    padding: "12px 13px",
                    borderRadius: "var(--radius)",
                    border: selected ? "1.5px solid var(--accent)" : "1px solid var(--hairline)",
                    background: selected ? "color-mix(in srgb, var(--accent) 12%, var(--surface-2))" : "var(--surface-2)",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</span>
                    {isRec && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: "1px 6px",
                          borderRadius: 999,
                          background: "color-mix(in srgb, var(--accent) 22%, transparent)",
                          color: "var(--accent)",
                        }}
                      >
                        Recommended
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                    €{p.monthlyEur}/mo <span style={{ fontWeight: 400, fontSize: 11.5, color: "var(--text-tertiary)" }}>ex-VAT</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--green)", fontWeight: 500 }}>
                    €{p.aiCreditsEur}/mo AI credits included
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.35, marginTop: 2 }}>
                    {p.tagline}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginTop: 4 }}>
            <label style={label}>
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
            </label>
            <label style={label}>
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

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              name="billingExempt"
              checked={billingExempt}
              onChange={(e) => setBillingExempt(e.target.checked)}
            />
            Billing exempt (free pilot — skips payment screen on first login)
          </label>
        </fieldset>

        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          <legend style={{ ...labelText, padding: 0, marginBottom: 4 }}>Admins</legend>
          {admins.map((row, i) => (
            <div key={row.key} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                className="input"
                type="email"
                name="adminEmail"
                required={i === 0}
                placeholder={i === 0 ? "Owner email" : "Admin email"}
                value={row.email}
                onChange={(e) => updateAdmin(row.key, "email", e.target.value)}
                style={{ flex: "1 1 auto" }}
              />
              <input
                className="input"
                name="adminName"
                placeholder="Name (optional)"
                value={row.name}
                onChange={(e) => updateAdmin(row.key, "name", e.target.value)}
                style={{ flex: "1 1 auto" }}
              />
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => removeAdminRow(row.key)}
                disabled={admins.length === 1}
                aria-label="Remove admin"
              >
                ✕
              </button>
            </div>
          ))}
          <div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={addAdminRow}>
              + Add another admin
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)" }}>
            The first admin is the owner. An email that already has an AdonisAgent login is just added to this
            business — no new password.
          </p>
        </fieldset>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
          <input type="checkbox" name="addMe" checked={addMe} onChange={(e) => setAddMe(e.target.checked)} />
          Also add me (this platform admin) as an admin
        </label>

        {state.error && (
          <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
            {state.error}
          </p>
        )}

        <div>
          <SubmitButton />
        </div>
      </form>
    </div>
  );
}

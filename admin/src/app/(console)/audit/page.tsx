import Link from "next/link";
import { Suspense } from "react";

import { AuditTable } from "@/components/AuditTable";
import { SaveViewButton } from "@/components/SaveViewButton";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { api, soft } from "@/lib/api";
import { dublinDayStartMs } from "@/lib/format";
import type { AuditEntry, AuditResponse, FleetResponse, StaffResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const PAGE = 100;

type Params = {
  tenantId?: string;
  action?: string;
  actorEmail?: string;
  ok?: string;
  from?: string;
  to?: string;
  q?: string;
  offset?: string;
  id?: string;
  actorUserId?: string;
};

/**
 * Every action taken from this console, newest first, across all businesses.
 * Filters are query parameters so "everything done to this business last
 * week" is a link. `?id=` opens one entry expanded.
 */
export default async function AuditPage(props: { searchParams: Promise<Params> }) {
  const sp = await props.searchParams;
  const qs = new URLSearchParams({ limit: String(PAGE) });
  for (const k of ["tenantId", "action", "actorEmail", "actorUserId", "ok", "q", "offset"] as const) {
    if (sp[k]) qs.set(k, sp[k]!);
  }
  const fromMs = sp.from ? dublinDayStartMs(sp.from) : NaN;
  if (Number.isFinite(fromMs)) qs.set("from", String(fromMs));
  const toStart = sp.to ? dublinDayStartMs(sp.to) : NaN;
  // Next Dublin midnight, found from noon the next day so DST changes cannot skip it.
  if (Number.isFinite(toStart)) {
    qs.set("to", String(dublinDayStartMs(new Date(toStart + 36 * 3600000).toISOString().slice(0, 10)) - 1));
  }

  const [{ entries, total, actions }, fleet, staff] = await Promise.all([
    api<AuditResponse>(`/audit?${qs.toString()}`),
    soft<FleetResponse>(
      api<FleetResponse>("/fleet", { revalidate: 30, tags: ["fleet"] }),
      { tenants: [], killSwitches: [] },
      "audit fleet filter",
    ),
    soft<StaffResponse>(
      api<StaffResponse>("/staff", { revalidate: 30, tags: ["fleet"] }),
      { staff: [], you: { userId: 0, role: "manager", notify: { instant: false, digest: false } } },
      "audit staff filter",
    ),
  ]);

  const openId = sp.id && Number(sp.id) > 0 ? Number(sp.id) : null;
  let linked: AuditEntry | null = null;
  let linkedMissing = false;
  if (openId && !entries.some((e) => e.id === openId)) {
    const one = await soft<AuditResponse>(
      api<AuditResponse>(`/audit?id=${openId}&limit=1`),
      { entries: [], total: 0, actions: [] },
      "linked audit entry",
    );
    linked = one.entries[0] ?? null;
    linkedMissing = !linked;
  }

  const offset = Math.max(0, Number(sp.offset) || 0);
  const filtered = Boolean(
    sp.tenantId || sp.action || sp.actorEmail || sp.ok || sp.from || sp.to || sp.q || sp.actorUserId,
  );
  const baseEntries = Object.entries(sp).filter(([k, v]) => v && k !== "id" && k !== "offset") as [string, string][];

  const olderQs = new URLSearchParams(baseEntries);
  olderQs.set("offset", String(offset + PAGE));

  const newerQs = new URLSearchParams(baseEntries);
  const prevOffset = Math.max(0, offset - PAGE);
  if (prevOffset > 0) newerQs.set("offset", String(prevOffset));

  const hasNewer = offset > 0;
  const hasOlder = offset + entries.length < total;
  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = offset + entries.length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Audit log"
        sub={`${total.toLocaleString("en-IE")} ${total === 1 ? "action" : "actions"}${filtered ? " matching filters" : ""}. Every console action is recorded, including refused attempts.`}
      />

      <form method="GET" className="toolbar">
        <input
          className="input toolbar-search"
          type="search"
          name="q"
          placeholder="Search reason, detail, error…"
          defaultValue={sp.q ?? ""}
        />
        <select className="input" name="tenantId" defaultValue={sp.tenantId ?? ""} aria-label="Business">
          <option value="">Any business</option>
          {fleet.tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select className="input" name="actorEmail" defaultValue={sp.actorEmail ?? ""} aria-label="Actor">
          <option value="">Anyone</option>
          {staff.staff.map((s) => (
            <option key={s.userId} value={s.email}>
              {s.name ?? s.email}
            </option>
          ))}
        </select>
        <select className="input" name="action" defaultValue={sp.action ?? ""} aria-label="Action">
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select className="input" name="ok" defaultValue={sp.ok ?? ""} aria-label="Outcome">
          <option value="">Any outcome</option>
          <option value="1">Done</option>
          <option value="0">Refused</option>
        </select>
        <input className="input" type="date" name="from" defaultValue={sp.from ?? ""} aria-label="From date" />
        <input className="input" type="date" name="to" defaultValue={sp.to ?? ""} aria-label="To date" />
        {sp.actorUserId && <input type="hidden" name="actorUserId" value={sp.actorUserId} />}
        <button className="btn btn--secondary btn--md" type="submit">
          Filter
        </button>
        {filtered && (
          <Link href="/audit" className="btn btn--ghost btn--md">
            Clear
          </Link>
        )}
        <Suspense fallback={null}>
          <SaveViewButton />
        </Suspense>
      </form>

      {openId && (
        <Card style={{ padding: "20px 26px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
            <h2 className="card-title" style={{ margin: 0, fontSize: 15 }}>Linked entry #{openId}</h2>
            <Link href={baseEntries.length ? `/audit?${new URLSearchParams(baseEntries).toString()}` : "/audit"} className="btn btn--ghost btn--sm">
              Dismiss
            </Link>
          </div>
          {linked ? (
            <Suspense fallback={null}>
              <AuditTable key={`linked-${openId}`} entries={[linked]} openId={openId} />
            </Suspense>
          ) : linkedMissing ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
              That audit entry does not exist.
            </p>
          ) : (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
              Shown expanded in the list below.
            </p>
          )}
        </Card>
      )}

      <Card style={{ padding: "20px 26px 18px" }}>
        {entries.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            {filtered ? "No audit entries match those filters." : "No console actions have been recorded yet."}
          </p>
        ) : (
          <div className="tbl-scroll">
            <Suspense fallback={null}>
              <AuditTable key={openId ?? `page-${offset}`} entries={entries} openId={openId} />
            </Suspense>
          </div>
        )}

        {(hasNewer || hasOlder || entries.length > 0) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              marginTop: 16,
              paddingTop: 14,
              borderTop: "1px solid var(--grid)",
            }}
          >
            <span style={{ fontSize: 12.5, color: "var(--text-tertiary)", fontVariantNumeric: "tabular-nums" }}>
              Showing {rangeStart.toLocaleString("en-IE")}–{rangeEnd.toLocaleString("en-IE")} of{" "}
              {total.toLocaleString("en-IE")}
            </span>
            {(hasNewer || hasOlder) && (
              <div style={{ display: "flex", gap: 8 }}>
                {hasNewer ? (
                  <Link
                    href={newerQs.toString() ? `/audit?${newerQs.toString()}` : "/audit"}
                    className="btn btn--secondary btn--sm"
                  >
                    Newer
                  </Link>
                ) : null}
                {hasOlder ? (
                  <Link href={`/audit?${olderQs.toString()}`} className="btn btn--secondary btn--sm">
                    Older
                  </Link>
                ) : null}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { LeadWithSla } from "@/lib/leads";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { StageChip } from "@/components/pipeline/StageChip";
import type { StageRecord } from "@/lib/pipeline/roles";
import { useVocab } from "@/components/providers/VocabProvider";
import { formatDate, initialsOf } from "@/lib/utils";
import { LeadScoreBadge } from "./LeadScoreBadge";

const LIST_PAGE_SIZE = 60;

type Filter = number | "all";

interface Props {
  leads: LeadWithSla[];
  stages: StageRecord[];
}

export function LeadList({ leads, stages }: Props) {
  const vocab = useVocab();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(LIST_PAGE_SIZE);

  useEffect(() => {
    setLimit(LIST_PAGE_SIZE);
  }, [filter, q, leads]);

  // Stage counts computed client-side from the full leads array.
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: leads.length };
    for (const l of leads) {
      if (l.stageId == null) continue;
      c[l.stageId] = (c[l.stageId] ?? 0) + 1;
    }
    return c;
  }, [leads]);

  // Only show stage tabs that have leads (keeps the bar tidy), plus "All".
  const tabs: { value: Filter; label: string }[] = useMemo(
    () => [
      { value: "all" as Filter, label: "All" },
      ...stages.filter((s) => (counts[s.id] ?? 0) > 0).map((s) => ({
        value: s.id as Filter,
        label: s.name,
      })),
    ],
    [counts, stages],
  );

  const visible = useMemo(() => {
    let list =
      filter === "all" ? leads : leads.filter((l) => l.stageId === filter);
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter((l) =>
        [
          l.firstName,
          l.lastName,
          l.email,
          l.phone,
          l.therapyInterest,
          l.campaign,
          l.notes,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(needle),
      );
    }
    return list;
  }, [leads, filter, q]);

  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 20,
          flexWrap: "wrap",
        }}
      >
        <div style={{ position: "relative", flex: 1, maxWidth: 420 }}>
          <Search
            size={15}
            style={{
              position: "absolute",
              left: 14,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-tertiary)",
              pointerEvents: "none",
            }}
          />
          <Input
            placeholder={`Search by name, email, ${vocab.service.toLowerCase()}, campaign…`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ paddingLeft: 38, borderRadius: "var(--radius)" }}
          />
        </div>
        <div
          style={{
            marginLeft: "auto",
            color: "var(--text-tertiary)",
            fontSize: 14,
          }}
        >
          {visible.length} of {leads.length}
        </div>
      </div>

      <div
        role="tablist"
        style={{
          display: "inline-flex",
          background: "var(--surface-1)",
          border: "1px solid var(--hairline)",
          borderRadius: "var(--radius)",
          padding: 3,
          gap: 2,
          marginBottom: 24,
          flexWrap: "wrap",
        }}
      >
        {tabs.map((t) => {
          const active = filter === t.value;
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setFilter(t.value)}
              style={{
                padding: "6px 14px",
                borderRadius: "var(--radius)",
                fontSize: 14,
                fontWeight: 500,
                color: active ? "var(--text-primary)" : "var(--text-secondary)",
                background: active ? "var(--bg)" : "transparent",
                boxShadow: active ? "0 1px 3px -1px rgba(0,0,0,0.1)" : "none",
                cursor: "pointer",
                border: "none",
                fontFamily: "inherit",
                transition: "all 0.15s var(--ease)",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              {t.label}
              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>
                {counts[t.value] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <div
          style={{
            padding: "48px 24px",
            background: "var(--surface-1)",
            border: "1px dashed var(--hairline)",
            borderRadius: "var(--radius)",
            color: "var(--text-tertiary)",
            fontSize: 15,
            textAlign: "center",
          }}
        >
          {q ? `No leads match "${q}".` : "No leads in this view."}
        </div>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
              gap: 16,
            }}
          >
            {visible.slice(0, limit).map((l) => {
              const name =
                [l.firstName, l.lastName].filter(Boolean).join(" ") || "Anonymous";
              const initials =
                initialsOf(l.firstName ?? "?", l.lastName ?? "") || "??";
              return (
                <Link key={l.id} href={`/leads/${l.id}`}>
                  <Card interactive>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      marginBottom: 12,
                    }}
                  >
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: "50%",
                        background: "var(--surface-2)",
                        border: "1px solid var(--hairline)",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 14,
                        fontWeight: 500,
                      }}
                    >
                      {initials}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          color: "var(--text-primary)",
                          fontWeight: 500,
                          fontSize: 15,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {name}
                      </div>
                      <div
                        style={{
                          color: "var(--text-tertiary)",
                          fontSize: 13,
                          marginTop: 2,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {l.email ?? l.phone ?? "—"}
                      </div>
                    </div>
                    <LeadScoreBadge score={l.leadScore} next={l.leadNextStep} />
                    <StageChip stage={l.stage} />
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: 6,
                      flexWrap: "wrap",
                      marginBottom: 8,
                    }}
                  >
                    {l.therapyInterest && <Badge>{l.therapyInterest}</Badge>}
                    {l.campaign && <Badge>{l.campaign}</Badge>}
                    <Badge tone="neutral">{l.source}</Badge>
                  </div>
                  {l.notes && (
                    <div
                      style={{
                        color: "var(--text-secondary)",
                        fontSize: 14,
                        marginTop: 8,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {l.notes}
                    </div>
                  )}
                  <div
                    style={{
                      color: "var(--text-tertiary)",
                      fontSize: 12,
                      marginTop: 12,
                      paddingTop: 12,
                      borderTop: "1px solid var(--hairline)",
                    }}
                  >
                    {formatDate(l.createdAt)}
                  </div>
                </Card>
              </Link>
              );
            })}
          </div>
          {visible.length > limit && (
            <div style={{ display: "flex", justifyContent: "center", marginTop: 20 }}>
              <button
                type="button"
                className="btn btn--outline btn--sm"
                onClick={() => setLimit((n) => n + LIST_PAGE_SIZE)}
              >
                Show {Math.min(LIST_PAGE_SIZE, visible.length - limit)} more ({(visible.length - limit).toLocaleString()} left)
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

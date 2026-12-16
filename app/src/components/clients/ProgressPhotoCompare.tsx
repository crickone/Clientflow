"use client";

import { useMemo, useState } from "react";
import { Columns2 } from "lucide-react";
import { Card } from "@/components/ui/Card";

export interface CheckinPhotoEntry {
  checkinId: number;
  dateLabel: string;
  formTitle: string;
  photos: Array<{
    name: string;
    label: string;
    url: string;
  }>;
}

/**
 * Side-by-side progress photo comparison for coaches on `/clients/[id]`.
 * Defaults to comparing the client's earliest check-in with photos against
 * their most recent one, with dropdowns to compare any two dates.
 */
export function ProgressPhotoCompare({ entries }: { entries: CheckinPhotoEntry[] }) {
  // Entries arrive newest-first from listCheckins(). Default Left = earliest, Right = latest.
  const [leftIdx, setLeftIdx] = useState(() => Math.max(0, entries.length - 1));
  const [rightIdx, setRightIdx] = useState(0);

  const left = entries[leftIdx] ?? entries[entries.length - 1];
  const right = entries[rightIdx] ?? entries[0];

  const maxSlots = useMemo(
    () => Math.max(left?.photos.length ?? 0, right?.photos.length ?? 0),
    [left, right],
  );

  if (entries.length < 2 || !left || !right) return null;

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Columns2 size={16} style={{ color: "var(--text-secondary)" }} aria-hidden />
          <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>
            Compare progress photos
          </span>
        </div>
        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
          {entries.length} check-ins with photos
        </span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>Before</span>
          <select
            aria-label="Before check-in date"
            value={leftIdx}
            onChange={(e) => setLeftIdx(Number(e.target.value))}
            style={selectStyle}
          >
            {entries.map((entry, idx) => (
              <option key={entry.checkinId} value={idx}>
                {entry.dateLabel} ({entry.photos.length} {entry.photos.length === 1 ? "photo" : "photos"})
              </option>
            ))}
          </select>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>After</span>
          <select
            aria-label="After check-in date"
            value={rightIdx}
            onChange={(e) => setRightIdx(Number(e.target.value))}
            style={selectStyle}
          >
            {entries.map((entry, idx) => (
              <option key={entry.checkinId} value={idx}>
                {entry.dateLabel} ({entry.photos.length} {entry.photos.length === 1 ? "photo" : "photos"})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {Array.from({ length: maxSlots }).map((_, slotIdx) => {
          const lp = left.photos[slotIdx];
          const rp = right.photos[slotIdx];
          return (
            <div key={slotIdx} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <PhotoSlot photo={lp} dateLabel={left.dateLabel} />
              <PhotoSlot photo={rp} dateLabel={right.dateLabel} />
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function PhotoSlot({
  photo,
  dateLabel,
}: {
  photo: { name: string; label: string; url: string } | undefined;
  dateLabel: string;
}) {
  if (!photo) {
    return (
      <div
        style={{
          minHeight: 180,
          borderRadius: "var(--radius)",
          border: "1px dashed var(--hairline)",
          background: "var(--surface-2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 12.5,
          color: "var(--text-tertiary)",
          padding: 12,
          textAlign: "center",
        }}
      >
        No matching photo on {dateLabel}
      </div>
    );
  }

  return (
    <a
      href={photo.url}
      target="_blank"
      rel="noreferrer"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        textDecoration: "none",
        color: "inherit",
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "3 / 4",
          maxHeight: 380,
          borderRadius: "var(--radius)",
          overflow: "hidden",
          background: "var(--surface-2)",
          border: "1px solid var(--hairline)",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.url}
          alt={`${photo.label} — ${dateLabel}`}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, color: "var(--text-secondary)" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{photo.label}</span>
        <span style={{ color: "var(--text-tertiary)", flexShrink: 0 }}>{dateLabel}</span>
      </div>
    </a>
  );
}

const selectStyle: React.CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-2)",
  color: "var(--text-primary)",
  fontSize: 13,
};

/**
 * One bar per week, oldest on the left, this week highlighted with a Cobalt
 * gradient pill. Server-safe plain SVG (no hooks) for member app & staff profile.
 */
export function WeekBars({
  weeks,
  height = 118,
  label,
}: {
  weeks: { weekStart: string; value: number }[];
  height?: number;
  /** Read out for screen readers, e.g. "Workouts each week". */
  label: string;
}) {
  if (weeks.length === 0) return null;
  const W = 340;
  const H = height;
  const pad = { t: 18, b: 22 };
  const max = Math.max(1, ...weeks.map((w) => w.value));
  const slot = W / weeks.length;
  const bw = Math.min(20, slot * 0.62);
  const fmt = (k: string) =>
    new Date(`${k}T12:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "UTC" });
  const last = weeks.length - 1;
  const midY = pad.t + (H - pad.t - pad.b) / 2;
  const gradId = `wb-${weeks.length}-${max}`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      role="img"
      aria-label={`${label}: ${weeks.map((w) => w.value).join(", ")}`}
      style={{ display: "block", overflow: "visible" }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity={1} />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.6} />
        </linearGradient>
      </defs>
      <line x1={0} x2={W} y1={midY} y2={midY} stroke="var(--hairline)" strokeDasharray="2 3" />
      <line x1={0} x2={W} y1={H - pad.b} y2={H - pad.b} stroke="var(--hairline)" />
      {weeks.map((w, i) => {
        const h = w.value > 0 ? Math.max(4, ((H - pad.t - pad.b) * w.value) / max) : 0;
        const x = i * slot + (slot - bw) / 2;
        const isCurrent = i === last;
        return (
          <g key={w.weekStart}>
            {h > 0 ? (
              <rect
                x={x}
                y={H - pad.b - h}
                width={bw}
                height={h}
                rx={5}
                fill={isCurrent ? `url(#${gradId})` : "var(--accent-soft)"}
                stroke={isCurrent ? "none" : "var(--accent)"}
                strokeOpacity={0.42}
              />
            ) : (
              <rect x={x} y={H - pad.b - 2} width={bw} height={2} rx={1} fill="var(--hairline)" />
            )}
            {w.value > 0 && (isCurrent || w.value === max) && (
              <text
                x={x + bw / 2}
                y={H - pad.b - h - 5}
                fontSize="10"
                fontWeight={isCurrent ? 600 : 500}
                textAnchor="middle"
                fill={isCurrent ? "var(--text-primary)" : "var(--text-secondary)"}
              >
                {w.value}
              </text>
            )}
          </g>
        );
      })}
      <text x={0} y={H - 5} fontSize="10" fill="var(--text-tertiary)">
        {fmt(weeks[0]!.weekStart)}
      </text>
      <text x={W} y={H - 5} fontSize="10" fill="var(--text-tertiary)" textAnchor="end">
        This week
      </text>
    </svg>
  );
}

// Pure date rules for memberships and packages (no db, safe in tests and on the client).

export type Interval = "week" | "month" | "year";

const pad = (n: number) => String(n).padStart(2, "0");
function toIso(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addInterval(iso: string, interval: Interval, count: number) {
  const d = new Date(`${iso}T00:00:00`);
  if (interval === "week") d.setDate(d.getDate() + 7 * count);
  else if (interval === "month") d.setMonth(d.getMonth() + count);
  else d.setFullYear(d.getFullYear() + count);
  return toIso(d);
}

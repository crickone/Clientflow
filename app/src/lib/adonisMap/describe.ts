import { TYPE_DEFS } from "./schema";
import type { TypeName } from "./types";

export const STAGE_RULE =
  "Stage rule: lead = only lead records on the leads board. contact = only Inbox-only records (messaged, kept off the board); never count them as leads. member = active in the last 90 days: a booking (not cancelled or missed), a payment or an attended class in that time, a class booked ahead, or an active membership. lapsed = a past visit and not active in the last 90 days. client = any other client. A visit is an attended class or a completed appointment.";

export const MAP_ROUTING =
  "For questions about people, bookings, classes, memberships, packages, online orders or messages, use the map tools (map_find, map_get, map_follow, map_count). For ads, posts, the website, campaigns and anything that changes something, use your other tools.";

/** The compact map summary for Adonis's prompt. Only the types (and links between them) this business has. */
export function describeMap(types: TypeName[]): string {
  const have = new Set(types);
  const lines: string[] = [
    "You can read this business as one connected map. Each type lists its fields (name:type, * = worked out) and its links.",
  ];
  for (const t of types) {
    const d = TYPE_DEFS[t];
    lines.push("", `${d.name}: ${d.about} Ids: ${d.idHint}.`);
    lines.push(
      "  fields: " +
        d.fields
          .map((f) => `${f.name}:${f.type === "enum" ? `enum(${(f.values ?? []).join("|")})` : f.type}${f.computed ? "*" : ""}`)
          .join(", "),
    );
    const links = d.links.filter((l) => have.has(l.target));
    if (links.length) lines.push("  links: " + links.map((l) => `${l.name} -> ${l.target}`).join(", "));
  }
  lines.push(
    "",
    STAGE_RULE,
    "Dates are Irish dates, YYYY-MM-DD. Datetimes are 'YYYY-MM-DD HH:mm', Irish time; a date value filters a datetime by its day.",
    "Conditions: { field, op, value } with op eq, ne, gt, gte, lt, lte, in, contains, between, isNull; or { link, exists, where } for has / has no linked records.",
    "Results are capped (50 rows, 100 groups). Use map_count for totals instead of counting rows yourself.",
    "Weeks run Monday to Sunday. This week is the one that contains today; last week is the Monday-to-Sunday week before it.",
    "A booking counts whether it was booked, attended or a no-show. Leave out cancelled ones unless asked.",
    "An empty datetime means it never happened: lastContactedAt null = we have never messaged them. For 'not contacted in N days', include them.",
    "List only the records that answer the question. Don't name people who don't match, such as a 'left out' or 'not on the list' section, unless asked.",
    MAP_ROUTING,
  );
  return lines.join("\n");
}

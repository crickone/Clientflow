import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { DailyBrief } from "@/components/dashboard/DailyBrief";

/**
 * Needs attention on the gym and clinic Dashboard: leads waiting for a reply and unread
 * messages first, as counts, then the daily brief's items (up to three).
 * The brief's own leads and messages items are left out, since the counts
 * above already say it. Rows with a small dot, no boxes.
 */
export function NeedsAttentionView({ leadsWaiting, unread, tenantId }: { leadsWaiting: number; unread: number; tenantId: number }) {
  const counts = [
    {
      key: "leads",
      n: leadsWaiting,
      text: leadsWaiting === 1 ? "lead waiting for a reply" : "leads waiting for a reply",
      none: "No leads waiting for a reply",
      href: "/leads",
    },
    {
      key: "messages",
      n: unread,
      text: unread === 1 ? "unread message" : "unread messages",
      none: "No unread messages",
      href: "/communication",
    },
  ];
  return (
    <section className="attn" aria-label="Needs attention">
      <div className="block-head">
        <h2 className="block-title">Needs attention</h2>
      </div>
      <div className="attn-list">
        {counts.map((c) => (
          <Link key={c.key} href={c.href} className="needs-row">
            <span className={`needs-dot${c.n > 0 ? "" : " needs-dot--ghost"}`} />
            <span className="needs-text">
              {c.n > 0 ? (
                <span className="attn-line">
                  <strong className="attn-count">{c.n}</strong> {c.text}
                </span>
              ) : (
                <span className="attn-line attn-line--none">{c.none}</span>
              )}
            </span>
            <ArrowRight size={14} className="attn-go" aria-hidden />
          </Link>
        ))}
        <DailyBrief tenantId={tenantId} bare exclude={["leads", "messages"]} quiet={null} />
      </div>
    </section>
  );
}

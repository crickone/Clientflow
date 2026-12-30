"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Sparkles,
} from "lucide-react";

interface GuideSectionMeta {
  id: string;
  label: string;
}

const SECTIONS: GuideSectionMeta[] = [
  { id: "welcome", label: "Welcome" },
  { id: "shortcuts", label: "Keyboard shortcuts" },
  { id: "ai", label: "Put Adonis AI to work" },
  { id: "inbox", label: "One unified Inbox" },
  { id: "billing", label: "Memberships & Direct Debit" },
  { id: "schedule", label: "Bookings & Member App" },
  { id: "growth", label: "Content Studio & Voice AI" },
  { id: "exports", label: "Migration & Accounting" },
];

export interface HowToGuideProps {
  businessName: string;
  venueLabel: string;
  schedulingMode: "appointments" | "timetable" | "hybrid";
  currency: string;
  connectedCount: number;
  totalConnections: number;
  clientCount: number;
}

export function HowToGuide({
  businessName,
  venueLabel,
  schedulingMode,
  currency,
  connectedCount,
  totalConnections,
  clientCount,
}: HowToGuideProps) {
  const [activeId, setActiveId] = useState<string>("welcome");

  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => Boolean(el),
    );
    if (els.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0.05 },
    );

    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, []);

  const ddScheme = currency === "GBP" ? "Bacs (GBP)" : "SEPA Core (EUR)";

  return (
    <div className="gd-wrap">
      <header className="gd-bar">
        <div className="gd-crumbs">
          <Link href="/dashboard">Home</Link>
          <span aria-hidden>/</span>
          <span className="gd-crumb-cur">
            <BookOpen size={13} /> Adonis how to guide
          </span>
        </div>
        <div className="gd-bar-actions">
          <Link href="/adonis" className="gd-bar-btn">
            <Sparkles size={13} /> Ask Adonis
          </Link>
          <Link href="/onboarding" className="gd-bar-btn gd-bar-btn--ghost">
            Guided setup
          </Link>
        </div>
      </header>

      <div className="gd-body">
        <nav className="gd-rail" aria-label="Guide sections">
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className={`gd-rail-tick${activeId === s.id ? " is-active" : ""}`}
              title={s.label}
              aria-label={s.label}
            />
          ))}
        </nav>

        <article className="gd-doc">
          <section id="welcome" className="gd-sec">
            <h1 className="gd-h1">Adonis how to guide</h1>
            <div className="gd-tags">
              <span className="gd-tag gd-tag--blue">guide</span>
              <span className="gd-tag">{venueLabel}</span>
              <span className="gd-tag">{currency}</span>
            </div>

            <h2 className="gd-h2">Welcome to Adonis!</h2>
            <p className="gd-p">
              Adonis is one unified operating system for <strong>{businessName}</strong>. Bookings,
              memberships, Direct Debit, client messaging, branded mobile app, AI Content Studio,
              and accounting exports all share the same live database.
            </p>
            <p className="gd-p">
              Press <kbd className="gd-kbd">⌘</kbd> <kbd className="gd-kbd">K</kbd> anywhere in
              Adonis to jump straight to any member, class, or setting, or press{" "}
              <kbd className="gd-kbd">⌘</kbd> <kbd className="gd-kbd">J</kbd> to open your AI
              copilot right beside what you are working on.
            </p>

            <blockquote className="gd-tip">
              Tip: This guide stays pinned inside Settings and your sidebar quick-setup card so you
              or any new staff member can open it anytime.
            </blockquote>

            <div className="gd-live-cards">
              <Link href="/settings/connections" className="gd-card">
                <div className="gd-card-left">
                  {connectedCount > 0 ? (
                    <CheckCircle2 size={16} className="gd-ok" />
                  ) : (
                    <Circle size={16} className="gd-muted" />
                  )}
                  <div>
                    <div className="gd-card-title">Connect your tools</div>
                    <div className="gd-card-meta">
                      {connectedCount} of {totalConnections} integrations active (Gmail, Google,
                      Meta, Stripe, GoCardless, WhatsApp)
                    </div>
                  </div>
                </div>
                <ArrowRight size={15} className="gd-card-arr" />
              </Link>

              <Link href="/clients/import" className="gd-card">
                <div className="gd-card-left">
                  {clientCount > 0 ? (
                    <CheckCircle2 size={16} className="gd-ok" />
                  ) : (
                    <Circle size={16} className="gd-muted" />
                  )}
                  <div>
                    <div className="gd-card-title">Your member directory</div>
                    <div className="gd-card-meta">
                      {clientCount > 0
                        ? `${clientCount} ${clientCount === 1 ? "client" : "clients"} in workspace · Import more via CSV anytime`
                        : "Import your list from LegitFit, TeamUp, Glofox, or Mindbody CSV"}
                    </div>
                  </div>
                </div>
                <ArrowRight size={15} className="gd-card-arr" />
              </Link>

              <Link href="/my-app" className="gd-card">
                <div className="gd-card-left">
                  <CheckCircle2 size={16} className="gd-ok" />
                  <div>
                    <div className="gd-card-title">Preview your branded member app</div>
                    <div className="gd-card-meta">
                      Customise your brand accent, display fonts, and test the mobile experience
                    </div>
                  </div>
                </div>
                <ArrowRight size={15} className="gd-card-arr" />
              </Link>
            </div>
          </section>

          <hr className="gd-hr" />

          <section id="shortcuts" className="gd-sec">
            <h2 className="gd-h2">Learn the six most important shortcuts</h2>
            <p className="gd-p">
              Adonis is built to stay fast from the keyboard so front-desk and admin tasks take
              seconds instead of six clicks.
            </p>
            <ul className="gd-list">
              <li>
                <kbd className="gd-kbd">⌘ + K</kbd> jump to any page, member, or setting by name
              </li>
              <li>
                <kbd className="gd-kbd">⌘ + J</kbd> toggle the Adonis AI copilot drawer from any
                screen
              </li>
              <li>
                <kbd className="gd-kbd">/</kbd> focus the search bar on the current page
              </li>
              <li>
                <kbd className="gd-kbd">⌘ + ↵</kbd> submit the form you are currently editing
              </li>
              <li>
                <kbd className="gd-kbd">Esc</kbd> close any open dialog, drawer, or command menu
              </li>
              <li>
                <kbd className="gd-kbd">?</kbd> view the full keyboard shortcut reference
              </li>
            </ul>
            <blockquote className="gd-tip">
              Note: Single-key shortcuts like <kbd className="gd-kbd">/</kbd> and{" "}
              <kbd className="gd-kbd">?</kbd> pause while you are typing inside a text field. Press{" "}
              <kbd className="gd-kbd">Esc</kbd> first to step out of the input.
            </blockquote>
          </section>

          <hr className="gd-hr" />

          <section id="ai" className="gd-sec">
            <h2 className="gd-h2">Put Adonis AI to work</h2>
            <p className="gd-p">
              Open <Link href="/adonis">Adonis</Link> or press <kbd className="gd-kbd">⌘ + J</kbd>{" "}
              anywhere. Adonis sees your live schedule, member attendance, leads, revenue, and
              inbox, so it can draft replies, build social campaigns, flag at-risk members, and run
              scheduled daily briefs.
            </p>
            <p className="gd-p">
              <strong>Zero surprises:</strong> Adonis drafts messages, posts, and campaigns for your
              review first and never messages a client externally without your go-ahead (unless you
              explicitly switch an automation on).
            </p>
          </section>

          <hr className="gd-hr" />

          <section id="inbox" className="gd-sec">
            <h2 className="gd-h2">Triage everything from one Inbox</h2>
            <p className="gd-p">
              Open <Link href="/communication">Inbox</Link> to see every client email, WhatsApp
              chat, and Facebook/Instagram DM in one clean feed. Connect your accounts once in{" "}
              <Link href="/settings/connections">Connections</Link> with zero migration needed:
            </p>
            <ul className="gd-list">
              <li>
                <strong>Gmail or custom domain:</strong> send and receive straight from your own
                business address.
              </li>
              <li>
                <strong>WhatsApp &amp; Meta DMs:</strong> reply to enquiries from one thread while
                leads automatically track through your <Link href="/leads">Leads board</Link>.
              </li>
              <li>
                <strong>Google Business Profile:</strong> monitor and reply to Google reviews from
                inside Adonis.
              </li>
            </ul>
          </section>

          <hr className="gd-hr" />

          <section id="billing" className="gd-sec">
            <h2 className="gd-h2">Memberships, Stripe &amp; GoCardless Direct Debit</h2>
            <p className="gd-p">
              Collect recurring memberships on <strong>Stripe cards</strong> or{" "}
              <strong>GoCardless {ddScheme} Direct Debit</strong> with zero card-expiry churn.
            </p>
            <ul className="gd-list">
              <li>
                Open <Link href="/memberships">Memberships &amp; plans</Link> and click any
                member&rsquo;s plan row to copy or email a secure Direct Debit or Stripe card link.
              </li>
              <li>
                <strong>Zero double-billing on migration:</strong> when a member authorises Direct
                Debit or card billing, Adonis anchors the first collection to their existing next
                billing date automatically.
              </li>
              <li>
                Every payment automatically issues a clean PDF receipt in{" "}
                <Link href="/payments">Payments &amp; receipts</Link> and inside the member app.
              </li>
            </ul>
          </section>

          <hr className="gd-hr" />

          <section id="schedule" className="gd-sec">
            <h2 className="gd-h2">Bookings, schedule &amp; your branded Member App</h2>
            <p className="gd-p">
              {schedulingMode === "hybrid"
                ? "Your workspace is running in Hybrid mode: group classes live on Timetable while 1-to-1 recovery or therapy rooms live on Appointments, both inside one unified member app."
                : schedulingMode === "timetable"
                  ? "Manage recurring classes, coach attribution, capacities, and waitlists on your Timetable, while members book and track workouts from your branded mobile app."
                  : "Manage 1-to-1 treatments, rooms, equipment capacity, and prepaid session bundles on your Calendar, with automatic 24-hour and 2-hour client reminders."}
            </p>
            <p className="gd-p">
              Configure your venue model, region, currency ({currency}), and VAT rate anytime in{" "}
              <Link href="/settings/venue">Venue settings</Link>, and tailor your member app theme
              and logo in <Link href="/my-app">Client app &amp; accent</Link>.
            </p>
          </section>

          <hr className="gd-hr" />

          <section id="growth" className="gd-sec">
            <h2 className="gd-h2">Content Studio, Ads &amp; 24/7 Voice AI</h2>
            <ul className="gd-list">
              <li>
                <strong>Content Studio:</strong> open <Link href="/content-studio">Content Studio</Link>{" "}
                to generate on-brand image carousels and short-form video reels using your own photo
                library and design direction.
              </li>
              <li>
                <strong>Voice AI phone agent:</strong> enable 24/7 inbound reception and instant
                speed-to-lead callbacks in <Link href="/settings/voice">Voice settings</Link> with
                automatic call transcripts and live booking.
              </li>
            </ul>
          </section>

          <hr className="gd-hr" />

          <section id="exports" className="gd-sec">
            <h2 className="gd-h2">Migration, accounting &amp; payroll exports</h2>
            <p className="gd-p">
              Switching from LegitFit, TeamUp, Glofox, or Mindbody? Upload your export in{" "}
              <Link href="/clients/import">Client import</Link> to match columns automatically.
            </p>
            <p className="gd-p">
              At month end, open <Link href="/reports">Reports</Link> to export{" "}
              <strong>Xero CSV</strong>, <strong>QuickBooks CSV</strong>, and{" "}
              <strong>Payroll CSV</strong> (attributed by staff member and classes taught) in{" "}
              {currency} using your configured VAT rate.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}

"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { setReceiptsAutoEmailAction } from "@/app/settings/business/actions";

/** Business profile: "Email receipts automatically", on unless switched off. */
export function ReceiptSettings({ initialOn }: { initialOn: boolean }) {
  const [on, setOn] = useState(initialOn);
  const [pending, start] = useTransition();

  function toggle(next: boolean) {
    setOn(next);
    start(async () => {
      const res = await setReceiptsAutoEmailAction(next);
      if (!res.ok) {
        setOn(!next);
        toast.error(res.error);
      } else {
        toast.success(next ? "Receipts will be emailed automatically." : "Receipts will not be emailed automatically.");
      }
    });
  }

  return (
    <section id="bp-receipts" className="bp-section">
      <div className="bp-head">
        <div>
          <h3 className="bp-title">Receipts</h3>
          <p className="bp-desc">
            Payments by card, cash or bank transfer get a numbered receipt. It shows your business name, address, phone and email from Identity above. Clients use them for health insurance claims and tax relief.
          </p>
        </div>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, color: "var(--text-primary)", cursor: pending ? "wait" : "pointer" }}>
        <input type="checkbox" checked={on} disabled={pending} onChange={(e) => toggle(e.target.checked)} />
        Email receipts automatically
      </label>
      <p className="bp-desc" style={{ marginTop: 8 }}>
        Online purchases are emailed at once; booking receipts when the appointment is completed. Other payments are emailed when they are recorded. Only clients with an email get one.
      </p>
    </section>
  );
}

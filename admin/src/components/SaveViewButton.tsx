"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bookmark, Loader2 } from "lucide-react";

import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { saveViewAction } from "@/app/(console)/views/actions";

/** Saves the current URL (filters, sort, columns) as a sidebar link. */
export function SaveViewButton() {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();

  async function onClick() {
    const r = await ask({
      title: "Save this view",
      body: "It appears under Views in the sidebar, for you only.",
      confirmLabel: "Save view",
      prompt: { label: "Name", placeholder: "Past due businesses", minLength: 2 },
    });
    if (!r.ok) return;
    const href = params.toString() ? `${pathname}?${params.toString()}` : pathname;
    start(async () => {
      const res = await saveViewAction(r.value, href);
      if (res.ok) {
        notify.ok(`Saved "${r.value}"`);
        router.refresh();
      } else {
        notify.fail(res.error);
      }
    });
  }

  return (
    <button type="button" className="btn btn--ghost btn--md" onClick={onClick} disabled={pending}>
      {pending ? <Loader2 className="spin" size={14} aria-hidden /> : <Bookmark size={14} strokeWidth={1.75} aria-hidden />}
      {pending ? "Saving…" : "Save view"}
    </button>
  );
}

"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Send, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { bulkInviteMembersAction } from "@/app/clients/appAccessActions";

/**
 * Clients-list actions: import from a CSV, and bulk-invite everyone eligible to
 * the member app. "Invite to app" targets all clients with an email and no
 * existing login (scoped to the current tenant by the server action).
 */
export function ClientsToolbar({ addLabel, isAdmin = true }: { addLabel: string; isAdmin?: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();

  const inviteAll = () =>
    start(async () => {
      const ok = await confirm({
        title: "Invite members to the app?",
        body: "Everyone with an email address and no app login yet will be emailed a link to set their password.",
        confirmLabel: "Send invites",
      });
      if (!ok) return;
      const res = await bulkInviteMembersAction(null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `${res.sent} invite${res.sent === 1 ? "" : "s"} sent` +
          (res.skipped ? ` · ${res.skipped} skipped` : ""),
      );
      router.refresh();
    });

  return (
    <div className="dash-head-actions">
      <Button variant="outline" onClick={inviteAll} loading={pending} aria-label="Invite to app" title="Invite to app">
        <Send size={15} aria-hidden /> <span className="mdir-btn-label">Invite to app</span>
      </Button>
      {isAdmin && (
        <Link href="/clients/import" aria-label="Import" title="Import">
          <Button variant="outline">
            <Upload size={15} aria-hidden /> <span className="mdir-btn-label">Import</span>
          </Button>
        </Link>
      )}
      <Link href="/clients/new">
        <Button>
          <Plus size={15} /> {addLabel}
        </Button>
      </Link>
    </div>
  );
}

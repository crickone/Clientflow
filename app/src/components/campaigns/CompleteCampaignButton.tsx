"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { completeCampaignAction } from "@/app/marketing/campaigns/actions";

/** Mark an active campaign complete early (or finish an open-ended campaign). */
export function CompleteCampaignButton({ campaignId, campaignName }: { campaignId: number; campaignName: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();

  async function run() {
    const ok = await confirm({
      title: `Mark "${campaignName}" complete?`,
      body: "This takes the campaign out of Active campaigns and closes its public landing page. All leads, sales, views, and scoreboard numbers stay intact.",
      confirmLabel: "Mark complete",
    });
    if (!ok) return;
    start(async () => {
      const r = await completeCampaignAction(campaignId);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Campaign marked complete");
      router.refresh();
    });
  }

  return (
    <Button variant="secondary" onClick={() => void run()} disabled={pending} loading={pending}>
      <CheckCircle2 size={15} />
      {pending ? "Completing…" : "Mark complete"}
    </Button>
  );
}

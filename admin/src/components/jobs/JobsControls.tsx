"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Play, RefreshCw } from "lucide-react";

import { triggerJobAction } from "@/app/(console)/jobs/actions";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";

export type TriggerableJobKey = "health_snapshot" | "lapse_sweep";

export const TRIGGERABLE_JOBS: ReadonlySet<string> = new Set<TriggerableJobKey>([
  "health_snapshot",
  "lapse_sweep",
]);

export function JobsRefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();

  function onRefresh() {
    start(() => {
      router.refresh();
      notify.ok("Jobs refreshed");
    });
  }

  return (
    <Button type="button" variant="secondary" size="sm" loading={pending} onClick={onRefresh}>
      {!pending && <RefreshCw size={13} aria-hidden />}
      Refresh
    </Button>
  );
}

export function TriggerJobButton({
  jobKey,
  label,
}: {
  jobKey: TriggerableJobKey;
  label: string;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();

  async function onClick() {
    const r = await ask({
      title: `Run ${label} now?`,
      body: "Triggers an immediate run of this background job and records the result in the audit log.",
      confirmLabel: "Run now",
    });
    if (!r.ok) return;

    start(async () => {
      const res = await triggerJobAction(jobKey);
      if (!res.ok) {
        notify.fail(res.error);
        return;
      }
      notify.ok(`${label} finished`);
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="secondary" size="sm" loading={pending} onClick={onClick}>
      {!pending && <Play size={12} aria-hidden />}
      Run now
    </Button>
  );
}

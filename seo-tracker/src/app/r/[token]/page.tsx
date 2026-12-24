import { notFound } from "next/navigation";
import { PublicReportClient } from "@/components/PublicReportClient";
import { getDb } from "@/lib/db/client";
import { getPublicReportPayload } from "@/lib/tracker/analytics";

export const dynamic = "force-dynamic";

export default async function PublicReportPage(props: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await props.params;
  const db = getDb();
  const payload = getPublicReportPayload(db, token);
  if (!payload) {
    notFound();
  }

  return <PublicReportClient report={payload} />;
}

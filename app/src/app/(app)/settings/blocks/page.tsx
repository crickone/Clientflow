import { PageHeader } from "@/components/layout/PageHeader";
import { BlockManager } from "@/components/settings/BlockEditor";
import { db } from "@/lib/db";
import { blockOuts, therapies } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function BlocksPage() {
  await requireUser();
  const items = db
    .select()
    .from(blockOuts)
    .orderBy(desc(blockOuts.createdAt))
    .all();
  const therapyList = db
    .select()
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .orderBy(therapies.id)
    .all();
  return (
    <div className="app-page" style={{ maxWidth: 880 }}>
      <PageHeader
        eyebrow="Settings"
        title="Block-out times"
        subtitle="Lunch breaks, holidays, equipment maintenance. Block the whole clinic or specific treatments and room lanes."
      />
      <BlockManager items={items} therapies={therapyList} />
    </div>
  );
}

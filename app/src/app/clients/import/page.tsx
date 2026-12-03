import { asc, eq } from "drizzle-orm";

import { requireAdminPage } from "@/lib/auth";
import { db } from "@/lib/db";
import { clients, membershipPlans } from "@/lib/db/schema";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import { isEmailConfigured } from "@/lib/email";
import { PageHeader } from "@/components/layout/PageHeader";
import { ImportWizard } from "@/components/clients/ImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportMembersPage() {
  await requireAdminPage();
  const vocab = getVocab(getVenueType());

  const planRows = db
    .select({ name: membershipPlans.name })
    .from(membershipPlans)
    .where(eq(membershipPlans.isActive, true))
    .all();
  const availablePlans = planRows.map((p) => p.name);

  // In id order, as the import loads them (lib/people clientIndex), so the
  // preview matches people the way the import will.
  const existingPeople = db
    .select({ firstName: clients.firstName, email: clients.email, phone: clients.phone })
    .from(clients)
    .orderBy(asc(clients.id))
    .all()
    .filter((c) => (c.email ?? "").trim() || (c.phone ?? "").trim());

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/clients", label: vocab.members }}
        eyebrow="Migration"
        title={`Import ${vocab.members.toLowerCase()}`}
        subtitle={`Bring your ${vocab.members.toLowerCase()} over from another system with a CSV export.`}
      />
      <ImportWizard
        availablePlans={availablePlans}
        existingPeople={existingPeople}
        emailReady={isEmailConfigured()}
        membersLabel={vocab.members.toLowerCase()}
      />
    </div>
  );
}

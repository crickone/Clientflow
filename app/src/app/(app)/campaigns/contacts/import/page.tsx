import { requireAdminPage } from "@/lib/auth";
import { db } from "@/lib/db";
import { contacts, suppressions } from "@/lib/db/schema";
import { normalizeEmail } from "@/lib/marketing/contactImport";
import { PageHeader } from "@/components/layout/PageHeader";
import { ContactImportWizard } from "@/components/campaigns/ContactImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportContactsPage() {
  await requireAdminPage();

  const existingRows = db.select({ email: contacts.email }).from(contacts).all();
  const existingEmails = [
    ...new Set(existingRows.map((e) => normalizeEmail(e.email ?? "")).filter(Boolean)),
  ];

  const suppressedRows = db.select({ email: suppressions.email }).from(suppressions).all();
  const suppressedEmails = [
    ...new Set(suppressedRows.map((e) => normalizeEmail(e.email ?? "")).filter(Boolean)),
  ];

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/campaigns/contacts", label: "Email audience" }}
        eyebrow="Broadcasts & email"
        title="Import email audience"
        subtitle="Bring your leads and customers into your mailing list from a CSV export."
      />
      <ContactImportWizard existingEmails={existingEmails} suppressedEmails={suppressedEmails} />
    </div>
  );
}

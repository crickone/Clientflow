import { PageHeader } from "@/components/layout/PageHeader";
import { CustomFieldsSettings } from "@/components/settings/CustomFieldsSettings";
import { requireAdmin } from "@/lib/auth";
import { listCustomFieldsWithCounts } from "@/lib/customFields/store";

export const dynamic = "force-dynamic";

export default async function CustomFieldsSettingsPage() {
  await requireAdmin();
  const fields = listCustomFieldsWithCounts();

  return (
    <div className="app-page" style={{ maxWidth: 880 }}>
      <PageHeader
        eyebrow="Settings"
        title="Custom fields"
        subtitle="Questions captured dynamically from Facebook Lead Ads, spreadsheet imports, or added by hand. Mark medical or private fields as Staff only to keep them hidden from Adonis AI."
      />
      <CustomFieldsSettings fields={fields} />
    </div>
  );
}

import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { RequestSiteForm } from "@/components/cms/RequestSiteForm";
import { requireUserPage } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function RequestSitePage(props: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const user = await requireUserPage();
  const sp = await props.searchParams;
  return (
    <div className="app-page">
      <PageHeader
        back={user.role === "admin" ? { href: "/cms", label: "Website" } : undefined}
        eyebrow="Website"
        title="Request a new website"
        subtitle="Tell us about the project — we'll review it and start the build."
      />
      {sp.sent === "1" && (
        <Card style={{ padding: "14px 18px", marginBottom: 18, borderColor: "var(--accent)", background: "var(--accent-soft)" }}>
          <div style={{ fontSize: 13.5, color: "var(--text-primary)", fontWeight: 500 }}>
            Request received — we&apos;ll review your brief and follow up shortly.
          </div>
        </Card>
      )}
      <RequestSiteForm />
    </div>
  );
}

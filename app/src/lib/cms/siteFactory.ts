import { cnameTarget } from "@/lib/cms/customHostnames";
import { findClientAppPreset, isHexColor } from "@/lib/theme";
import { getVerticalPack, vocabForVerticalPack, type VerticalPackId } from "@/lib/verticals/packs";

export interface SiteFactoryInput {
  businessName: string;
  verticalId: VerticalPackId;
  city: string;
  tagline?: string;
  phone?: string;
  email?: string;
  accentHex?: string;
  bookingUrl?: string;
  customDomain?: string;
  services?: Array<{ name: string; durationMinutes: number; priceDisplay?: string }>;
}

export interface SiteBlueprint {
  title: string;
  metaDescription: string;
  html: string;
  jsonLd: Record<string, unknown>;
  dnsInstructions: {
    domain: string;
    recordType: "CNAME";
    target: string;
  } | null;
}

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Zero-Touch AI Site Factory: turns a business profile + Vertical Pack into a
 * complete, responsive, JSON-LD LocalBusiness HTML landing page and Cloudflare
 * Custom Hostname DNS instructions in one deterministic step.
 */
export function generateSiteBlueprint(input: SiteFactoryInput): SiteBlueprint {
  const pack = getVerticalPack(input.verticalId);
  const vocab = vocabForVerticalPack(pack.id);
  const preset = findClientAppPreset(pack.recommendedClientPresetId)!;
  const accent = input.accentHex && isHexColor(input.accentHex) ? input.accentHex : preset.accent;
  const businessName = input.businessName.trim() || "Your Studio";
  const city = input.city.trim();
  const tagline = input.tagline?.trim() || pack.tagline;
  const bookingUrl = input.bookingUrl?.trim() || "#enquire";
  const services =
    input.services && input.services.length > 0
      ? input.services
      : pack.starterServices.map((s) => ({
          name: s.name,
          durationMinutes: s.durationMinutes,
          priceDisplay: `€${s.defaultPrice}`,
        }));

  const title = city ? `${businessName} | ${pack.name} in ${city}` : `${businessName} | ${pack.name}`;
  const metaDescription = `${businessName}${city ? ` in ${city}` : ""} — ${tagline}`.slice(0, 160);

  const cleanDomain = input.customDomain?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || "";
  const dnsInstructions = cleanDomain
    ? { domain: cleanDomain, recordType: "CNAME" as const, target: cnameTarget() }
    : null;

  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": pack.schemaOrgType,
    name: businessName,
    description: metaDescription,
    ...(city ? { address: { "@type": "PostalAddress", addressLocality: city } } : {}),
    ...(input.phone ? { telephone: input.phone.trim() } : {}),
    ...(input.email ? { email: input.email.trim() } : {}),
    ...(cleanDomain ? { url: `https://${cleanDomain}` } : {}),
  };

  const serviceCards = services
    .map(
      (s) => `
      <article class="sf-card">
        <div class="sf-card-meta">${esc(String(s.durationMinutes))} min${s.priceDisplay ? ` · ${esc(s.priceDisplay)}` : ""}</div>
        <h3>${esc(s.name)}</h3>
        <a class="sf-link" href="${esc(bookingUrl)}">${esc(vocab.bookCta)} &rarr;</a>
      </article>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(metaDescription)}">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <style>
    :root { --bg:${preset.bg}; --s1:${preset.surface1}; --ink:${preset.textPrimary}; --muted:${preset.textSecondary}; --accent:${accent}; --contrast:${preset.accentContrast}; }
    * { box-sizing:border-box; margin:0; }
    body { font-family:Inter,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--ink); line-height:1.6; }
    .sf-wrap { max-width:1120px; margin:0 auto; padding:0 24px; }
    .sf-nav { display:flex; align-items:center; justify-content:space-between; padding:22px 0; border-bottom:1px solid rgba(128,128,128,.16); }
    .sf-brand { font-weight:700; font-size:18px; letter-spacing:-.02em; }
    .sf-btn { display:inline-flex; align-items:center; gap:8px; padding:11px 20px; border-radius:10px; background:var(--accent); color:var(--contrast); font-weight:600; font-size:14px; text-decoration:none; }
    .sf-hero { padding:88px 0 64px; max-width:740px; }
    .sf-hero h1 { font-size:clamp(34px,5vw,56px); line-height:1.06; letter-spacing:-.03em; margin-bottom:18px; }
    .sf-hero p { font-size:17px; color:var(--muted); margin-bottom:28px; }
    .sf-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:16px; padding:40px 0 72px; }
    .sf-card { background:var(--s1); border:1px solid rgba(128,128,128,.18); border-radius:14px; padding:24px; display:grid; gap:10px; }
    .sf-card-meta { font-size:12px; color:var(--muted); letter-spacing:.04em; text-transform:uppercase; }
    .sf-card h3 { font-size:19px; line-height:1.25; }
    .sf-link { color:var(--accent); text-decoration:none; font-size:14px; font-weight:600; }
    .sf-foot { padding:28px 0 44px; border-top:1px solid rgba(128,128,128,.16); font-size:13px; color:var(--muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:12px; }
  </style>
</head>
<body>
  <div class="sf-wrap">
    <header class="sf-nav">
      <div class="sf-brand">${esc(businessName)}</div>
      <a class="sf-btn" href="${esc(bookingUrl)}">${esc(vocab.bookCta)}</a>
    </header>
    <main>
      <section class="sf-hero">
        <h1>${esc(businessName)}${city ? ` — ${esc(city)}` : ""}</h1>
        <p>${esc(tagline)}</p>
        <a class="sf-btn" href="${esc(bookingUrl)}">${esc(vocab.bookCta)} &rarr;</a>
      </section>
      <section aria-label="${esc(vocab.services)}">
        <div class="sf-grid">${serviceCards}</div>
      </section>
    </main>
    <footer class="sf-foot">
      <span>&copy; ${new Date().getUTCFullYear()} ${esc(businessName)}</span>
      <span>Powered by ADONIS</span>
    </footer>
  </div>
</body>
</html>`;

  return { title, metaDescription, html, jsonLd, dnsInstructions };
}

import { excerptFromMarkdown, plainTextFromMarkdown, truncateAtWordBoundary } from "./markdown";

/**
 * Structured Local SEO JSON-LD & blog SEO helpers for public client websites.
 *
 * Scoped per `siteSlug` so business-specific LocalBusiness / NAP schema is
 * emitted ONLY for sites that have verified GBP data configured here and never
 * leaks across tenants.
 */

export interface SiteLocalSchemaConfig {
  canonicalOrigin: string;
  businessId: string;
  websiteId: string;
  logoId: string;
  types: string[];
  name: string;
  telephone: string;
  email: string;
  priceRange: string;
  imagePath: string;
  logoPath: string;
  logoWidth: number;
  logoHeight: number;
  address: {
    streetAddress: string;
    addressLocality: string;
    addressRegion: string;
    postalCode: string;
    addressCountry: string;
  };
  geo: {
    latitude: number;
    longitude: number;
  };
  hasMap: string;
  areaServedCity: string;
  sameAs: string[];
  openingHoursSpecification: Array<{
    dayOfWeek: string | string[];
    opens: string;
    closes: string;
  }>;
  articleAuthor: {
    type: "Organization" | "Person";
    name: string;
    urlPath: string;
  };
}

const SITE_SCHEMA_CONFIGS: Record<string, SiteLocalSchemaConfig> = {
  inspire: {
    canonicalOrigin: "https://www.inspirehealthandfitness.ie",
    businessId: "https://www.inspirehealthandfitness.ie/#gym",
    websiteId: "https://www.inspirehealthandfitness.ie/#website",
    logoId: "https://www.inspirehealthandfitness.ie/#logo",
    types: ["ExerciseGym", "HealthClub"],
    name: "Inspire Health & Fitness",
    telephone: "+353862422388",
    email: "djinspireclonmel@gmail.com",
    priceRange: "€€",
    imagePath: "/sites/inspire/assets/gym-interior.jpg",
    logoPath: "/sites/inspire/assets/logo.png",
    logoWidth: 600,
    logoHeight: 200,
    address: {
      streetAddress: "Unit 12M, Ard Gaoithe Business Park, Cashel Road, Lawlesstown",
      addressLocality: "Clonmel",
      addressRegion: "Co. Tipperary",
      postalCode: "E91 E049",
      addressCountry: "IE",
    },
    geo: {
      latitude: 52.3749218,
      longitude: -7.7221239,
    },
    hasMap: "https://www.google.com/maps?cid=8874441663517915361",
    areaServedCity: "Clonmel",
    sameAs: [
      "https://instagram.com/inspireclonmel",
      "https://facebook.com/profile.php?id=61572668319681",
    ],
    openingHoursSpecification: [
      {
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"],
        opens: "06:00",
        closes: "11:00",
      },
      {
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"],
        opens: "16:00",
        closes: "20:00",
      },
      {
        dayOfWeek: "Friday",
        opens: "06:00",
        closes: "11:00",
      },
      {
        dayOfWeek: "Friday",
        opens: "16:00",
        closes: "19:00",
      },
      {
        dayOfWeek: "Saturday",
        opens: "08:00",
        closes: "12:00",
      },
    ],
    articleAuthor: {
      type: "Organization",
      name: "Inspire Health & Fitness Coaching Team",
      urlPath: "/about",
    },
  },
};

export function getSiteSchemaConfig(siteSlug: string): SiteLocalSchemaConfig | null {
  return SITE_SCHEMA_CONFIGS[siteSlug.trim().toLowerCase()] ?? null;
}

/** Safe JSON-LD serializer that neutralizes `<` so `</script>` can never break out. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * Global `@graph` JSON-LD rendered in the site root layout on every page of a
 * configured site (LocalBusiness/ExerciseGym/HealthClub + WebSite nodes).
 */
export function buildSiteGlobalJsonLd(siteSlug: string): Record<string, unknown> | null {
  const cfg = getSiteSchemaConfig(siteSlug);
  if (!cfg) return null;

  const origin = cfg.canonicalOrigin.replace(/\/+$/, "");
  const homeUrl = `${origin}/`;
  const imageUrl = `${origin}${cfg.imagePath}`;
  const logoUrl = `${origin}${cfg.logoPath}`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": cfg.types,
        "@id": cfg.businessId,
        name: cfg.name,
        url: homeUrl,
        telephone: cfg.telephone,
        email: cfg.email,
        priceRange: cfg.priceRange,
        image: imageUrl,
        logo: {
          "@type": "ImageObject",
          "@id": cfg.logoId,
          url: logoUrl,
          contentUrl: logoUrl,
          width: cfg.logoWidth,
          height: cfg.logoHeight,
          caption: cfg.name,
        },
        address: {
          "@type": "PostalAddress",
          streetAddress: cfg.address.streetAddress,
          addressLocality: cfg.address.addressLocality,
          addressRegion: cfg.address.addressRegion,
          postalCode: cfg.address.postalCode,
          addressCountry: cfg.address.addressCountry,
        },
        geo: {
          "@type": "GeoCoordinates",
          latitude: cfg.geo.latitude,
          longitude: cfg.geo.longitude,
        },
        hasMap: cfg.hasMap,
        areaServed: {
          "@type": "City",
          name: cfg.areaServedCity,
        },
        sameAs: cfg.sameAs,
        openingHoursSpecification: cfg.openingHoursSpecification.map((slot) => ({
          "@type": "OpeningHoursSpecification",
          dayOfWeek: slot.dayOfWeek,
          opens: slot.opens,
          closes: slot.closes,
        })),
      },
      {
        "@type": "WebSite",
        "@id": cfg.websiteId,
        url: homeUrl,
        name: cfg.name,
        publisher: {
          "@id": cfg.businessId,
        },
      },
    ],
  };
}

export interface ArticleJsonLdInput {
  siteSlug: string;
  siteName: string;
  headline: string;
  description: string;
  url: string;
  datePublished?: string;
  dateModified?: string;
  image?: string;
}

/**
 * Build Article JSON-LD for a blog post, linking `publisher` to the site's
 * global business entity `@id` + logo and adding `author` when configured.
 */
export function buildArticleJsonLd(input: ArticleJsonLdInput): Record<string, unknown> {
  const cfg = getSiteSchemaConfig(input.siteSlug);
  const base: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.headline,
    description: input.description,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": input.url,
    },
  };

  if (input.datePublished) base.datePublished = input.datePublished;
  if (input.dateModified) base.dateModified = input.dateModified;
  if (input.image) base.image = input.image;

  if (cfg) {
    const origin = cfg.canonicalOrigin.replace(/\/+$/, "");
    base.author = {
      "@type": cfg.articleAuthor.type,
      name: cfg.articleAuthor.name,
      url: `${origin}${cfg.articleAuthor.urlPath}`,
    };
    base.publisher = {
      "@id": cfg.businessId,
      "@type": "Organization",
      name: cfg.name,
      logo: {
        "@type": "ImageObject",
        url: `${origin}${cfg.logoPath}`,
        width: cfg.logoWidth,
        height: cfg.logoHeight,
      },
    };
    base.isPartOf = {
      "@id": cfg.websiteId,
    };
  } else {
    base.author = {
      "@type": "Organization",
      name: input.siteName,
    };
    base.publisher = {
      "@type": "Organization",
      name: input.siteName,
    };
  }

  return base;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Format a blog `<title>` tag without ever duplicating the brand suffix
 * (e.g. avoids `… | Inspire Health & Fitness — Inspire Health & Fitness`).
 * Matches the platform convention in `lib/cms/render.ts`.
 */
export function formatBlogMetaTitle(rawTitle: string, siteName: string): string {
  const trimmed = rawTitle.trim();
  const site = siteName.trim();
  if (!trimmed) return site;
  if (!site) return trimmed;

  // Collapse an accidental duplicate trailing `— <siteName>` if already stored.
  const dupSuffix = new RegExp(`(\\s*[|–—-]\\s*${escapeRegExp(site)})\\s*[|–—-]\\s*${escapeRegExp(site)}$`, "i");
  const normalized = trimmed.replace(dupSuffix, "$1").trim();

  const lower = normalized.toLowerCase();
  const siteLower = site.toLowerCase();
  if (normalized.includes(" | ") || lower.includes(siteLower)) {
    return normalized;
  }

  const brandLead = siteLower.split(/\s+/)[0] ?? "";
  if (brandLead.length >= 4) {
    const dashBrand = new RegExp(`[–—-]\\s*${escapeRegExp(brandLead)}\\b`, "i");
    if (dashBrand.test(normalized)) return normalized;
  }

  return `${normalized} — ${site}`;
}

function normalizeForPrefixCheck(s: string): string {
  return s
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * True when a stored excerpt/description is a raw hard-sliced prefix of the
 * article body (e.g. cut off mid-word at 180 chars without sentence punctuation).
 */
function isHardSlicedBodyPrefix(candidate: string, bodyPlain: string): boolean {
  const c = candidate.trim();
  if (!c || !bodyPlain) return false;
  const cNorm = normalizeForPrefixCheck(c);
  const bNorm = normalizeForPrefixCheck(bodyPlain);
  if (!cNorm || !bNorm.startsWith(cNorm) || bNorm.length <= cNorm.length) {
    return false;
  }
  const nextChar = bNorm[cNorm.length] ?? "";
  // Stopped literally inside a word (e.g. "Here at In" -> next char "s").
  if (/[a-z0-9']/.test(nextChar)) return true;
  // Stopped at a word edge without terminal punctuation while the body continues
  // mid-sentence (e.g. "...build lean muscle" before ", boost energy...").
  if (!/[.!?…]$/.test(c)) return true;
  return false;
}

/**
 * Resolve a clean, full-word meta/schema description for a blog post.
 * Repairs legacy hard-sliced excerpts/seoDescriptions by regenerating cleanly
 * from the post body on a sentence or word boundary.
 */
export function resolveBlogDescription(opts: {
  seoDescription?: string | null;
  excerpt?: string | null;
  bodyMarkdown?: string | null;
  max?: number;
}): string {
  const max = opts.max ?? 160;
  const bodyPlain = plainTextFromMarkdown(opts.bodyMarkdown);
  const candidates = [opts.seoDescription, opts.excerpt];

  for (const raw of candidates) {
    const trimmed = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!trimmed) continue;
    if (isHardSlicedBodyPrefix(trimmed, bodyPlain)) {
      return excerptFromMarkdown(opts.bodyMarkdown, max);
    }
    return truncateAtWordBoundary(trimmed, max);
  }

  return excerptFromMarkdown(opts.bodyMarkdown, max);
}

import { excerptFromMarkdown, plainTextFromMarkdown, truncateAtWordBoundary } from "./markdown";

/**
 * Structured Local SEO JSON-LD & blog SEO helpers for public client websites.
 *
 * Scoped per `siteSlug` so business-specific LocalBusiness / NAP / Service
 * schema is emitted ONLY for sites that have verified GBP data configured here
 * and never leaks across tenants.
 */

export interface AreaServedEntry {
  type: "City" | "AdministrativeArea";
  name: string;
}

export interface SiteLocalSchemaConfig {
  canonicalOrigin: string;
  businessId: string;
  websiteId: string;
  logoId: string;
  types: string[];
  name: string;
  alternateName?: string;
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
  areaServed: AreaServedEntry[];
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

export interface PageServiceOffer {
  name: string;
  price: string;
  priceCurrency?: string;
  description?: string;
}

export interface PageSchemaConfig {
  breadcrumb: Array<{ name: string; path: string }>;
  service?: {
    name: string;
    serviceType: string;
    description: string;
    lowPrice?: string;
    highPrice?: string;
    offers?: PageServiceOffer[];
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
    areaServed: [{ type: "City", name: "Clonmel" }],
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
  "optimal-health": {
    canonicalOrigin: "https://www.optimalhealthatinspire.ie",
    businessId: "https://www.optimalhealthatinspire.ie/#clinic",
    websiteId: "https://www.optimalhealthatinspire.ie/#website",
    logoId: "https://www.optimalhealthatinspire.ie/#logo",
    types: ["HealthAndBeautyBusiness", "MedicalClinic"],
    name: "Optimal Health & Recovery at Inspire",
    alternateName: "Optimal Health at Inspire",
    telephone: "+353838672844",
    email: "info@optimalhealthatinspire.ie",
    priceRange: "€€",
    imagePath: "/sites/optimal-health/assets/reception.jpg",
    logoPath: "/sites/optimal-health/assets/logo-ink.png",
    logoWidth: 807,
    logoHeight: 310,
    address: {
      streetAddress: "Inside Inspire, Ard Gaoithe Business Park, Cashel Road, Lawlesstown",
      addressLocality: "Clonmel",
      addressRegion: "Co. Tipperary",
      postalCode: "E91 E049",
      addressCountry: "IE",
    },
    geo: {
      latitude: 52.3749883,
      longitude: -7.7222597,
    },
    hasMap: "https://www.google.com/maps?cid=12501022291482346616",
    areaServed: [
      { type: "City", name: "Clonmel" },
      { type: "AdministrativeArea", name: "County Tipperary" },
    ],
    sameAs: [
      "https://www.instagram.com/optimal_health_at_inspire",
      "https://www.facebook.com/profile.php?id=61582674766771",
    ],
    openingHoursSpecification: [
      {
        dayOfWeek: ["Monday", "Tuesday", "Thursday"],
        opens: "09:00",
        closes: "19:00",
      },
      {
        dayOfWeek: ["Wednesday", "Friday"],
        opens: "09:00",
        closes: "17:00",
      },
      {
        dayOfWeek: "Saturday",
        opens: "09:00",
        closes: "14:00",
      },
    ],
    articleAuthor: {
      type: "Organization",
      name: "Optimal Health & Recovery Team",
      urlPath: "/about",
    },
  },
};

const OPTIMAL_HEALTH_PAGE_SCHEMAS: Record<string, PageSchemaConfig> = {
  "/hbot": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Therapies", path: "/therapies" },
      { name: "Hyperbaric Oxygen Therapy (HBOT)", path: "/hbot" },
    ],
    service: {
      name: "Hyperbaric Oxygen Therapy (HBOT) in Clonmel, Tipperary",
      serviceType: "Hyperbaric Oxygen Therapy",
      description:
        "Guided 60-minute mild hyperbaric oxygen sessions in a 1.4 ATA soft-shell chamber inside Inspire, Clonmel, Co. Tipperary.",
      lowPrice: "80",
      highPrice: "600",
      offers: [
        { name: "Single HBOT session (60 min)", price: "80" },
        { name: "Block of 5 HBOT sessions", price: "350" },
        { name: "Block of 10 HBOT sessions", price: "600" },
      ],
    },
  },
  "/infrared": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Therapies", path: "/therapies" },
      { name: "Red Light & Infrared Therapy", path: "/infrared" },
    ],
    service: {
      name: "Red Light & Infrared Therapy in Clonmel, Tipperary",
      serviceType: "Red Light and Near-Infrared Light Therapy",
      description:
        "Full-body red light and near-infrared light therapy bed delivering five wavelengths (633 to 940 nm) in 12-minute private sessions in Clonmel, Co. Tipperary.",
      lowPrice: "50",
      highPrice: "350",
      offers: [
        { name: "Single red light & infrared session (12 min)", price: "50" },
        { name: "Block of 5 red light & infrared sessions", price: "200" },
        { name: "Block of 10 red light & infrared sessions", price: "350" },
      ],
    },
  },
  "/hifem": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Therapies", path: "/therapies" },
      { name: "HIFEM Pelvic Floor Chair", path: "/hifem" },
    ],
    service: {
      name: "HIFEM Pelvic Floor Chair & Therapy in Clonmel, Tipperary",
      serviceType: "HIFEM Pelvic Floor Chair Therapy",
      description:
        "Non-invasive 30-minute seated HIFEM pelvic floor chair therapy in Clonmel, Co. Tipperary. Stay fully clothed while focused electromagnetic pulses work deep pelvic floor and core muscles.",
      lowPrice: "70",
      highPrice: "670",
      offers: [
        { name: "Single HIFEM pelvic floor chair session (30 min)", price: "70" },
        { name: "Block of 6 HIFEM pelvic floor chair sessions", price: "375" },
        { name: "Block of 12 HIFEM pelvic floor chair sessions", price: "670" },
      ],
    },
  },
  "/massage": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Therapies", path: "/therapies" },
      { name: "Massage, Sports Massage, Lymphatic Drainage & Reflexology", path: "/massage" },
    ],
    service: {
      name: "Clinical Massage, Sports Massage, Lymphatic Drainage & Reflexology in Clonmel",
      serviceType: "Massage Therapy",
      description:
        "Eleven hands-on bodywork treatments in Clonmel, Co. Tipperary including holistic Swedish, deep tissue, sports massage, lymphatic drainage, reflexology, hot lava shells, cupping and oncology massage.",
      lowPrice: "50",
      highPrice: "120",
      offers: [
        { name: "30-minute massage (Swedish, Deep Tissue or Sports)", price: "50" },
        { name: "40-minute Indian head massage", price: "60" },
        { name: "60-minute massage, sports massage, lymphatic drainage or reflexology", price: "80" },
        { name: "60-minute Hot Lava Shells massage", price: "100" },
        { name: "90-minute Pamper Yourself massage", price: "120" },
      ],
    },
  },
  "/sports-massage-clonmel": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Massage", path: "/massage" },
      { name: "Sports Massage Clonmel", path: "/sports-massage-clonmel" },
    ],
    service: {
      name: "Sports Massage in Clonmel, Co. Tipperary",
      serviceType: "Sports Massage Therapy",
      description:
        "Clinical sports massage and neuromuscular therapy in Clonmel for GAA players, runners, cyclists, lifters and active people. Targeted firmer work and assisted stretching in 30- and 60-minute sessions.",
      lowPrice: "50",
      highPrice: "80",
      offers: [
        { name: "Sports massage (30 min)", price: "50" },
        { name: "Sports massage (60 min)", price: "80" },
      ],
    },
  },
  "/lymphatic-drainage-clonmel": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Massage", path: "/massage" },
      { name: "Lymphatic Drainage Massage Clonmel", path: "/lymphatic-drainage-clonmel" },
    ],
    service: {
      name: "Lymphatic Drainage Massage in Clonmel, Co. Tipperary",
      serviceType: "Manual Lymphatic Drainage Massage",
      description:
        "Gentle 60-minute full-body lymphatic drainage massage in Clonmel using light, slow rhythmic strokes with clinical massage therapists inside Inspire.",
      lowPrice: "80",
      highPrice: "80",
      offers: [{ name: "Lymphatic drainage massage (60 min)", price: "80" }],
    },
  },
  "/reflexology-clonmel": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Massage", path: "/massage" },
      { name: "Reflexology Clonmel", path: "/reflexology-clonmel" },
    ],
    service: {
      name: "Reflexology in Clonmel, Co. Tipperary",
      serviceType: "Foot Reflexology",
      description:
        "Qualified 60-minute foot reflexology in Clonmel with Sandra, finished with a short lower-leg massage. VHI members may claim back depending on their plan.",
      lowPrice: "80",
      highPrice: "80",
      offers: [{ name: "Reflexology session (60 min)", price: "80" }],
    },
  },
  "/collagen": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Red Light & Infrared Therapy", path: "/infrared" },
      { name: "Skin & Collagen", path: "/collagen" },
    ],
    service: {
      name: "Red Light & Infrared Therapy for Skin & Collagen in Clonmel",
      serviceType: "Photobiomodulation Skin & Collagen Therapy",
      description:
        "Twelve-minute full-body red and near-infrared light therapy sessions supporting skin collagen production, circulation and connective tissue comfort in Clonmel, Co. Tipperary.",
      lowPrice: "50",
      highPrice: "350",
      offers: [
        { name: "Single red light skin & collagen session (12 min)", price: "50" },
        { name: "Block of 5 sessions", price: "200" },
        { name: "Block of 10 sessions", price: "350" },
      ],
    },
  },
  "/recovery": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Recovery & Everyday Health", path: "/recovery" },
    ],
    service: {
      name: "Everyday Recovery & Wellness Clinic Sessions in Clonmel, Tipperary",
      serviceType: "Wellness & Recovery Therapy",
      description:
        "Guided hyperbaric oxygen, red light infrared therapy, HIFEM pelvic floor chair and clinical massage in Clonmel for sleep, everyday stiffness, energy and recovery.",
      lowPrice: "50",
      highPrice: "670",
    },
  },
  "/athletes": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Sports Recovery for Athletes", path: "/athletes" },
    ],
    service: {
      name: "Sports Recovery & Athletic Therapy in Clonmel, Tipperary",
      serviceType: "Sports Recovery Therapy",
      description:
        "Hyperbaric oxygen (HBOT), red light and infrared therapy, HIFEM and sports massage in Clonmel structured around training blocks, matches and races.",
      lowPrice: "50",
      highPrice: "670",
    },
  },
  "/pricing": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Pricing", path: "/pricing" },
    ],
    service: {
      name: "Optimal Health & Recovery Therapy & Massage Pricing in Clonmel",
      serviceType: "Wellness Clinic Services",
      description:
        "Single-session and block pricing for hyperbaric oxygen (€80–€600), red light and infrared therapy (€50–€350), HIFEM pelvic floor chair (€70–€670) and clinical massage (€50–€120) in Clonmel.",
      lowPrice: "50",
      highPrice: "670",
    },
  },
  "/therapies": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Therapies", path: "/therapies" },
    ],
  },
  "/about": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "About Us", path: "/about" },
    ],
  },
  "/contact": {
    breadcrumb: [
      { name: "Home", path: "/" },
      { name: "Contact & Directions", path: "/contact" },
    ],
  },
};

const SITE_PAGE_SCHEMAS: Record<string, Record<string, PageSchemaConfig>> = {
  "optimal-health": OPTIMAL_HEALTH_PAGE_SCHEMAS,
};

export function getSiteSchemaConfig(siteSlug: string): SiteLocalSchemaConfig | null {
  return SITE_SCHEMA_CONFIGS[siteSlug.trim().toLowerCase()] ?? null;
}

/** Safe JSON-LD serializer that neutralizes `<` so `</script>` can never break out. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function formatAreaServed(areas: AreaServedEntry[]): Record<string, string> | Array<Record<string, string>> {
  const mapped = areas.map((a) => ({ "@type": a.type, name: a.name }));
  return mapped.length === 1 ? mapped[0]! : mapped;
}

/**
 * Global `@graph` JSON-LD rendered in the site root layout on every page of a
 * configured site (LocalBusiness + WebSite nodes).
 */
export function buildSiteGlobalJsonLd(siteSlug: string): Record<string, unknown> | null {
  const cfg = getSiteSchemaConfig(siteSlug);
  if (!cfg) return null;

  const origin = cfg.canonicalOrigin.replace(/\/+$/, "");
  const homeUrl = `${origin}/`;
  const imageUrl = `${origin}${cfg.imagePath}`;
  const logoUrl = `${origin}${cfg.logoPath}`;

  const businessNode: Record<string, unknown> = {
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
    areaServed: formatAreaServed(cfg.areaServed),
    sameAs: cfg.sameAs,
    openingHoursSpecification: cfg.openingHoursSpecification.map((slot) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: slot.dayOfWeek,
      opens: slot.opens,
      closes: slot.closes,
    })),
  };

  if (cfg.alternateName) {
    businessNode.alternateName = cfg.alternateName;
  }

  return {
    "@context": "https://schema.org",
    "@graph": [
      businessNode,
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

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&euro;/g, "€")
    .replace(/&rsquo;|&#8217;/g, "’")
    .replace(/&lsquo;|&#8216;/g, "‘")
    .replace(/&rdquo;|&#8221;/g, "”")
    .replace(/&ldquo;|&#8220;/g, "“")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&middot;|&#183;/g, "·")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|li|div)>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

/**
 * Extract visible FAQ `<details><summary>Question</summary>Answer</details>`
 * items from a page's HTML (specifically inside `.qa` containers) so emitted
 * `FAQPage` JSON-LD strictly reflects questions visibly rendered on the page.
 */
export function extractVisibleFaqItems(html: string | null | undefined): Array<{ question: string; answer: string }> {
  if (!html) return [];
  const items: Array<{ question: string; answer: string }> = [];
  const seen = new Set<string>();

  // Locate each `.qa` block and extract its `<details>` entries.
  const qaOpenRe = /<div\b[^>]*class=["'][^"']*\bqa\b[^"']*["'][^>]*>/gi;
  let qaMatch: RegExpExecArray | null;
  while ((qaMatch = qaOpenRe.exec(html))) {
    // Walk nested divs to find the matching closing `</div>` for this `.qa` container.
    let depth = 0;
    let endIdx = html.length;
    const divScan = /<(\/?)div\b[^>]*>/gi;
    divScan.lastIndex = qaMatch.index;
    let dm: RegExpExecArray | null;
    while ((dm = divScan.exec(html))) {
      depth += dm[1] ? -1 : 1;
      if (depth === 0) {
        endIdx = dm.index + dm[0].length;
        break;
      }
    }
    const qaBlock = html.slice(qaMatch.index, endIdx);
    const detailsRe = /<details\b[^>]*>([\s\S]*?)<\/details>/gi;
    let det: RegExpExecArray | null;
    while ((det = detailsRe.exec(qaBlock))) {
      const inner = det[1] ?? "";
      const sumMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
      if (!sumMatch) continue;
      const question = stripTagsToText(sumMatch[1] ?? "");
      const answerHtml = inner.slice(sumMatch.index + sumMatch[0].length);
      const answer = stripTagsToText(answerHtml);
      if (!question || !answer) continue;
      const key = question.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ question, answer });
    }
  }

  return items;
}

/**
 * Build page-level JSON-LD (`Service`, `BreadcrumbList`, and visible `FAQPage`)
 * for configured site pages, linked to the global LocalBusiness `@id`.
 */
export function buildPageStructuredData(opts: {
  siteSlug: string;
  pagePath: string;
  pageHtml?: string | null;
}): Record<string, unknown> | null {
  const slug = opts.siteSlug.trim().toLowerCase();
  const cfg = getSiteSchemaConfig(slug);
  const pageMap = SITE_PAGE_SCHEMAS[slug];
  if (!cfg || !pageMap) return null;

  const cleanPath =
    opts.pagePath === "/"
      ? "/"
      : `/${opts.pagePath.replace(/^\/+|\/+$/g, "")}`;
  const pageCfg = pageMap[cleanPath];
  if (!pageCfg) return null;

  const origin = cfg.canonicalOrigin.replace(/\/+$/, "");
  const pageUrl = `${origin}${cleanPath === "/" ? "/" : cleanPath}`;
  const graph: Array<Record<string, unknown>> = [];

  if (pageCfg.service) {
    const svc = pageCfg.service;
    const serviceNode: Record<string, unknown> = {
      "@type": "Service",
      "@id": `${pageUrl}#service`,
      name: svc.name,
      serviceType: svc.serviceType,
      description: svc.description,
      url: pageUrl,
      provider: { "@id": cfg.businessId },
      areaServed: formatAreaServed(cfg.areaServed),
    };

    if (svc.offers && svc.offers.length > 0) {
      serviceNode.offers = svc.offers.map((o) => ({
        "@type": "Offer",
        name: o.name,
        price: o.price,
        priceCurrency: o.priceCurrency ?? "EUR",
        availability: "https://schema.org/InStock",
        url: pageUrl,
      }));
    } else if (svc.lowPrice) {
      serviceNode.offers = {
        "@type": "AggregateOffer",
        lowPrice: svc.lowPrice,
        ...(svc.highPrice ? { highPrice: svc.highPrice } : {}),
        priceCurrency: "EUR",
        url: pageUrl,
      };
    }

    graph.push(serviceNode);
  }

  if (pageCfg.breadcrumb.length > 0) {
    graph.push({
      "@type": "BreadcrumbList",
      "@id": `${pageUrl}#breadcrumb`,
      itemListElement: pageCfg.breadcrumb.map((crumb, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        name: crumb.name,
        item: `${origin}${crumb.path === "/" ? "/" : crumb.path}`,
      })),
    });
  }

  const faqs = extractVisibleFaqItems(opts.pageHtml);
  if (faqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${pageUrl}#faq`,
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: f.answer,
        },
      })),
    });
  }

  if (graph.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@graph": graph,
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

import assert from "node:assert/strict";

import { excerptFromMarkdown, truncateAtWordBoundary } from "./markdown";
import {
  buildArticleJsonLd,
  buildPageStructuredData,
  buildSiteGlobalJsonLd,
  extractVisibleFaqItems,
  formatBlogMetaTitle,
  resolveBlogDescription,
  serializeJsonLd,
} from "./siteSchema";

// 1. Global JSON-LD @graph for Inspire Health & Fitness
{
  const graph = buildSiteGlobalJsonLd("inspire") as {
    "@context": string;
    "@graph": Array<Record<string, unknown>>;
  };
  assert.ok(graph, "inspire returns a global JSON-LD @graph");
  assert.equal(graph["@context"], "https://schema.org");
  assert.equal(graph["@graph"].length, 2);

  const gym = graph["@graph"][0]!;
  assert.deepEqual(gym["@type"], ["ExerciseGym", "HealthClub"]);
  assert.equal(gym["@id"], "https://www.inspirehealthandfitness.ie/#gym");
  assert.equal(gym.name, "Inspire Health & Fitness");
  assert.equal(gym.url, "https://www.inspirehealthandfitness.ie/");
  assert.equal(gym.telephone, "+353862422388");
  assert.equal(gym.email, "djinspireclonmel@gmail.com");
  assert.equal(gym.priceRange, "€€");
  assert.equal(gym.image, "https://www.inspirehealthandfitness.ie/sites/inspire/assets/gym-interior.jpg");
  assert.equal(
    (gym.logo as Record<string, unknown>).url,
    "https://www.inspirehealthandfitness.ie/sites/inspire/assets/logo.png",
  );
  assert.deepEqual(gym.address, {
    "@type": "PostalAddress",
    streetAddress: "Unit 12M, Ard Gaoithe Business Park, Cashel Road, Lawlesstown",
    addressLocality: "Clonmel",
    addressRegion: "Co. Tipperary",
    postalCode: "E91 E049",
    addressCountry: "IE",
  });
  assert.deepEqual(gym.geo, {
    "@type": "GeoCoordinates",
    latitude: 52.3749218,
    longitude: -7.7221239,
  });
  assert.equal(gym.hasMap, "https://www.google.com/maps?cid=8874441663517915361");
  assert.deepEqual(gym.areaServed, { "@type": "City", name: "Clonmel" });
  assert.deepEqual(gym.sameAs, [
    "https://instagram.com/inspireclonmel",
    "https://facebook.com/profile.php?id=61572668319681",
  ]);
  const hours = gym.openingHoursSpecification as Array<Record<string, unknown>>;
  assert.equal(hours.length, 5);
  assert.deepEqual(hours[0], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"],
    opens: "06:00",
    closes: "11:00",
  });
  assert.deepEqual(hours[1], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"],
    opens: "16:00",
    closes: "20:00",
  });
  assert.deepEqual(hours[2], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: "Friday",
    opens: "06:00",
    closes: "11:00",
  });
  assert.deepEqual(hours[3], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: "Friday",
    opens: "16:00",
    closes: "19:00",
  });
  assert.deepEqual(hours[4], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: "Saturday",
    opens: "08:00",
    closes: "12:00",
  });

  const website = graph["@graph"][1]!;
  assert.equal(website["@type"], "WebSite");
  assert.equal(website["@id"], "https://www.inspirehealthandfitness.ie/#website");
  assert.deepEqual(website.publisher, { "@id": "https://www.inspirehealthandfitness.ie/#gym" });

  // Multi-tenant isolation: unconfigured sites never receive Inspire's or Optimal Health's schema.
  assert.equal(buildSiteGlobalJsonLd("healthwise"), null);
  assert.equal(buildSiteGlobalJsonLd("unknown-site"), null);

  // Script breakout safety.
  assert.ok(!serializeJsonLd({ x: "</script>" }).includes("</script>"));
}

// 1b. Global JSON-LD @graph for Optimal Health & Recovery at Inspire
{
  const graph = buildSiteGlobalJsonLd("optimal-health") as {
    "@context": string;
    "@graph": Array<Record<string, unknown>>;
  };
  assert.ok(graph, "optimal-health returns a global JSON-LD @graph");
  assert.equal(graph["@context"], "https://schema.org");
  assert.equal(graph["@graph"].length, 2);

  const clinic = graph["@graph"][0]!;
  assert.deepEqual(clinic["@type"], ["HealthAndBeautyBusiness", "MedicalClinic"]);
  assert.equal(clinic["@id"], "https://www.optimalhealthatinspire.ie/#clinic");
  assert.equal(clinic.name, "Optimal Health & Recovery at Inspire");
  assert.equal(clinic.alternateName, "Optimal Health at Inspire");
  assert.equal(clinic.url, "https://www.optimalhealthatinspire.ie/");
  assert.equal(clinic.telephone, "+353838672844");
  assert.equal(clinic.email, "info@optimalhealthatinspire.ie");
  assert.equal(clinic.priceRange, "€€");
  assert.equal(clinic.image, "https://www.optimalhealthatinspire.ie/sites/optimal-health/assets/reception.jpg");
  assert.equal(
    (clinic.logo as Record<string, unknown>).url,
    "https://www.optimalhealthatinspire.ie/sites/optimal-health/assets/logo-ink.png",
  );
  assert.deepEqual(clinic.address, {
    "@type": "PostalAddress",
    streetAddress: "Inside Inspire, Ard Gaoithe Business Park, Cashel Road, Lawlesstown",
    addressLocality: "Clonmel",
    addressRegion: "Co. Tipperary",
    postalCode: "E91 E049",
    addressCountry: "IE",
  });
  assert.deepEqual(clinic.geo, {
    "@type": "GeoCoordinates",
    latitude: 52.3749883,
    longitude: -7.7222597,
  });
  assert.equal(clinic.hasMap, "https://www.google.com/maps?cid=12501022291482346616");
  assert.deepEqual(clinic.areaServed, [
    { "@type": "City", name: "Clonmel" },
    { "@type": "AdministrativeArea", name: "County Tipperary" },
  ]);
  assert.deepEqual(clinic.sameAs, [
    "https://www.instagram.com/optimal_health_at_inspire",
    "https://www.facebook.com/profile.php?id=61582674766771",
  ]);
  const hours = clinic.openingHoursSpecification as Array<Record<string, unknown>>;
  assert.equal(hours.length, 3);
  assert.deepEqual(hours[0], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Thursday"],
    opens: "09:00",
    closes: "19:00",
  });
  assert.deepEqual(hours[1], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Wednesday", "Friday"],
    opens: "09:00",
    closes: "17:00",
  });
  assert.deepEqual(hours[2], {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: "Saturday",
    opens: "09:00",
    closes: "14:00",
  });

  const website = graph["@graph"][1]!;
  assert.equal(website["@type"], "WebSite");
  assert.equal(website["@id"], "https://www.optimalhealthatinspire.ie/#website");
  assert.deepEqual(website.publisher, { "@id": "https://www.optimalhealthatinspire.ie/#clinic" });
}

// 1c. Optimal Health per-page Service + BreadcrumbList + visible FAQPage extraction
{
  const sampleHtml = `
    <section class="band"><div class="qa">
      <details class="qa__row">
        <summary class="qa__q">How much is sports massage?</summary>
        <div class="qa__a"><p>A 30-minute session is &euro;50 and a 60-minute session is &euro;80.</p></div>
      </details>
      <details class="qa__row">
        <summary class="qa__q">Can I claim on health insurance?</summary>
        <div class="qa__a"><p>Irish Life and Laya members may be able to claim back depending on their plan.</p></div>
      </details>
    </div></section>`;

  const faqs = extractVisibleFaqItems(sampleHtml);
  assert.equal(faqs.length, 2);
  assert.equal(faqs[0]!.question, "How much is sports massage?");
  assert.equal(faqs[0]!.answer, "A 30-minute session is €50 and a 60-minute session is €80.");

  const pageSchema = buildPageStructuredData({
    siteSlug: "optimal-health",
    pagePath: "/sports-massage-clonmel",
    pageHtml: sampleHtml,
  }) as { "@context": string; "@graph": Array<Record<string, unknown>> };

  assert.ok(pageSchema, "returns structured data for optimal-health treatment page");
  assert.equal(pageSchema["@graph"].length, 3, "emits Service + BreadcrumbList + FAQPage");
  const svc = pageSchema["@graph"].find((n) => n["@type"] === "Service")!;
  assert.deepEqual(svc.provider, { "@id": "https://www.optimalhealthatinspire.ie/#clinic" });
  assert.equal((svc.offers as Array<unknown>).length, 2);

  const bc = pageSchema["@graph"].find((n) => n["@type"] === "BreadcrumbList")!;
  assert.equal((bc.itemListElement as Array<unknown>).length, 3);

  const faqNode = pageSchema["@graph"].find((n) => n["@type"] === "FAQPage")!;
  assert.equal((faqNode.mainEntity as Array<unknown>).length, 2);

  // Pages without visible FAQs (e.g. /collagen) emit Service + BreadcrumbList, NO empty FAQPage.
  const collagenSchema = buildPageStructuredData({
    siteSlug: "optimal-health",
    pagePath: "/collagen",
    pageHtml: "<section><p>No FAQ accordion here.</p></section>",
  }) as { "@graph": Array<Record<string, unknown>> };
  assert.equal(collagenSchema["@graph"].length, 2);
  assert.ok(!collagenSchema["@graph"].some((n) => n["@type"] === "FAQPage"));

  // Unconfigured sites get null.
  assert.equal(
    buildPageStructuredData({ siteSlug: "healthwise", pagePath: "/hbot", pageHtml: sampleHtml }),
    null,
  );
}

// 2. Article JSON-LD publisher @id + logo + coaching team author
{
  const article = buildArticleJsonLd({
    siteSlug: "inspire",
    siteName: "Inspire Health & Fitness",
    headline: "5 Ways to Break Through a Training Plateau",
    description: "Practical steps to restart strength progress in Clonmel.",
    url: "https://www.inspirehealthandfitness.ie/blog/5-ways-to-break-through-a-training-plateau",
    datePublished: "2026-09-19T00:00:00.000Z",
    dateModified: "2026-09-20T00:00:00.000Z",
    image: "https://www.inspirehealthandfitness.ie/sites/inspire/blog/plateau.jpg",
  });
  assert.equal(article["@type"], "Article");
  assert.deepEqual(article.author, {
    "@type": "Organization",
    name: "Inspire Health & Fitness Coaching Team",
    url: "https://www.inspirehealthandfitness.ie/about",
  });
  assert.deepEqual(article.publisher, {
    "@id": "https://www.inspirehealthandfitness.ie/#gym",
    "@type": "Organization",
    name: "Inspire Health & Fitness",
    logo: {
      "@type": "ImageObject",
      url: "https://www.inspirehealthandfitness.ie/sites/inspire/assets/logo.png",
      width: 600,
      height: 200,
    },
  });
  assert.deepEqual(article.isPartOf, {
    "@id": "https://www.inspirehealthandfitness.ie/#website",
  });

  // Unconfigured tenants get clean generic author + publisher without Inspire's @id.
  const other = buildArticleJsonLd({
    siteSlug: "healthwise",
    siteName: "Healthwise",
    headline: "Recovery Guide",
    description: "How recovery works.",
    url: "https://healthwiseclonmel.ie/blog/recovery",
  });
  assert.deepEqual(other.publisher, { "@type": "Organization", name: "Healthwise" });
  assert.deepEqual(other.author, { "@type": "Organization", name: "Healthwise" });
}

// 3. Blog <title> deduplication (never doubles "| Inspire Health & Fitness — Inspire Health & Fitness")
{
  assert.equal(
    formatBlogMetaTitle(
      "What an InBody Scan Reveals About Your Progress | Inspire Health & Fitness",
      "Inspire Health & Fitness",
    ),
    "What an InBody Scan Reveals About Your Progress | Inspire Health & Fitness",
  );
  assert.equal(
    formatBlogMetaTitle(
      "Best Fitness Classes in Clonmel | Inspire Health & Fitness — Inspire Health & Fitness",
      "Inspire Health & Fitness",
    ),
    "Best Fitness Classes in Clonmel | Inspire Health & Fitness",
  );
  assert.equal(
    formatBlogMetaTitle("Top 5 Evidence-Based Supplements That Work | Inspire", "Inspire Health & Fitness"),
    "Top 5 Evidence-Based Supplements That Work | Inspire",
  );
  assert.equal(
    formatBlogMetaTitle("What to Eat Before the Gym | Fuel Your Workout – Inspire Clonmel", "Inspire Health & Fitness"),
    "What to Eat Before the Gym | Fuel Your Workout – Inspire Clonmel",
  );
  assert.equal(
    formatBlogMetaTitle("Strength Training vs Cardio: What’s Right for You?", "Inspire Health & Fitness"),
    "Strength Training vs Cardio: What’s Right for You? — Inspire Health & Fitness",
  );
}

// 4. Never truncate meta/schema descriptions mid-word
{
  const body =
    "It’s a statement that might sound controversial, but it needs to be said: in many ways, the modern fitness industry is broken. Now, that doesn't mean it's without value. Here at Inspire Health & Fitness in Clonmel, we coach real people.";
  const midWordLegacy =
    "It’s a statement that might sound controversial, but it needs to be said: in many ways, the modern fitness industry is broken. Now, that doesn't mean it's without value. Here at In";

  const repaired = resolveBlogDescription({
    seoDescription: midWordLegacy,
    excerpt: midWordLegacy,
    bodyMarkdown: body,
  });
  assert.ok(repaired.length <= 160, `repaired description fits <=160 chars (got ${repaired.length})`);
  assert.ok(!repaired.endsWith("In"), "never ends with a half-cut word");
  assert.equal(
    repaired,
    "It’s a statement that might sound controversial, but it needs to be said: in many ways, the modern fitness industry is broken.",
  );

  // When no sentence boundary lies in the window, snaps to a full word boundary + ellipsis.
  const longNoSentence =
    "High-protein meals prepared ahead of time keep busy parents and shift workers consistent throughout the working week without spending hours cooking every single evening in the kitchen";
  const trimmed = truncateAtWordBoundary(longNoSentence, 120);
  assert.ok(trimmed.length <= 120);
  assert.ok(trimmed.endsWith("…"));
  const withoutEllipsis = trimmed.slice(0, -1);
  const nextChar = longNoSentence[withoutEllipsis.length];
  assert.ok(nextChar === " " || nextChar === undefined, `expected word boundary after '${withoutEllipsis}'`);

  // Hyphenated words stay intact in excerptFromMarkdown.
  const hyp = excerptFromMarkdown("## 8-Week High-Protein Plan\n\nBuild sustainable one-size-fits-all habits.");
  assert.ok(hyp.includes("8-Week"), "preserves hyphenated words");
  assert.ok(hyp.includes("High-Protein"), "preserves hyphenated words");

  // Complete intentional descriptions stay untouched.
  const complete = "When it comes to getting fit, losing fat, or building strength, the debate between strength training and cardio always comes up.";
  assert.equal(
    resolveBlogDescription({ seoDescription: complete, excerpt: complete, bodyMarkdown: `${complete} More text here.` }),
    complete,
  );
}

console.log("siteSchema.test.ts: all assertions passed");

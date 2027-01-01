// Run: npm test -- src/lib/cms/publicCachePolicy.test.ts
import assert from "node:assert/strict";

import { isPublicSiteHtmlCacheable } from "./publicCachePolicy";

const base = {
  method: "GET",
  rewrittenSitePath: "/site/optimal-health",
  searchParams: new URLSearchParams(),
  hasStaffCookie: false,
  hasClientCookie: false,
  hasRscOrPrefetchHeader: false,
};

// Safe marketing and blog pages are cacheable (including with ad tracking params).
assert.equal(isPublicSiteHtmlCacheable(base), true, "site homepage is cacheable");
assert.equal(
  isPublicSiteHtmlCacheable({ ...base, rewrittenSitePath: "/site/optimal-health/hyperbaric-oxygen" }),
  true,
  "marketing subpage is cacheable",
);
assert.equal(
  isPublicSiteHtmlCacheable({
    ...base,
    rewrittenSitePath: "/site/optimal-health/blog/recovery-guide",
    searchParams: new URLSearchParams("utm_source=meta&fbclid=IwAR123"),
  }),
  true,
  "blog article with ad tracking query params is cacheable",
);
assert.equal(isPublicSiteHtmlCacheable({ ...base, method: "HEAD" }), true, "HEAD is cacheable");

// Transactional, personalised, secret, or admin-session requests must NEVER be cached.
for (const blocked of [
  "/site/optimal-health/book",
  "/site/optimal-health/vouchers",
  "/site/optimal-health/c/black-friday",
  "/site/optimal-health/v/secret-token-123",
  "/site/optimal-health/blog-posts/old-slug",
]) {
  assert.equal(
    isPublicSiteHtmlCacheable({ ...base, rewrittenSitePath: blocked }),
    false,
    `${blocked} must never be publicly cached`,
  );
}

for (const q of ["cmsedit=1", "preview=1", "paid=42", "session_id=cs_123", "k=secret", "embed=1", "site=optimal-health"]) {
  assert.equal(
    isPublicSiteHtmlCacheable({ ...base, searchParams: new URLSearchParams(q) }),
    false,
    `query ?${q} must bypass cache`,
  );
}

assert.equal(isPublicSiteHtmlCacheable({ ...base, method: "POST" }), false, "POST never cached");
assert.equal(isPublicSiteHtmlCacheable({ ...base, hasStaffCookie: true }), false, "staff cookie bypasses cache");
assert.equal(isPublicSiteHtmlCacheable({ ...base, hasClientCookie: true }), false, "client cookie bypasses cache");
assert.equal(isPublicSiteHtmlCacheable({ ...base, hasRscOrPrefetchHeader: true }), false, "RSC/prefetch bypasses cache");
assert.equal(isPublicSiteHtmlCacheable({ ...base, rewrittenSitePath: "/dashboard" }), false, "admin route never cached");

console.log("publicCachePolicy: all safety & cacheability checks passed.");

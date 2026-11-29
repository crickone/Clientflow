/**
 * Campaign slugs are public URLs (/c/<slug>), and a landing page is found by
 * its slug, so two campaigns must never share one. Pure (tested in
 * campaignSlug.test.ts); store.createCampaign passes the slugs already taken.
 */

/** `base` when it is free, else `base-2`, `base-3`, ... (the first free one). */
export function pickFreeSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

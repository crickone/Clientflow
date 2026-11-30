// Run: npm test -- src/lib/arrival.test.ts
//
// A client's journey says how they arrived the visit they got in touch: the
// ad or post link, or the site that sent them.
import assert from "node:assert/strict";

import { arrivalFromPage, arrivalToInherit, describeArrival, INHERIT_WINDOW_MS, isUntraced, parseArrival } from "./arrival";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

const fbAd = arrivalFromPage("https://www.optimalhealthatinspire.ie/c/black-friday-massage-2026?utm_source=facebook&utm_medium=paid&utm_campaign=Black%20Friday%20Massage&fbclid=abc", "https://l.facebook.com/", 1);
check("a Facebook ad link is read", fbAd?.source === "facebook" && fbAd.click === "facebook" && fbAd.landing === "/c/black-friday-massage-2026");
check("it reads as a Facebook ad with its campaign", describeArrival(fbAd) === "Facebook ad (Black Friday Massage)");

const google = arrivalFromPage("https://www.optimalhealthatinspire.ie/massage", "https://www.google.com/", 1);
check("Google search with no tags", describeArrival(google) === "Google search");
check("a Google ad click", describeArrival(arrivalFromPage("https://x.ie/?gclid=1", "", 1)) === "Google ad");
check("an Instagram bio link", describeArrival(arrivalFromPage("https://x.ie/", "https://l.instagram.com/", 1)) === "Instagram");
check("a newsletter link", describeArrival(arrivalFromPage("https://x.ie/?utm_source=newsletter&utm_medium=email", "", 1)) === "Newsletter email");

const direct = arrivalFromPage("https://www.x.ie/contact", "https://www.x.ie/", 1);
check("coming from another page on the same site isn't a referrer", direct?.referrer === undefined);
check("no tags and no referrer reads as typed or saved", describeArrival(direct) === "Typed the address or used a saved link");
check("nothing recorded says so", describeArrival(null) === "No record of how they arrived");

check("junk is refused", parseArrival("not json") === null && parseArrival({ at: 5 }) === null);
check("odd characters are stripped", parseArrival({ source: "face<script>book" })?.source === "facescriptbook");
check("a JSON string parses", parseArrival(JSON.stringify({ referrer: "Google.com" }))?.referrer === "google.com");

// A buyer who comes back later (the "Checkout not finished" email, a saved
// link) pays with no record of the ad: the order takes the arrival of their
// latest earlier checkout lead or order, within 30 days.
const DAY = 86_400_000;
const NOW = 100 * DAY;
const ad = { source: "facebook", medium: "paid", campaign: "120201234567890", click: "facebook" as const };
const news = { source: "newsletter", medium: "email" };
check("nothing recorded is untraced", isUntraced(null));
check("only the landing page is untraced", isUntraced({ landing: "/c/black-friday", at: 1 }));
check("a referrer is traced", !isUntraced({ referrer: "google.com", landing: "/" }));
check("an ad is traced", !isUntraced(ad));
check("an order with its own arrival keeps it", arrivalToInherit(ad, [{ arrival: news, at: NOW - DAY }], NOW) === null);
check("an untraced order takes the latest earlier one", arrivalToInherit({ landing: "/c/x" }, [{ arrival: news, at: NOW - 5 * DAY }, { arrival: JSON.stringify(ad), at: NOW - 2 * DAY }], NOW)?.campaign === ad.campaign);
check("a missing arrival takes it too", arrivalToInherit(null, [{ arrival: ad, at: NOW - DAY }], NOW)?.source === "facebook");
check("older than 30 days is not inherited", arrivalToInherit(null, [{ arrival: ad, at: NOW - INHERIT_WINDOW_MS - 1 }], NOW) === null);
check("exactly 30 days is inherited", arrivalToInherit(null, [{ arrival: ad, at: NOW - INHERIT_WINDOW_MS }], NOW) !== null);
check("a later one is not earlier", arrivalToInherit(null, [{ arrival: ad, at: NOW + 1 }], NOW) === null);
check("an untraced earlier one is skipped", arrivalToInherit(null, [{ arrival: ad, at: NOW - 3 * DAY }, { arrival: { landing: "/c/x" }, at: NOW - DAY }, { arrival: null, at: NOW - DAY }], NOW)?.campaign === ad.campaign);
check("no candidates, nothing to inherit", arrivalToInherit(null, [], NOW) === null);

console.log(`arrival: ${passed} checks passed`);

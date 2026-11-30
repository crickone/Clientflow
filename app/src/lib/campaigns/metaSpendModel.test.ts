import { test } from "node:test";
import assert from "node:assert/strict";
import { creativeLinks, landingSlugOf, spendBySlug } from "./metaSpendModel";

test("landingSlugOf: campaign landing pages only", () => {
  assert.equal(landingSlugOf("https://www.example.ie/c/black-friday-massage-2026"), "black-friday-massage-2026");
  assert.equal(landingSlugOf("https://www.example.ie/c/black-friday-massage-2026/?utm_source=facebook"), "black-friday-massage-2026");
  assert.equal(landingSlugOf("https://app.example.ie/site/inspire/c/Spring-Offer"), "spring-offer");
  assert.equal(landingSlugOf("https://www.example.ie/"), null);
  assert.equal(landingSlugOf("https://www.example.ie/c/"), null);
  assert.equal(landingSlugOf("https://www.example.ie/blog/c/thing/more"), null);
  assert.equal(landingSlugOf("not a url"), null);
  assert.equal(landingSlugOf(undefined), null);
});

test("creativeLinks: single, carousel, video and text-option creatives", () => {
  assert.deepEqual(creativeLinks({ object_story_spec: { link_data: { link: "https://a.ie/c/x" } } }), ["https://a.ie/c/x"]);
  assert.deepEqual(
    creativeLinks({ object_story_spec: { link_data: { link: "https://a.ie/c/x", child_attachments: [{ link: "https://a.ie/c/x" }, { link: "https://a.ie/c/y" }] } } }),
    ["https://a.ie/c/x", "https://a.ie/c/y"],
  );
  assert.deepEqual(creativeLinks({ object_story_spec: { video_data: { call_to_action: { value: { link: "https://a.ie/c/v" } } } } }), ["https://a.ie/c/v"]);
  assert.deepEqual(creativeLinks({ asset_feed_spec: { link_urls: [{ website_url: "https://a.ie/c/o" }] } }), ["https://a.ie/c/o"]);
  assert.deepEqual(creativeLinks({ link_url: "https://a.ie/c/l" }), ["https://a.ie/c/l"]);
  assert.deepEqual(creativeLinks(null), []);
});

test("spendBySlug: each campaign gets its own ads' spend", () => {
  const link = (url: string) => ({ object_story_spec: { link_data: { link: url } } });
  const ads = [
    { id: "1", creative: link("https://a.ie/c/massage") },
    { id: "2", creative: link("https://a.ie/c/massage?x=1") },
    { id: "3", creative: link("https://a.ie/c/infrared-hbot") },
    { id: "4", creative: link("https://a.ie/") }, // not a campaign page
    { id: "5", creative: { object_story_spec: { link_data: { child_attachments: [{ link: "https://a.ie/c/massage" }, { link: "https://a.ie/c/infrared-hbot" }] } } } }, // two pages: left out
  ];
  const spend = [
    { ad_id: "1", spend: "12.34" },
    { ad_id: "2", spend: "0.66" },
    { ad_id: "3", spend: "40" },
    { ad_id: "4", spend: "99" },
    { ad_id: "5", spend: "7" },
    { ad_id: "6", spend: "5" }, // no creative read for it
  ];
  const out = spendBySlug(ads, spend);
  assert.deepEqual(out.get("massage"), { cents: 1300, ads: 2 });
  assert.deepEqual(out.get("infrared-hbot"), { cents: 4000, ads: 1 });
  assert.equal(out.size, 2);
});

test("spendBySlug: ads with no landing link count toward their linked Meta campaign, never twice", () => {
  const link = (url: string) => ({ object_story_spec: { link_data: { link: url } } });
  const ads = [
    { id: "1", campaign_id: "900", creative: { object_story_spec: { link_data: { call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: "f1" } } } } } }, // lead form, no link
    { id: "2", campaign_id: "900", creative: link("https://fb.me/") }, // lead form, placeholder link
    { id: "3", campaign_id: "900", creative: link("https://a.ie/c/massage") }, // links to another campaign: counts there only
    { id: "4", campaign_id: "900", creative: { object_story_spec: { link_data: { child_attachments: [{ link: "https://a.ie/c/massage" }, { link: "https://a.ie/c/spring" }] } } } }, // two pages: left out
    { id: "5", campaign_id: "901", creative: link("https://fb.me/") }, // Meta campaign not linked
    { id: "6", creative: link("https://a.ie/c/spring") }, // landing link, matched by slug
  ];
  const spend = [
    { ad_id: "1", spend: "10" },
    { ad_id: "2", spend: "2.5" },
    { ad_id: "3", spend: "4" },
    { ad_id: "4", spend: "8" },
    { ad_id: "5", spend: "3" },
    { ad_id: "6", spend: "1" },
  ];
  const out = spendBySlug(ads, spend, new Map([["900", "spring"]]));
  assert.deepEqual(out.get("spring"), { cents: 1350, ads: 3 });
  assert.deepEqual(out.get("massage"), { cents: 400, ads: 1 });
  assert.equal(out.size, 2);
  // Without the map the lead-form ads count nowhere.
  assert.deepEqual(spendBySlug(ads, spend).get("spring"), { cents: 100, ads: 1 });
});

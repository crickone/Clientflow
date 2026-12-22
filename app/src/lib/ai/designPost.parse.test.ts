// Run: npm test -- src/lib/ai/designPost.parse.test.ts
//
// The pure half of the design pass. It imports designPost.parse rather than
// designPost for the reason that split exists: the server-only chain
// (businessContext, the settings store) pulls React in transitively and will
// not load under the plain tsx runner.
import assert from "node:assert/strict";

import {
  DESIGN_RULES,
  NO_PHOTOGRAPHY_RULE,
  ONE_PHOTOGRAPH_RULE,
  redesignPhotoSlots,
  photographyRuleFor,
  checkDesigns,
  checkSet,
  describeSystemForDesign,
  extractDesignPayload,
  logoReserveRule,
  COVER_PHOTO_RULE,
} from "./designPost.parse";
import { OPTIMAL_HEALTH_DESIGN_SYSTEM as SYSTEM } from "@/lib/design/presets";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

// -- What the model is told about the brand -------------------------------
const d = describeSystemForDesign(SYSTEM);
check("the palette is named with real hexes", d.includes("sage #c7d2bb"));
check("every value appears", SYSTEM.values.every((v) => d.includes(v.key)));
check("the forbidden-as-type value is called out", d.includes("NEVER set type"));
check("the grounds carry their share budget", d.includes("at most 33%"));
check("and their run limit, in words that scan", d.includes("never more than 1 slide in a row"));
check("the type scale is given in real numbers", d.includes("84px"));
check("the grid is given in real numbers", d.includes("76px") && d.includes("131px"));
check("the contrast floor is stated", d.includes("4.5:1"));
check("the setting rule is stated", d.toLowerCase().includes("flush left"));
check("the description names the typeface", d.includes("- Inter, for everything"));
check("and tells the model to set it on every text element, unquoted", d.includes("font-family:Inter"));
check("and never shows the model a quoted font-family", !d.includes('font-family:"'));
// A display/body PAIR must be named separately, and by LEVEL -- a model told
// only "here are two faces" has no way to know which is which.
{
  const paired = describeSystemForDesign({ ...SYSTEM, font: "Playfair Display", bodyFont: "Inter" });
  check("a pair names the display face for display and headline", paired.includes("- Playfair Display for display and headline levels: font-family:Playfair Display"));
  check("and the body face for the smaller levels", paired.includes("- Inter for subhead, body and label levels: font-family:Inter"));
  check("a pair never shows a quoted family either", !paired.includes('font-family:"'));
}

// The motifs are what stop two systems with different palettes producing the
// same shapes. A system that has them gets ITS moves; one that does not gets
// the generic list, which is exactly today's behaviour for a stored blob.
{
  const withMotifs = describeSystemForDesign({
    ...SYSTEM,
    motifs: ["A running head with a slide counter and a hard rule beneath it."],
  });
  check("a system's own motifs reach the designer", withMotifs.includes("A running head with a slide counter"));
  check("and are framed as the brand's signature", withMotifs.includes("THE MOVES THIS BRAND MAKES"));
  check("the generic list is not also sent", !withMotifs.includes("A list as cards on the signature ground"));
  check(
    "a motif may override the flush-left default",
    withMotifs.includes("unless a move above says otherwise"),
  );

  const noMotifs = describeSystemForDesign({ ...SYSTEM, motifs: [] });
  check("a system with no motifs falls back to the generic moves", noMotifs.includes("A list as cards on the signature ground"));
  check("and keeps the strict setting rule", noMotifs.includes("No centred type"));
}

check(
  "the rules no longer hardcode Inter",
  !DESIGN_RULES.includes('font-family is exactly "Inter"'),
);
check(
  "a system in another face is described in that face",
  describeSystemForDesign({ ...SYSTEM, font: "Fraunces" }).includes("- Fraunces, for everything"),
);

// -- What the model is told about the RENDERER ----------------------------
// These are not style advice. satori implements a subset of CSS, and markup
// that ignores it renders wrong or not at all.
check("it is told it is designing, not filling a template", DESIGN_RULES.includes("DESIGNING"));
check("flexbox-only is stated", DESIGN_RULES.includes("display:flex"));
check("no CSS filter is stated", DESIGN_RULES.includes("filter"));
check("img sizing in style is stated", DESIGN_RULES.includes("object-fit"));
check("the entity trap is stated", DESIGN_RULES.toLowerCase().includes("entit"));
check("the photo placeholder is specified", DESIGN_RULES.includes("{{PHOTO}}"));

// A highlight is a WIDTH the model cannot measure, and it guessed: a live
// Inspire slide drew a 340px strip behind a heading that set 465px wide, so
// the colour covered "One night is a" and stopped before "blip.". Probed
// against satori before this was written -- an inline <span> background is
// dropped entirely (no box in the laid-out SVG at all), which is why a
// positioned rectangle was the only thing left to reach for, and a text
// element with align-self:flex-start and NO width shrank to exactly 465px.
check(
  "putting the colour on the text element is stated",
  DESIGN_RULES.includes("align-self:flex-start"),
);
check(
  "and the reason -- the model cannot measure a line's width",
  DESIGN_RULES.includes("you cannot know how WIDE a line sets"),
);
check(
  "the dead <span> is named, since it is the obvious thing to try",
  DESIGN_RULES.includes("<span> with a background does NOT work"),
);
// The blanket width rule sits further down the same prompt; left unqualified
// it reads as a flat contradiction of the exception just granted.
check(
  "the blanket width rule names the exception",
  DESIGN_RULES.includes("except a highlighted line"),
);
// The compositional vocabulary MOVED: it belongs with the system description
// (where a brand's own motifs can replace it), not with the renderer's rules.
// DESIGN_RULES is now purely what satori can and cannot draw.
check("the rules no longer carry a compositional vocabulary", !DESIGN_RULES.includes("cropped by the canvas edge"));
check(
  "the vocabulary lives with the system description instead",
  describeSystemForDesign({ ...SYSTEM, motifs: [] }).includes("cropped by the canvas edge"),
);

// -- Reading the reply ----------------------------------------------------
const reply = `Here you go.
<design>
{"caption":"A caption.","slides":[{"photo":"a quiet room","html":"<div style=\\"display:flex\\"></div>"}]}
</design>`;
const read = extractDesignPayload(reply);
check("the payload is found inside the tags", read.slides.length === 1);
check("the caption comes back", read.caption === "A caption.");
check("the scene comes back", read.slides[0].photo === "a quiet room");
check("the markup comes back", read.slides[0].html.includes("display:flex"));

check(
  "a fenced payload is unwrapped",
  extractDesignPayload('<design>\n```json\n{"caption":"c","slides":[]}\n```\n</design>').caption === "c",
);

function errorFor(text: string): string {
  try {
    extractDesignPayload(text);
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
// The production failure from the archetype build, guarded here from the start:
// an opening tag with no closing tag is a TRUNCATION, and must say so rather
// than surfacing as a JSON parser error.
const truncated = errorFor('<design>\n{"caption":"c","slides":[{"html":"<div style=');
check("a truncated reply is an error", truncated !== "");
check("and says it was cut off", truncated.toLowerCase().includes("cut off"));
check("and says what to change", truncated.toLowerCase().includes("fewer slides"));
check("and never leaks a raw parser message", !truncated.includes("Unexpected token"));
check("a reply with no slides array is an error", errorFor('{"caption":"c"}') !== "");

// -- Checking what came back ----------------------------------------------
const clean = `<div style="display:flex;background:#f2f3ed"><span style="color:#24231f">x</span></div>`;
const good = checkDesigns([{ html: clean, photo: "", photos: [] }], SYSTEM);
check("a clean design has no problems", good.problems.length === 0);
check("and is returned", good.designs.length === 1);

// The first slide carries a photograph whenever photography is available.
const withPhoto = `<div style="display:flex;background:#f2f3ed"><img src="{{PHOTO}}" style="width:1080px;height:600px" /><span style="color:#24231f">x</span></div>`;
const flatCover = checkDesigns([{ html: clean, photo: "", photos: [] }, { html: withPhoto, photo: "", photos: [] }], SYSTEM, undefined, { coverPhoto: true });
check("a flat first slide is sent back when photography is available", flatCover.problems.some((p) => p.startsWith("Slide 1:") && p.includes("no photograph")));
check("only slide 1 is held to it", !flatCover.problems.some((p) => p.startsWith("Slide 2:")));
const photoCover = checkDesigns([{ html: withPhoto, photo: "", photos: [] }, { html: clean, photo: "", photos: [] }], SYSTEM, undefined, { coverPhoto: true });
check("a first slide with {{PHOTO}} passes, and a flat slide 2 is fine", !photoCover.problems.some((p) => p.includes("no photograph")));
check("without photography a flat cover is fine", checkDesigns([{ html: clean, photo: "", photos: [] }], SYSTEM).problems.length === 0);
check("the rule names the first slide and the token", COVER_PHOTO_RULE.includes("Slide 1") && COVER_PHOTO_RULE.includes("{{PHOTO}}"));

const bad = checkDesigns([{ html: `<div style="display:flex;background:#ff00ff"></div>`, photo: "", photos: [] }], SYSTEM);
check("an off-palette design is a problem", bad.problems.length > 0);
check("numbered by slide, so the repair call can name it", bad.problems[0].startsWith("Slide 1:"));
check(
  "and the design is STILL returned -- a violation is shown, never discarded",
  bad.designs.length === 1 && bad.designs[0].violations.length > 0,
);

const noFlex = checkDesigns([{ html: `<div style="background:#f2f3ed">x</div>`, photo: "", photos: [] }], SYSTEM);
check(
  "markup that will not render is caught before it is rendered",
  noFlex.problems.some((p) => p.includes("display:flex")),
);

// The failure a real generation produced: <br> inside a display:flex text
// element put "It's not the oxygen." and "It's the pressure." side by side on
// one line, which then ran off the canvas.
const withBr = checkDesigns(
  [{ html: `<div style="display:flex"><span style="width:786px">a<br/>b</span></div>`, photo: "", photos: [] }],
  SYSTEM,
);
check("a <br> is caught", withBr.problems.some((p) => p.includes("<br>")));
check(
  "and the message explains what it actually does",
  withBr.problems.some((p) => p.includes("side by side")),
);
check("the text-wrap rule is in the prompt", DESIGN_RULES.includes("must NOT set"));
check("and the no-br rule", DESIGN_RULES.includes("NEVER write <br>"));
// Operator feedback on the first real carousel: the open compositions are the
// house look and headings want to be larger, and a comparison reads better
// stacked than as two columns at feed size.
check("headings are pushed to the top of the scale", DESIGN_RULES.includes("SET HEADINGS LARGE"));
check("and ties are broken upwards", DESIGN_RULES.includes("take the larger one"));
check(
  "body copy is protected at mobile-legible size",
  DESIGN_RULES.includes("SET BODY COPY FOR A PHONE SCREEN") &&
    DESIGN_RULES.includes("at least 28px"),
);
check("comparisons stack rather than sitting side by side", DESIGN_RULES.includes("SIDE BY SIDE"));
check("and are not boxed into cards", DESIGN_RULES.includes("shut inside cards"));
check(
  "the main heading is display size, not headline",
  DESIGN_RULES.includes("is DISPLAY size") &&
    DESIGN_RULES.includes("never for the thing the slide is about"),
);
// A real generation asked for a full-bleed photo the tenant does not have; the
// <img> was stripped and the scrim built for it was left as a muddy wash on a
// flat ground. A design that never expected a photograph is coherent.
check(
  "a tenant with no photography is told so, not left to have it stripped",
  NO_PHOTOGRAPHY_RULE.includes("NO PHOTOGRAPHY IS AVAILABLE") &&
    NO_PHOTOGRAPHY_RULE.includes("scrim"),
);
// The seven-slide carousel that prompted this: every light slide filled its
// top two thirds and then stopped, leaving a dead band above the footer. The
// old rule ("Open space is fine") read as a licence for exactly that.
check(
  "quiet space is a band at an edge, not a hole in the middle",
  DESIGN_RULES.includes("ANCHOR THE COMPOSITION") &&
    DESIGN_RULES.includes("band of nothing between the last paragraph and the footer"),
);
check(
  "and the slide is told how to close itself instead",
  DESIGN_RULES.includes("close the slide with something that belongs there"),
);
check(
  "a slide type is used at most once in a set, not merely never twice in a row",
  describeSystemForDesign({
    ...SYSTEM,
    templates: [{ name: "Dossier page", structure: "Light ground." }],
  }).includes("AT MOST ONCE in a set"),
);
// A real generation put "HBOT - 60 minutes - EUR 95" on a closing slide for a
// tenant with no services, no pricing and no business profile. "Never invent a
// statistic" did not cover a price, and a plausible-looking one on a health
// clinic's post brings someone through the door expecting it.
check(
  "inventing a fact is forbidden in the terms that actually get broken",
  DESIGN_RULES.includes("NEVER INVENT A FACT") &&
    DESIGN_RULES.includes("prices") &&
    DESIGN_RULES.includes("session lengths"),
);

const empty = checkDesigns([{ html: "   ", photo: "", photos: [] }], SYSTEM);
check("an empty design is a problem", empty.problems.some((p) => p.includes("no markup")));

// -- Set-level problems ---------------------------------------------------
// A palette with two accents, to exercise both halves.
const TWO_ACCENTS = {
  ...SYSTEM,
  values: [
    ...SYSTEM.values,
    { key: "volt", hex: "#d4f000", role: "accent" as const },
    { key: "azure", hex: "#4a9eff", role: "accent" as const },
  ],
};
{
  const d = describeSystemForDesign(TWO_ACCENTS);
  check("a multi-accent palette is told to commit to one", d.includes("A SET COMMITS TO ONE"));
  check("and names the accents it is choosing between", d.includes("volt, azure"));
  check(
    "a single-accent palette is not told to choose",
    !describeSystemForDesign(SYSTEM).includes("A SET COMMITS TO ONE"),
  );
}

// The same shape twice in one set. Same ground, same sizes, same block count --
// slides 2 and 6 of the real carousel, down to the same kicker.
{
  const shape = (words: string) =>
    `<div style="display:flex;background:#f2f3ed"><span style="font-size:84px;color:#24231f">${words}</span><span style="font-size:28px;color:#24231f">${words} again</span></div>`;
  const repeated = checkSet(
    [
      { html: shape("One"), photo: "", photos: [] },
      { html: `<div style="display:flex;background:#24231f"><span style="font-size:180px;color:#f2f3ed">2</span></div>`, photo: "", photos: [] },
      { html: shape("Two"), photo: "", photos: [] },
    ],
    SYSTEM,
  );
  check("the same composition twice is a set-level problem", repeated.length === 1);
  check("named by slide, so the repair call knows which", repeated[0].includes("Slides 1 and 3"));
  check("and told which one to rebuild", repeated[0].includes("Rebuild slide 3"));

  const varied = checkSet(
    [
      { html: shape("One"), photo: "", photos: [] },
      { html: `<div style="display:flex;background:#24231f"><span style="font-size:180px;color:#f2f3ed">2</span></div>`, photo: "", photos: [] },
    ],
    SYSTEM,
  );
  check("a set that moves between types has no such problem", varied.length === 0);
}

// Two accents on the same set.
{
  const both = checkSet(
    [
      { html: `<div style="display:flex;background:#f2f3ed"><span style="font-size:84px;color:#d4f000">a</span></div>`, photo: "", photos: [] },
      { html: `<div style="display:flex;background:#24231f"><span style="font-size:40px;color:#4a9eff">b</span></div>`, photo: "", photos: [] },
    ],
    TWO_ACCENTS,
  );
  check("two accents in one set is a problem", both.some((p) => p.includes("two accents")));
  check("and both are named with the slides they are on", both.some((p) => p.includes("volt #d4f000") && p.includes("azure #4a9eff")));

  const one = checkSet(
    [
      { html: `<div style="display:flex;background:#f2f3ed"><span style="font-size:84px;color:#d4f000">a</span></div>`, photo: "", photos: [] },
      { html: `<div style="display:flex;background:#24231f"><span style="font-size:40px;color:#d4f000">b</span></div>`, photo: "", photos: [] },
    ],
    TWO_ACCENTS,
  );
  check("one accent used throughout is not", one.length === 0);
}

// Set problems reach the repair call WITHOUT badging an individual slide --
// neither slide is wrong on its own terms, and a warning on one would be a lie.
{
  const same = `<div style="display:flex;background:#f2f3ed"><span style="font-size:84px;color:#24231f">x</span></div>`;
  const r = checkDesigns([{ html: same, photo: "", photos: [] }, { html: same, photo: "", photos: [] }], SYSTEM);
  check("a set problem is in problems", r.problems.some((p) => p.includes("same composition")));
  check("and on no slide's violations", r.designs.every((d) => d.violations.length === 0));
}

// -- The logo's box -------------------------------------------------------
// A real 1080 canvas: the mark sits TOP-LEFT at the 7% margin. A capped
// squarish mark is 119px tall, so the box reaches 195px down the canvas.
{
  const r = logoReserveRule({ left: 76, top: 76, width: 119, height: 119 }, 1080, 1080);
  check("the box is given in exact pixels, not a fraction", r.includes("119px wide and 119px tall"));
  check("with its origin on the canvas", r.includes("x=76, y=76"));
  check("in the top-left corner", r.includes("TOP-LEFT corner"));
  check("and how far it actually reaches", r.includes("reaching 195px across and 195px down"));
  check("text is told where it may go instead", r.includes("BELOW y=217") && r.includes("RIGHT of x=217"));
  check("a full-width rule is told the same", r.includes("belongs below y=217"));
  check("a photograph may still pass under it", r.includes("MAY pass under the box"));
  check("and the model still never draws the mark itself", r.includes("Do not draw a logo, a wordmark or the business name yourself"));

  // A wide mark reserves less height -- the point of computing this from the
  // file rather than stating a fraction.
  const wide = logoReserveRule({ left: 76, top: 76, width: 270, height: 60 }, 1080, 1080);
  check("a wide mark reserves less height", wide.includes("270px wide and 60px tall") && wide.includes("136px down"));

  const none = logoReserveRule(null, 1080, 1080);
  check("with no logo the corner is released", none.includes("NO LOGO IS STAMPED"));
  check("and the model is still told not to draw one", none.includes("Do not draw a logo"));
}

// The rule left DESIGN_RULES when it stopped being a constant -- it is computed
// per tenant now, so a fixed sentence there would contradict it.
check(
  "the old fixed corner sentence is gone from the rules",
  !DESIGN_RULES.includes("KEEP THE TOP-RIGHT CORNER CLEAR"),
);

// Every slide records the photograph it would want, whether or not its own
// design uses one. The bug this pins: the scene was only written for slides
// that actually placed a photo, so "Make a new photo" was dead on four
// slides in five — there was no brief to generate against.
check(
  "every slide is asked for a scene, not just the photographed ones",
  DESIGN_RULES.includes('EVERY slide gets a "photos" field'),
);
check(
  "and is told never to leave it empty",
  DESIGN_RULES.includes("Never leave the list empty."),
);
check(
  "a post with no photography still names the scene it wants",
  NO_PHOTOGRAPHY_RULE.includes('Still fill in "photos" on every slide'),
);
check(
  "but still designs as though none is coming",
  NO_PHOTOGRAPHY_RULE.includes("design as though it will never arrive"),
);

// -- A slide may carry a second photograph ---------------------------------

// Two photographs on one slide. The model could not ask for this before: the
// prompt said "at most once per slide" and substitution put the SAME picture
// everywhere the token appeared, so a comparison slide was impossible to
// express -- which is what an operator hit asking for "infrared on top".
check(
  "the rules teach the indexed form",
  DESIGN_RULES.includes("{{PHOTO:2}}"),
);
check(
  "the rules cap it at two",
  DESIGN_RULES.includes("at most TWO photographs"),
);
check(
  "the rules ask for a scene per photograph",
  DESIGN_RULES.includes('"photos"'),
);

const twoPhotoPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [
    {
      photos: ["an infrared bed, warm light", "a hyperbaric chamber, cool light"],
      html: '<div style="display:flex"><img src="{{PHOTO}}"/><img src="{{PHOTO:2}}"/></div>',
    },
  ],
})}</design>`;
const twoRead = extractDesignPayload(twoPhotoPayload);
check(
  "both scenes survive the parse",
  twoRead.slides[0].photos.length === 2 &&
    twoRead.slides[0].photos[1] === "a hyperbaric chamber, cool light",
);
check(
  "the slot-1 scene is still on `photo` for readers that never learned about slots",
  twoRead.slides[0].photo === "an infrared bed, warm light",
);

const onePhotoPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photo: "a quiet room", html: '<div style="display:flex"><img src="{{PHOTO}}"/></div>' }],
})}</design>`;
const oneRead = extractDesignPayload(onePhotoPayload);
check(
  "a single-scene reply still parses, and becomes a one-entry list",
  oneRead.slides[0].photos.length === 1 && oneRead.slides[0].photos[0] === "a quiet room",
);

// Finding 3: `photos` is positional -- index 0 is slot 1's scene, index 1 is
// slot 2's. `.filter(Boolean)` used to REMOVE a blank entry instead of keeping
// its place, so a reply naming only slot 2 ("", "an infrared bed") silently
// handed slot 2's brief to slot 1. These pin the position, not just the count.
const leadingBlankPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photos: ["", "an infrared bed"], html: "<div/>" }],
})}</design>`;
const leadingBlankRead = extractDesignPayload(leadingBlankPayload);
check(
  "a leading blank scene keeps its position instead of being squeezed out",
  leadingBlankRead.slides[0].photos.length === 2 &&
    leadingBlankRead.slides[0].photos[0] === "" &&
    leadingBlankRead.slides[0].photos[1] === "an infrared bed",
);
check(
  "`photo` reflects the ACTUAL slot-1 entry (blank), not slot 2's scene sliding into it",
  leadingBlankRead.slides[0].photo === "",
);

const nonStringEntryPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photos: [42, "a room"], html: "<div/>" }],
})}</design>`;
const nonStringEntryRead = extractDesignPayload(nonStringEntryPayload);
check(
  "a non-string entry becomes an empty scene at its own position, not dropped",
  nonStringEntryRead.slides[0].photos.length === 2 &&
    nonStringEntryRead.slides[0].photos[0] === "" &&
    nonStringEntryRead.slides[0].photos[1] === "a room",
);

const emptyPhotosPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photos: [], html: "<div/>" }],
})}</design>`;
const emptyPhotosRead = extractDesignPayload(emptyPhotosPayload);
check(
  "an empty photos list stays empty",
  emptyPhotosRead.slides[0].photos.length === 0 && emptyPhotosRead.slides[0].photo === "",
);

const nonArrayPhotosPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photos: "not an array", photo: "a scene", html: "<div/>" }],
})}</design>`;
const nonArrayPhotosRead = extractDesignPayload(nonArrayPhotosPayload);
check(
  "a non-array `photos` falls back to the singular `photo` field",
  nonArrayPhotosRead.slides[0].photos.length === 1 && nonArrayPhotosRead.slides[0].photos[0] === "a scene",
);

const overCapPhotosPayload = `<design>${JSON.stringify({
  caption: "c",
  slides: [{ photos: ["a", "b", "c"], html: "<div/>" }],
})}</design>`;
const overCapPhotosRead = extractDesignPayload(overCapPhotosPayload);
check(
  "photos beyond the slot cap are sliced off, keeping the first entries in order",
  overCapPhotosRead.slides[0].photos.length === 2 &&
    overCapPhotosRead.slides[0].photos[0] === "a" &&
    overCapPhotosRead.slides[0].photos[1] === "b",
);

const threeSlots = checkDesigns(
  [
    {
      html: '<div style="display:flex"><img src="{{PHOTO}}"/><img src="{{PHOTO:2}}"/><img src="{{PHOTO:3}}"/></div>',
      photo: "a",
      photos: ["a", "b", "c"],
    },
  ],
  SYSTEM,
);
check(
  "a third slot is a violation the repair call can act on",
  threeSlots.designs[0].violations.some((v) => /two photographs/i.test(v)),
);

// A single <img> has one "src" attribute. Two slot tokens inside it is
// malformed markup -- fillPhotoSlots (lib/design/photoSlots.ts) deliberately
// leaves such a tag untouched rather than guess which token wins, on the
// stated grounds that the audit rejects it. This is that rejection.
const twoTokensOneImg = checkDesigns(
  [
    {
      html: '<div style="display:flex"><img src="{{PHOTO}}{{PHOTO:2}}"/></div>',
      photo: "a",
      photos: ["a", "b"],
    },
  ],
  SYSTEM,
);
check(
  "two tokens in one <img> is a violation, not a silently broken image",
  twoTokensOneImg.designs[0].violations.some((v) => /single src/i.test(v)),
);

// Finding 1: the audit used to spot this with `r.html.match(/<img\b[^>]*>/gi)`,
// which cannot cross a quoted '>' -- legal HTML like `alt="Before > After"`
// truncated the match before it ever reached the tokens, so this exact
// two-token <img> sailed through undetected and the raw {{PHOTO}} text would
// have reached satori. The audit now shares photoSlots' quote-aware scanner.
const quotedGtTwoTokenImg = checkDesigns(
  [
    {
      html: '<div style="display:flex"><img alt="Before > After" src="{{PHOTO}}{{PHOTO:2}}"/></div>',
      photo: "a",
      photos: ["a", "b"],
    },
  ],
  SYSTEM,
);
check(
  "a two-token <img> is still caught behind a quoted '>' in an earlier attribute",
  quotedGtTwoTokenImg.designs[0].violations.some((v) => /single src/i.test(v)),
);

// A clean two-<img> slide, one token each, is NOT a violation of either new
// rule -- the cap check and the single-<img> check must not fire on the
// shape they exist to allow.
const cleanTwoPhoto = checkDesigns(
  [
    {
      html: '<div style="display:flex"><img src="{{PHOTO}}"/><img src="{{PHOTO:2}}"/></div>',
      photo: "a",
      photos: ["a", "b"],
    },
  ],
  SYSTEM,
);
check(
  "two photographs in two separate <img>s is not a violation",
  !cleanTwoPhoto.designs[0].violations.some((v) => /two photographs|single src/i.test(v)),
);

// -- ...but only when there IS a second photograph -------------------------
//
// The rules teach {{PHOTO:2}} and name a comparison as the reason to reach for
// it, which makes "redesign this as a before-and-after" the likeliest way an
// operator meets the second slot. A redesign holds ONE photograph, and a new
// tenant's library can hold one -- and in both cases the filler hands the same
// choice to both slots, so the slide came back showing one picture twice under
// two headings with nothing reporting an error.
check(
  "a call with one photograph is told so, and told not to write the second token",
  ONE_PHOTOGRAPH_RULE.includes("ONLY ONE PHOTOGRAPH IS AVAILABLE") &&
    ONE_PHOTOGRAPH_RULE.includes("do NOT write {{PHOTO:2}}"),
);
check(
  "and is told what to do instead, rather than only what not to do",
  ONE_PHOTOGRAPH_RULE.includes("carry it with type, ground and rule"),
);
check(
  "and still names the scene, the same as every other photography rule",
  ONE_PHOTOGRAPH_RULE.includes('Still fill in "photos" on every slide'),
);
check(
  "the one-photograph rule never forbids the photograph the call actually has",
  !ONE_PHOTOGRAPH_RULE.includes("Do not write {{PHOTO}}"),
);
// The two rules contradict each other -- one forbids the <img> the other asks
// for -- so which is sent has to be decided in one place.
check("no photographs gets the no-photography rule", photographyRuleFor(0) === NO_PHOTOGRAPHY_RULE);
check("one photograph gets the one-photograph rule", photographyRuleFor(1) === ONE_PHOTOGRAPH_RULE);
check(
  "two or more gets neither -- DESIGN_RULES already caps the slots at two",
  photographyRuleFor(2) === null && photographyRuleFor(9) === null,
);
check(
  "the two rules are never both sent",
  [0, 1, 2, 3].every((n) => {
    const rule = photographyRuleFor(n);
    return rule === null || rule === NO_PHOTOGRAPHY_RULE || rule === ONE_PHOTOGRAPH_RULE;
  }),
);

// ---------------------------------------------------------------------------
// redesignPhotoSlots -- which photograph a REDESIGNED slide puts in each slot.
//
// The operator asked for "a horizontal split screen, infrared on top" as a
// nudge on an existing slide. That is the redesign path, which carried exactly
// one photograph: the prompt therefore forbade {{PHOTO:2}} outright, and even
// had the model written it anyway, both slots would have shown the same
// picture. These pin the supply side of that fix.
// ---------------------------------------------------------------------------
const lib = [1, 2, 3].map((id) => ({ id, path: `/p/${id}.jpg` }));
const own = { id: 7, path: "/p/7.jpg" };
const TWO = '<img src="{{PHOTO}}" /><img src="{{PHOTO:2}}" />';

check(
  "the slide's own photograph keeps slot 1 -- a regenerate changes the composition, not the picture",
  redesignPhotoSlots(TWO, own, [own, ...lib])[0]?.id === 7,
);
check(
  "slot 2 gets a DIFFERENT photograph, which is the whole point of a comparison",
  redesignPhotoSlots(TWO, own, [own, ...lib])[1]?.id === 1,
);
check(
  "a one-slot design is untouched -- exactly one entry, the slide's own photograph",
  (() => {
    const got = redesignPhotoSlots('<img src="{{PHOTO}}" />', own, [own, ...lib]);
    return got.length === 1 && got[0]?.id === 7;
  })(),
);
check(
  "markup using ONLY {{PHOTO:2}} puts the photograph at index 1, where the <img> is",
  (() => {
    const got = redesignPhotoSlots('<img src="{{PHOTO:2}}" />', own, [own, ...lib]);
    return got.length === 2 && got[0] === null && got[1]?.id === 7;
  })(),
);
check(
  "a library of one repeats the slide's own photograph rather than leaving slot 2 a hole",
  (() => {
    const got = redesignPhotoSlots(TWO, own, [own]);
    return got[0]?.id === 7 && got[1]?.id === 7;
  })(),
);
check(
  "no photograph of its own -- slot 1 takes the library's first and slot 2 the next",
  (() => {
    const got = redesignPhotoSlots(TWO, null, lib);
    return got[0]?.id === 1 && got[1]?.id === 2;
  })(),
);
check(
  "a slot past the cap is left unassigned, matching the audit that called it unfillable",
  (() => {
    const got = redesignPhotoSlots(
      '<img src="{{PHOTO}}" /><img src="{{PHOTO:2}}" /><img src="{{PHOTO:3}}" />',
      own,
      [own, ...lib],
    );
    return got.length === 2;
  })(),
);
check(
  "a flat design asks for nothing",
  redesignPhotoSlots("<div>no photograph</div>", own, [own, ...lib]).length === 0,
);

// The rule that replaces a hope with a technique. "Nothing may overlap text"
// was already stated and could not be followed: the model chooses a block's
// "top" before the renderer has wrapped the block above it. A real slide came
// back reading "Radiant warmth, nothing enclosing you" with "you" sitting
// across its own body copy. See lib/design/layoutBoxes.
check(
  "the rules teach stacking text in one flex column rather than a top per block",
  DESIGN_RULES.includes("STACK TEXT IN A CONTAINER") &&
    DESIGN_RULES.includes("display:flex;flex-direction:column") &&
    DESIGN_RULES.includes("Do NOT give each block its own \"top\""),
);
check(
  "and say WHY -- a model told only the rule reverts to hand-placing on the next slide",
  DESIGN_RULES.includes("cannot know how many lines a heading wraps to"),
);

// The no-fabrication rule used to enumerate NUMBERS -- prices, session
// lengths, opening times, statistics -- and closed with "if a NUMBER is not in
// the business context". A physical claim about the equipment fell outside it
// entirely, so a post described a clinic's infrared BED as "open, no seal"
// purely to sharpen a contrast with the hyperbaric chamber. Nothing in that
// account's brief, therapies or marketing brain says anything of the kind, and
// the bed is not open. Worse than a wrong price, which someone notices.
check(
  "the rules forbid inventing what the equipment IS, not only what it costs",
  DESIGN_RULES.includes("AND IT COVERS THE EQUIPMENT") &&
    DESIGN_RULES.includes("how it encloses or does not enclose someone"),
);
check(
  "and say what to do instead of inventing a contrast",
  DESIGN_RULES.includes("make it from what you DO know"),
);

// The register the operator rejected: "A full-body infrared bed for twelve
// minutes, supporting circulation and easing tension -- the warmth builds
// slowly while the room stays quiet around you." That sentence is the brief
// working as written ("describe the experience over asserting an effect",
// "the room is quiet and the writing should be too"), which leaves atmosphere
// as the only thing left to write about once effects are off the table. The
// rule below separates concrete experience, which is worth the space, from
// mood, which is what copy reaches for when it has run out of facts.
check(
  "the rules demand every sentence carry something actionable or checkable",
  DESIGN_RULES.includes("SAY THE THING") &&
    DESIGN_RULES.includes("act on, check or picture exactly"),
);
check(
  "with the rejected sentence named, so the line is not read as a ban on detail",
  DESIGN_RULES.includes("the warmth builds slowly while the room stays quiet around you"),
);
check(
  "and concrete experience explicitly protected",
  DESIGN_RULES.includes("NOT a ban on describing the experience") &&
    DESIGN_RULES.includes("fully clothed, for twelve minutes"),
);
check(
  "the way out is a real detail or a shorter slide, not a vaguer sentence",
  DESIGN_RULES.includes("fetch a real detail from the business context or cut the sentence"),
);

// The post that prompted this: "HBOT or infrared — how to actually decide
// between them", five slides, zero education on either. Every slide described
// the room -- "you lie down, the chamber closes, sixty minutes" -- and slide 4
// reduced the whole comparison to "Which stillness do you want?". A reader
// finished knowing what an hour looks like and nothing about what either
// therapy is. Note that "SAY THE THING" does NOT catch this: "sixty minutes,
// fully enclosed" is concrete. Concrete and uninformative are different
// failures and need different rules.
check(
  "a post has to leave the reader knowing something new",
  DESIGN_RULES.includes("TEACH SOMETHING") &&
    DESIGN_RULES.includes("did not know when they started"),
);
check(
  "with the room-description failure named, since it reads as concrete",
  DESIGN_RULES.includes("Describing a room is not teaching"),
);
check(
  "mechanism is licensed explicitly, and separated from a health claim",
  DESIGN_RULES.includes("EXPLAIN THE MECHANISM") &&
    DESIGN_RULES.includes("is not a health claim") &&
    DESIGN_RULES.includes("this will fix your fatigue"),
);
check(
  "a comparison must carry the actual difference",
  DESIGN_RULES.includes("A COMPARISON POST OWES THE READER THE DIFFERENCE") &&
    DESIGN_RULES.includes("is not a comparison, it is a way of avoiding one"),
);
check(
  "and there is a way out when the facts are not there",
  DESIGN_RULES.includes("write about one of them properly instead"),
);

// TEACH SOMETHING with no size attached to it cost a real generation. Five
// slides had always come to about 6,600 characters of markup in total, ~1,300
// each. The first run after the teach rules landed produced roughly 34,000
// OUTPUT TOKENS -- seventeen times that -- blew through the 32,000 ceiling,
// failed with "ran out of room", and charged 50c for nothing. "Teach" without
// a bound reads as "write an essay", and the canvas has not changed size.
check(
  "the rules say how much actually fits on a slide",
  DESIGN_RULES.includes("HOW MUCH FITS ON ONE SLIDE") &&
    DESIGN_RULES.includes("1,000-1,800 characters"),
);
check(
  "and tie it to the teach rule directly, which is what ran away",
  DESIGN_RULES.includes("TEACHING SOMETHING DOES NOT MEAN WRITING MORE"),
);
check(
  "with somewhere for the overflow to go instead of onto the slide",
  DESIGN_RULES.includes("it is the next slide, or a different post"),
);
// The budget has to sit with the rule it bounds, or the two are read apart.
check(
  "the budget is stated before the mechanism rule it bounds",
  DESIGN_RULES.indexOf("HOW MUCH FITS ON ONE SLIDE") <
    DESIGN_RULES.indexOf("EXPLAIN THE MECHANISM"),
);

check("scenes must show the post's own subject, not equipment on its own", DESIGN_RULES.includes("THIS post's own") && DESIGN_RULES.includes("an empty barbell") && DESIGN_RULES.includes("No two slides in the same post share a scene"));
console.log(`\ndesignPost.parse: ${passed} checks passed`);

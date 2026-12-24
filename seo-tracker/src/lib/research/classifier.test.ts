import assert from "node:assert/strict";
import { classifyKeyword, hasWrongLocationDrift } from "./classifier";

const ctx = {
  location: "Clonmel, Ireland",
  seeds: ["cafe", "restaurant", "deli"],
  ownBusinessNames: ["Niamhs Restaurant & Delicatessen"],
  rivalNames: [
    "Bodega cafe",
    "The Junction Cafe",
    "Galileo Cafe",
    "Town House Deli",
  ],
};

// Rival brands spotted in autocomplete are separated as branded_rival
const bodega = classifyKeyword("bodega cafe clonmel menu", ctx);
assert.equal(bodega.isBrandedRival, true);
assert.equal(bodega.intent, "branded_rival");

const junction = classifyKeyword("junction cafe clonmel", ctx);
assert.equal(junction.isBrandedRival, true);

const chain = classifyKeyword("dunnes cafe clonmel", ctx);
assert.equal(chain.isBrandedRival, true);

// Own brand is NOT marked as a rival
const own = classifyKeyword("niamh's restaurant clonmel menu", ctx);
assert.equal(own.isBrandedRival, false);
assert.equal(own.intent, "transactional");

// Non-branded commercial, transactional, and informational classification
assert.equal(classifyKeyword("best cafe clonmel", ctx).intent, "local_commercial");
assert.equal(classifyKeyword("cafe clonmel open now", ctx).intent, "transactional");
assert.equal(classifyKeyword("deli catering clonmel", ctx).intent, "transactional");
assert.equal(classifyKeyword("where to get brunch in clonmel", ctx).intent, "informational");

// Town prefix drift detection (Clonmellon != Clonmel)
assert.equal(hasWrongLocationDrift("cafe clonmellon", "Clonmel, Ireland"), true);
assert.equal(hasWrongLocationDrift("cafe clonmel", "Clonmel, Ireland"), false);

console.log("classifier.test.ts passed");

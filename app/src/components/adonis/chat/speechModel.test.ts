// Run: npm test -- src/components/adonis/chat/speechModel.test.ts
import assert from "node:assert/strict";

import { cleanTextForSpeech } from "./speechModel";

const sample = `### Today's Brief

- **Jacqui Dowling** has 1 session left on [her profile](https://app.adonisagent.ie/clients/5).
- Check https://www.adonisagent.ie/adonis for details.

\`\`\`json
{"ignored": true}
\`\`\`

<followups>
Book her Friday slot
Show no-shows
</followups>`;

const spoken = cleanTextForSpeech(sample);
assert.ok(spoken.includes("Today's Brief"));
assert.ok(spoken.includes("Jacqui Dowling has 1 session left on her profile."));
assert.ok(!spoken.includes("https://"), "strips raw URLs");
assert.ok(!spoken.includes("ignored"), "strips fenced code blocks");
assert.ok(!spoken.includes("Book her Friday slot"), "strips followups block");
assert.ok(!spoken.includes("**"), "strips markdown markers");

assert.equal(cleanTextForSpeech(""), "");
assert.equal(cleanTextForSpeech(null), "");

console.log("speechModel.test.ts: all checks passed.");

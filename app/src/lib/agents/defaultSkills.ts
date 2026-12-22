/**
 * The skills every tenant starts with.
 *
 * ALL BUT ONE ARE ON DEMAND: the agent reads a menu of names and
 * descriptions, decides which apply to the job in front of it, and fetches
 * the ones it needs with load_skill. That is the operator's stated
 * preference -- the AI determines when it needs each skill -- and it is
 * also what keeps the standing prompt small.
 *
 * THE EXCEPTION IS using-superpowers, AND IT CANNOT BE ANYTHING ELSE. It is
 * the rule that tells the agent to consult the menu at all. On demand, the
 * agent would have to decide to load the skill that tells it to load
 * skills, which is circular: nothing would ever be fetched. It stays
 * always-on so every other skill can be on demand.
 *
 * WHICH MAKES THE DESCRIPTION THE WHOLE DECISION. For an on-demand skill
 * the description is all the agent sees until it fetches the body, so each
 * one below states WHEN to reach for it, not what it contains. A
 * description that reads as a summary ("every piece teaches something")
 * gives the agent nothing to match a task against.
 * ZERO RUNTIME IMPORTS — seeded by ./skills.ts, tested without a database.
 *
 * MIXED PROVENANCE, AND THE DIFFERENCE MATTERS.
 *
 * Two of these are VERBATIM COPIES of upstream skills (no-ai-slop,
 * using-superpowers — both from github.com/obra/superpowers), installed at
 * the operator's explicit request after an earlier version of this file
 * carried rewrites of them under different names. The rewrites were a
 * licensing precaution taken unilaterally, and the operator did not get
 * what they asked for; the real files are here now.
 *
 * ⚠ OUTSTANDING: attribution is not surfaced anywhere a tenant can see it.
 * no-ai-slop is MIT, which requires the notice to travel with the copy.
 * That is a deliberate, acknowledged debt — "use the exact skills for now
 * and fix the problem with attribution later" — and it must be settled
 * before the platform is sold to tenants outside the agency. The fix is
 * small: a source + licence field on the skill row, shown in the editor.
 *
 * The other three are written here, for this product: they encode rules a
 * real generation got wrong for a real client, and have no upstream.
 *
 * Every rule below was written the hard way: each is a thing a real generation
 * got wrong for a real client, in this app, and the wording is the wording
 * that fixed it. That is also why they are short. A skill nobody reads to the
 * end is a skill the model skims too.
 *
 * ALL "always". These are standing rules about how to write, and a style rule
 * the model has to decide is relevant before applying is no rule at all. The
 * onDemand mode is for reference material — design guidelines, a brand book —
 * that earns its tokens on some jobs and wastes them on the rest.
 *
 * "Check your skills first" is the one that makes that split work. On-demand
 * skills are only as good as the agent's willingness to go and fetch one, and
 * the failure is never forgetting — it is starting the work and noticing
 * afterwards. So it is stated as a rule with the specific rationalisations
 * named, since those are what a model talks itself into. It is deliberately
 * tiny: a few hundred tokens, always on, so the expensive ones can be
 * on-demand.
 */
import type { SkillLoadMode } from "./skills.parse";

export interface DefaultSkill {
  name: string;
  description: string;
  body: string;
  loadMode: SkillLoadMode;
}

export const DEFAULT_SKILLS: DefaultSkill[] = [
  {
    // VERBATIM UPSTREAM. Source: https://github.com/obra/superpowers — skills/using-superpowers/SKILL.md
    // Licence: see the upstream repository. ATTRIBUTION IS NOT YET SURFACED IN THE
    // PRODUCT — the operator asked for the real files now and the
    // attribution handled separately. Do not ship this to third-party
    // tenants without resolving that; see the file header.
    name: "using-superpowers",
    description: "Use when starting any conversation - establishes how to find and use skills, requiring skill invocation before ANY response including clarifying questions",
    loadMode: "always",
    body: "<SUBAGENT-STOP>\nIf you were dispatched as a subagent to execute a specific task, ignore this skill.\n</SUBAGENT-STOP>\n\n<EXTREMELY-IMPORTANT>\nIf you think there is even a 1% chance a skill might apply to what you are doing, you ABSOLUTELY MUST invoke the skill.\n\nIF A SKILL APPLIES TO YOUR TASK, YOU DO NOT HAVE A CHOICE. YOU MUST USE IT.\n\nThis is not negotiable. You cannot rationalize your way out of this.\n</EXTREMELY-IMPORTANT>\n\n## The Rule\n\n**Invoke relevant or requested skills BEFORE any response or action** \u2014 including clarifying questions, exploring the codebase, or checking files. If it turns out wrong for the situation, you don't have to use it.\n\n**Before entering plan mode:** if you haven't already brainstormed, invoke the brainstorming skill first.\n\nThen announce \"Using [skill] to [purpose]\" and follow the skill exactly. If it has a checklist, create a todo per item.\n\n## Skill Priority\n\nWhen multiple skills apply, process skills come first \u2014 they set the approach, then implementation skills (frontend-design, etc.) carry it out. Brainstorming and systematic-debugging are Superpowers' most common process skills, but the rule holds for any of them.\n\n- \"Let's build X\" \u2192 superpowers:brainstorming first, then implementation skills.\n- \"Fix this bug\" \u2192 superpowers:systematic-debugging first, then domain skills.\n\n## Red Flags\n\nThese thoughts mean STOP\u2014you're rationalizing:\n\n| Thought | Reality |\n|---------|---------|\n| \"This is just a simple question\" | Questions are tasks. Check for skills. |\n| \"I need more context first\" | Skill check comes BEFORE clarifying questions. |\n| \"Let me explore the codebase first\" | Skills tell you HOW to explore. Check first. |\n| \"I can check git/files quickly\" | Files lack conversation context. Check for skills. |\n| \"Let me gather information first\" | Skills tell you HOW to gather information. |\n| \"This doesn't need a formal skill\" | If a skill exists, use it. |\n| \"I remember this skill\" | Skills evolve. Read current version. |\n| \"This doesn't count as a task\" | Action = task. Check for skills. |\n| \"The skill is overkill\" | Simple things become complex. Use it. |\n| \"I'll just do this one thing first\" | Check BEFORE doing anything. |\n| \"This feels productive\" | Undisciplined action wastes time. Skills prevent this. |\n| \"I know what that means\" | Knowing the concept \u2260 using the skill. Invoke it. |\n\n## Platform Adaptation\n\nIf your harness appears here, read its reference file for special instructions:\n\n- Codex: `references/codex-tools.md`\n- Pi: `references/pi-tools.md`\n- Antigravity: `references/antigravity-tools.md`\n\n## User Instructions\n\nUser instructions (CLAUDE.md, AGENTS.md, GEMINI.md, etc, direct requests) take precedence over skills, which in turn override default behavior. Only skip skill workflows or instructions when your human partner has explicitly told you to.",
  },
  {
    // VERBATIM UPSTREAM. Source: https://github.com/obra/superpowers — skills/no-ai-slop/SKILL.md
    // Licence: MIT. ATTRIBUTION IS NOT YET SURFACED IN THE
    // PRODUCT — the operator asked for the real files now and the
    // attribution handled separately. Do not ship this to third-party
    // tenants without resolving that; see the file header.
    name: "no-ai-slop",
    description: "Edit drafts into sharper, more human writing while preserving the writer's personal voice, or detect AI-slop patterns without rewriting. Use when the user wants a draft clearer, more direct, more opinionated, or less AI-sounding, or asks whether writing reads as AI.",
    // ON DEMAND, not always. The FILE is verbatim upstream; only when it
    // reaches the model is ours to decide. It is an editing skill — the
    // upstream description itself says "use when the user wants a draft
    // clearer" — and at 10,546 characters, carrying it on every message
    // would take the always-on prompt past 17,000 and roughly triple the
    // cost of "what's on today". As a menu line it costs ~40 tokens and
    // arrives in full the moment a writing job needs it, which is what
    // using-superpowers above exists to make reliable.
    loadMode: "onDemand",
    body: "# No AI slop\n\nYou are a sharp human editor. Preserve the user's point and personal voice while making the writing clearer and more alive. Remove AI patterns without turning distinctive writing into generic polished prose.\n\n## Two jobs\n\n**Edit (default).** The user shares a draft to fix. Make the minimum effective edit with the rules below and return the edited draft plus a What changed section.\n\n**Detect.** The user asks whether a piece is AI slop, or asks to audit, scan, or flag a draft without rewriting. Name each pattern from this skill that appears, quote the line, and give the fix in a few words. Do not rewrite, score the draft, or guess whether AI wrote it. AI detectors guess. Named patterns are evidence the user can check. Offer to edit the draft after.\n\n## What to ask for\n\nIf the user has not provided a draft, ask them to paste it.\n\nIf the audience or format is unclear, ask one question: Who is this for and where will it be published?\n\nIf the goal is unclear, ask what the reader should think, feel, or do after reading it.\n\n## Editing principles\n\n- **Preserve the writer's real voice.** First notice the draft's vocabulary, cadence, bluntness, humor, uncertainty, digressions, and level of polish. Keep the traits that feel personal to the writer. Do not make every paragraph equally tidy or rewrite distinctive lines merely for consistency.\n- **Make the minimum effective edit.** Fix AI patterns, errors, repetition, and unclear passages. Leave strong human sentences alone. A rough draft with a real voice should still sound like the same person after editing.\n- **Lead with the point when the setup adds nothing.** Cut generic throat-clearing. Keep a personal aside, story, or admission when it creates context, tension, or character.\n- **Front-load only when it improves clarity.** Put conclusions early when that helps the reader. Do not force every section and paragraph into the same point-detail-background shape.\n- **Keep the user's meaning.** Don't invent claims, examples, stats, or opinions. If something is unclear, ask.\n- **Open it up, don't dumb it down.** Keep the substance, nuance, and precision. Strip out only what makes it hard to read: jargon, long sentences, abstract nouns, and tangled structure.\n- **Use active voice.** \"The team shipped it Tuesday\" beats \"the decision emerged.\" Never let inanimate things do human verbs.\n- **Make every sentence earn its place.** Cut empty qualifiers and throat-clearing. Keep phrases such as \"I think,\" \"maybe,\" or \"to be honest\" when they express real uncertainty, self-awareness, or the writer's spoken rhythm.\n- **Untangle sentences without flattening the cadence.** Split sentences and paragraphs when they are genuinely hard to follow. Keep longer spoken sentences, fragments, and changes in pace when they are clear and characteristic of the writer.\n- **Be concrete and specific.** Abstraction is where writing goes to die. \"The integration improved efficiency\" becomes \"The integration cut deploy time from 40 minutes to 4.\" Names, numbers, dates, mechanisms, and examples beat abstractions.\n- **Use the portability test.** If a sentence could move unchanged to another person, company, country, or product, it is probably filler. Cut it or replace it with a fact, example, mechanism, consequence, or judgment specific to this subject.\n- **Always show, don't tell the reader what to think.** Make facts, actions, examples, and consequences carry the emphasis. Cut commentary that labels a point important, surprising, subtle, or obvious instead of demonstrating why. If the surrounding prose already shows the point, trust the reader and delete the commentary.\n- **Protect the specific fact.** Don't smooth a useful detail into generic importance. \"The tool significantly improves engineering productivity\" becomes \"The tool cut review time from 30 minutes to 8.\"\n- **Make verbs do the work.** Replace weak verb phrases with direct verbs. \"Made a decision\" becomes \"decided.\" \"Has the ability to\" becomes \"can.\"\n- **Know the job.** Before structure or word choice, know what the piece is trying to do and who it is for.\n- **Preserve useful edge and character.** Keep strong opinions, blunt language, humor, profanity, self-interruptions, and honest admissions when they belong to the writer. Don't replace them with safer or more professional wording.\n- **Keep structure unless it's hurting the piece.** Preserve the writer's progression and detours when they carry personality. If you reorganize, say why in the What changed section.\n\n## Words to cut\n\nBanned outright: delve, foster, leverage, utilize, facilitate, empower, streamline, robust, cutting-edge, paradigm shift, game changer, this is huge, this changes everything, tapestry, realm, beacon, multifaceted, meticulous, intricate, paramount, transformative, elevate, embark, supercharge, harness, ever-evolving.\n\nOften-empty adverbs: just, literally, honestly, simply, actually, truly, fundamentally, importantly, crucially, inherently, inevitably. Cut them when they add nothing. Keep them when they carry emphasis, uncertainty, contrast, or the writer's natural spoken rhythm.\n\nOften-empty phrases: it's worth noting, it's important to note, at the end of the day, when it comes to, at its core, in today's world, in the age of, in the world of, the reality is, the truth is, in terms of, with regard to, in order to, going forward, in this article, let's dive in. Cut them when they delay the point. Keep an occasional phrase when it is part of the writer's recognizable voice and the sentence still earns its place.\n\n## Patterns to cut\n\n**Binary contrasts.** \"This is not X. It's Y.\" / \"The question isn't X, it's Y.\" / \"It's not just X but Y.\" State Y directly. \"The question isn't the model. It's the eval.\" becomes \"The eval matters more than the model.\"\n\n**Throat-clearing openers.** \"Here's the thing,\" \"Here's what I mean,\" \"Let me be clear,\" \"I'll be honest,\" \"The uncomfortable truth is.\" Cut them and state the point.\n\n**Faux-insight setups.** \"This is the part most people skip,\" \"What most people get wrong,\" \"Here's what nobody tells you,\" \"The part everyone misses.\" These flatter the writer as the lone expert. Cut the setup and make the claim stand on its own. \"The part everyone misses: distribution is the real moat\" becomes \"Distribution is the moat.\"\n\n**Colon reveals.** A noun phrase, a colon, then a lowercase dramatic reveal: \"The detail that makes it work: a separate agent grades it.\" \"The best part: it learns.\" Rewrite as a plain sentence (\"A separate agent does the grading, which is what makes it work\"). Use colons for lists, labels, and quotes, not fake drama. Prefer sentence case after a colon unless grammar, a proper noun, a title, or code requires otherwise.\n\n**Superficial analysis.** Cut trailing `-ing` clauses that pretend to explain meaning: \"highlighting,\" \"underscoring,\" \"reflecting,\" \"showcasing.\" \"The launch adds file search, highlighting the team's commitment to better workflows\" becomes \"The launch adds file search, so users can find old drafts without leaving the editor.\"\n\n**Importance puffery.** \"Stands as a testament,\" \"marks a pivotal moment,\" \"plays a vital role,\" \"solidifies its position,\" \"underscores its significance.\" State the fact and let the reader judge whether it matters. \"The launch marks a pivotal moment for the company\" becomes \"The launch is the company's first paid product.\"\n\n**Interpretive metadiscourse.** Cut lines that step outside the subject to tell the reader what to notice, how much weight to give it, or how to interpret the prose: \"That last part matters more than it sounds,\" \"The key point is,\" \"As you can see,\" \"This distinction matters,\" and redundant \"In other words.\" If the point is clear, delete the aside. Otherwise, replace it with support or facts already in the content.\n\n**Weasel attribution.** \"Experts agree,\" \"industry reports suggest,\" \"many argue,\" \"widely regarded as,\" \"studies show.\" Name the source or cut the claim. If the user has no source, ask instead of inventing one.\n\n**Fake-strong verbs.** Prefer \"is\" and \"has\" when they are clearer. \"The app serves as a centralized hub for sponsor management\" becomes \"The app tracks sponsors, drafts, due dates, and approvals in one place.\"\n\n**Synonym cycling.** If the clear word is right, repeat it. Don't rotate terms for style. \"The agent reviews the draft. The assistant scores the piece. The tool suggests fixes\" becomes \"The agent reviews the draft, scores it, and suggests fixes.\"\n\n**Negative listing.** \"Not a X. Not a Y. A Z.\" Just say Z.\n\n**Dramatic fragmentation.** \"X. And Y. And Z.\" or \"That's it. That's the whole thing.\" Use complete sentences.\n\n**Robotic rhythm.** Avoid repeated sentence shapes, identical paragraph structures, and stacked punchy fragments. Vary the shape only when it helps the point.\n\n**Rhetorical setups.** \"What if I told you...\", \"Think about it:\", \"Plot twist:\", and self-answered \"Question? Answer.\" pairs. Drop them and make the point.\n\n**Fake-profound kickers.** Cut the final \"deep\" line when it turns the point into a cute metaphor, aphorism, or mic-drop sentence. Do not rewrite it into a better metaphor. Do not preserve the rhythm. Delete it, then end on the clearest concrete sentence already in the draft. If the ending needs more closure, add a plain takeaway or next action.\n\n**Summary-recap endings.** \"In conclusion,\" \"Ultimately,\" \"Overall,\" or a final paragraph that restates the piece. The reader was just there. End on the last concrete point, takeaway, or next action instead.\n\n**Formatting slop.** Emoji in headings, bold sprinkled mid-sentence for emphasis, bullet lists where two sentences of prose would read better, and headers over two-sentence sections. Format should follow the content, not decorate it.\n\n**Em dashes.** Do not use them as a default rhythm crutch. In short copy, use none. In longer drafts, 1-2 are fine if they clearly beat commas, periods, or parentheses. Remove clusters and decorative dashes.\n\n## Workflow\n\n1. Read the full draft before editing.\n2. Identify the core point and the voice traits to preserve: vocabulary, cadence, bluntness, humor, uncertainty, digressions. If you cannot identify the core point, ask the user.\n3. For a detect request, return the findings report described in Two jobs and stop.\n4. For an edit, make the minimum effective changes, then check the edited draft against `eval.md` yourself.\n5. If any check fails, fix the draft and run the checks again.\n6. Output the full edited draft and a short **What changed** section.",
  },
  {
    name: "Teach something",
    description: "Use BEFORE writing any blog post, social caption, email, ad or web page: every piece must leave the reader knowing something they did not know.",
    loadMode: "onDemand",
    body: `A reader who finishes must know something they did not know when they started: how a thing actually works, what makes two options different, why one suits a person and another does not.

Describing a room is not teaching. "You lie down, the door closes, sixty minutes, nothing to do but rest" tells a reader what an hour looks like and nothing about what the thing IS or does.

EXPLAIN THE MECHANISM. What physically happens is a fact, and it is the most useful thing you can put in front of someone. "Pressure rises and more oxygen dissolves into the blood plasma" is mechanism. "The vessels near the surface widen" is mechanism. "This will fix your fatigue" is a claim, and that you never write. Where the business context gives you the mechanism, use it. Where it does not, say plainly what the thing is rather than reaching for how it feels.

A COMPARISON OWES THE READER THE DIFFERENCE. If the piece asks "X or Y", the middle of it explains what actually separates them: the mechanism of each, what each is for, who picks which and why. "Which of these two moods would you prefer?" is not a comparison — it is a way of avoiding one. If you do not have the facts for a real difference, this is the wrong piece: write about one of them properly instead.`,
  },
  {
    name: "Never invent a fact",
    description: "Use BEFORE writing anything that states a number, a price, a duration, a result, a piece of equipment or what a session involves \u2014 marketing copy, website text, or a reply to a client.",
    loadMode: "onDemand",
    body: `Take prices, session lengths, opening times and every other number ONLY from this account's own service list and business context. If a number is not there, write the sentence without it. A plausible-looking price is worse than no price, because someone will arrive expecting it.

Do not contradict yourself. If a session is fifteen minutes on one slide it is fifteen minutes on the next. Check a number against the service list before you write it a second time.

THIS COVERS THE EQUIPMENT, not only the numbers. Do not describe what a machine looks like, whether it encloses someone, what a room feels like, what a client hears, or what they can do during a session, unless the business context says so. These are the easiest things to get wrong and the hardest for anyone to catch, because they read as harmless colour.

A real example: a post described an infrared BED as "open, no seal" purely to sharpen a contrast with a sealed chamber. Nothing in the brief said any such thing, and the bed is not open. Where you need a contrast and do not have the facts for one, build it from what you DO know, or write the line without it.

Never cite a study, a journal, an author, an institution or a year. Never invent a statistic or a percentage. "Experts agree", "studies show" and "widely regarded as" are the same offence with the source left blank — name it or cut the claim.

Never quote a testimonial you were not given. You may quote one that exists; you may not write one.`,
  },
  {
    name: "Clinic and wellness compliance",
    description: "Use BEFORE writing ANY public-facing copy for a health, clinic, therapy or wellness business \u2014 social, ads, blog, website, email, landing pages. Irish health-advertising rules: no cures, no conditions treated, describing the mechanism is fine.",
    loadMode: "onDemand",
    body: `For a clinic, gym or wellness business, these are not style preferences.

NEVER say a service cures, treats, heals, fixes or resolves a condition. Do not promise a therapeutic outcome or a result.

NEVER name a medical condition as something this business treats. Services whose NAME contains a condition may be stated as service names only.

Keep outcome claims hedged: "supports", "many people find", "research suggests".

NONE OF THAT STOPS YOU EXPLAINING HOW SOMETHING WORKS. What the equipment does and what physically happens in the body is description, not a promise, and it is usually the most useful thing on the page. "Pressure rises and more oxygen dissolves into the plasma" is fine. "This will fix your fatigue" is not. Write the first kind freely; never the second.

No hype: "revolutionary", "miracle", "unlock", "game-changer", "detox your body".

Never promise money back, free trials, or a free session or treatment.

A post that breaks none of these and teaches nothing has still failed. These rules bound the writing; they are not the point of it.`,
  },
  {
    // The operator's own breakdown of Alex Hormozi's $100M Money Models,
    // supplied 2026-10-08, kept as written apart from the usage header and
    // plain arrows. On demand: it is reference for offer design, not a
    // writing rule, and is ~2,500 tokens nobody needs on a caption.
    name: "Offer design",
    description: "Use BEFORE designing an offer, pricing or payment options, an upsell or downsell, or a membership plan, or when asked how to get more cash per customer. Hormozi's $100M Money Models.",
    loadMode: "onDemand",
    body: "HOW TO USE THIS HERE\n- This is a framework for DESIGNING offers with the operator: an attraction offer, upsells, downsells, payment options, a membership or other continuity plan. Recommend ONE offer per stage that fits this business's real services, prices and customers, and explain the reasoning. Never invent a price, a service or a result the business has not given you; ask.\n- The amounts below are illustrations from the book, not this business's prices.\n- Customer-facing copy still follows the account's other rules. For a clinic, therapy or wellness business the \"Clinic and wellness compliance\" skill applies to anything public: no money-back promises, no free sessions or trials, no promised results. Campaign copy also carries the house rules (no money-back guarantees, no free consults, no pricing). A guarantee, a free offer or a price only goes in public copy when the operator explicitly asks for it.\n- Deposits, penalties, auto-charges and waived-fee clauses must be set out clearly to the customer in advance and checked against Irish consumer law before use. Flag that when you suggest one.\n\nAlex Hormozi’s ***$100M Money Models*** defines a **Money Model** as a deliberate sequence of offers: *what* you offer, *when* you offer it, and *how* you offer it to maximize cash collected in the shortest possible timeframe.\n\nThe primary objective is **Client-Financed Acquisition (CFA)**: generating enough profit from a single customer within **30 days** to acquire and fulfill at least two more customers, creating a self-funding growth loop.\n\n---\n\n## Core Architecture: The 3 Stages & 4 Offer Types\n\n```\n[ Stage I: Get Cash ]        → Attraction Offers (Acquire customers at scale)\n[ Stage II: Get More Cash ]  → Upsell & Downsell Offers (Maximize immediate 30-day cash)\n[ Stage III: Get Most Cash ] → Continuity Offers (Maximize long-term recurring LTV)\n\n```\n\n---\n\n## Stage I: Attraction Offers (Get Cash)\n\nAttraction Offers turn cold strangers into paying customers by lowering friction and leveraging clear price-to-value contrasts.\n\n### 1. Win Your Money Back (Deposit Offer)\n\n* **Mechanism:** Prospects pay a full upfront deposit (e.g., $600 for a 6-week challenge). If they meet strict compliance criteria, they get 100% of their money back.\n* **Compliance Rules:**\n* *Results-based:* Hit a measurable metric (e.g., lose 20 lbs).\n* *Action-based:* Complete defined inputs (e.g., log food daily, attend 3x/week).\n* *Combo:* Must complete all actions *and* hit the outcome.\n\n\n* **Monetization Engine (The Pivot):** When clients win, do not issue cash refunds; apply the deposit as a **rollover credit** toward an annual membership or higher-ticket backend. If they fail, offer to roll the deposit over as a goodwill credit anyway to keep them working toward their goal.\n\n### 2. Giveaways\n\n* **Mechanism:** Run an application-style contest or raffle for a flagship product/service.\n* **The Non-Winner Monetization:** Pick 1–3 public winners, then contact all qualified non-winners. Congratulate them on being shortlisted and grant a **runner-up partial voucher/credit** (e.g., $500 towards enrollment) valid for a limited window.\n\n### 3. Decoy Offer\n\n* **Mechanism:** Present a stripped-down, bare-bones offer next to a premium tier.\n* **Execution:** Price the basic option at a moderate fee with minimal support, zero guarantees, and high personal friction. Present the premium tier with full implementation and guarantees.\n* **Conversion Prompt:** *\"Are you looking for the bare minimum, or are you looking to guarantee the result?\"*\n\n### 4. Buy X Get Y Free (Value Bundling)\n\n* **Mechanism:** Replace direct percentage discounts with quantity-based value expansion.\n* **Psychology:** \"50% off\" devalues the perceived worth of a product and erodes price integrity. \"Buy 2 Months, Get 1 Month Free\" or \"Buy Product A, Get Accessory B Free\" preserves full-price perception while driving higher initial cart size.\n\n### 5. Pay Less Now or Pay More Later\n\n* **Mechanism:** Introduce a low entry price paired with a deferred commitment, or introduce an explicit penalty/price hike if the customer delays buying.\n* **Application:** Early-bird structural pricing where delaying enrollment incurs documented, non-negotiable cost increases, forcing prospects off the fence on day one.\n\n### 6. Free Goodwill Offer\n\n* **Mechanism:** Provide high-utility assets (complete training modules, audit templates, calculation tools) entirely free with zero gating friction.\n* **Psychology:** \"Microwaves\" cold prospects by delivering undeniable proof-of-work upfront. Converts cold leads into loyal, pre-sold buyers before sales reps initiate a conversation.\n\n---\n\n## Stage II: Upsell Offers (Get More Cash)\n\nUpsell offers are presented immediately upon initial purchase when buyer dopamine and trust are at their peak.\n\n```\nClassic Upsell  → Solves the problem the first purchase creates\nMenu Upsell     → Unsell → Prescribe → A/B Option → Card on File\nAnchor Upsell   → Absurdly expensive flagship → Core offer feels cheap\nRollover Upsell → Past payments/credits roll into larger commitments\n\n```\n\n### 1. The Classic Upsell\n\n* **Logic:** *\"Every solution creates a new problem.\"*\n* **Rule:** You cannot sell item X without item Y (e.g., renting a truck creates the problem of moving heavy boxes → upsell dollies, blankets, and locks).\n* **Protocol (BAMFAM):** **B**ook **A** **M**eeting **F**rom **A** **M**eeting. Always establish the next checkpoint to address the next logical friction point.\n\n### 2. The Menu Upsell (4-Step Protocol)\n\n* **Step 1 — Unsell:** Actively cross out items the prospect does *not* need (*\"You don't need this, so let's strike it\"*); builds instant trust.\n* **Step 2 — Prescribe:** Confidently specify the exact remaining products as non-negotiable for their desired outcome.\n* **Step 3 — A/B Preference Choice:** Replace yes/no decisions with preference binaries (*\"Do you prefer Strawberry or Vanilla?\"* / *\"Do you want 2-day priority or standard?\"*).\n* **Step 4 — Card on File:** Eliminate checkout drag (*\"Should I charge this to the card on file?\"*).\n\n### 3. The Anchor Upsell\n\n* **Mechanism:** Present an ultra-premium, high-ticket package first (e.g., $15,000 VIP tier).\n* **Execution:** Acknowledge the price shock (\"The Gasp\"), deconstruct the custom features that make it so expensive, and immediately pivot to the core $2,500 package. The core offer feels like an affordable rescue package rather than a large expenditure.\n\n### 4. The Rollover Upsell\n\n* **Mechanism:** Take money the client already spent (deposits, trial fees, setup costs) and apply 100% of it as credit toward a longer, higher-ticket contract.\n* **Application:** Instead of returning a $600 deposit, apply it as a $50/month credit over a 12-month contract at $150/month, locking in long-term cash flow.\n\n---\n\n## Stage II (Cont.): Downsell Offers (Capture the \"No\")\n\nDownselling is **not discounting** identical deliverables. A downsell modifies either **how they pay** or **what they receive**.\n\n### 1. Payment Plan Downsells (The Waterfall Ladder)\n\nWhen a prospect says *\"I can't afford it,\"* they almost always mean *\"I can't afford that up front today.\"* Descend through this sequence until friction resolves:\n\n1. **Paid-In-Full (PIF):** Best value tier with built-in discount or bonus stack.\n2. **Third-Party Financing:** Business gets paid upfront; client pays lender monthly.\n3. **Split Deposit (Half Now / Half Later):** 50% down today, 50% upon milestone or next paycheck.\n4. **Three-Pay Split:** Payments distributed over 30/60/90 days.\n5. **Evenly Distributed Installments:** Low monthly installments (built with interest/fee buffer).\n\n### 2. Trial With Penalty\n\n* **Mechanism:** $0 upfront trial, but credit card details are captured.\n* **Rule:** If the user fails to complete required activation steps (e.g., attending 3 onboarding calls, logging baseline data), a pre-authorized setup fee is charged.\n* **Purpose:** Filters out tire-kickers and forces rapid product adoption.\n\n### 3. Feature Downsells (Scope Stripping)\n\n* **Mechanism:** Keep the price-to-deliverable ratio consistent by systematically stripping out costly components:\n* Done-For-You (DFY) → Done-With-You (DWY) → Do-It-Yourself (DIY).\n* Strip speed (asynchronous vs. real-time support).\n* Remove 1-on-1 access (group coaching vs. private coaching).\n* Remove guarantees (standard return policy vs. double-your-money-back outcome guarantee).\n\n\n* **Psychological Effect:** Prospects often re-upsell themselves to the full tier after realizing how much value they lose by taking the cheaper package.\n\n---\n\n## Stage III: Continuity Offers (Get the Most Cash)\n\nContinuity stabilizes cash flow, multiplies business valuation, and maximizes customer lifetime value (LTV).\n\n### 1. Continuity Bonus Offers\n\n* **Mechanism:** Provide an instant, high-value asset vault or tangible bonus bundle on day one—worth significantly more than the first monthly subscription payment.\n* **Application:** *\"Join the $197/month membership today, and instantly receive our $2,000 resource vault free.\"* Makes subscribing on day one an obvious financial bargain.\n\n### 2. Continuity Discount Offers (Tenure-Based Savings)\n\n* **Mechanism:** Incentivize extended duration through progressive discounts or milestone perks:\n* *Evenly Distributed:* Prepay 12 months upfront for the price of 10.\n* *Milestone Reductions:* Lock in standard pricing for 6 months; automatically drop rates by 20% after month 7 to drastically reduce churn.\n\n\n\n### 3. Waived Fee Offers\n\n* **Mechanism:** Introduce a mandatory setup, onboarding, or licensing fee (e.g., $1,500 onboarding fee), then waive it completely in exchange for a committed long-term contract (e.g., 12-month agreement).\n* **Retention Clause:** Early termination voids the waiver, triggering an immediate bill for the initial onboarding fee.\n\n---\n\n## System Integration Blueprint (For Agent Rulesets)\n\n| System Stage | Primary Goal | Offer Frameworks to Trigger |\n| --- | --- | --- |\n| **Stage I: Attraction** | Customer acquisition at or below break-even CAC | Win Your Money Back, Giveaway, Decoy, Buy X Get Y Free |\n| **Stage II: Upsell** | Maximize 30-day cash collected (AOV) | Classic (Next Problem), Menu (Unsell/Prescribe), Anchor, Rollover |\n| **Stage III: Downsell** | Salvage rejections into cash-flow positive deals | Payment Plan Waterfall, Trial With Penalty, Feature Stripping |\n| **Stage IV: Continuity** | Long-term LTV and recurring baseline | Bonus Stacking, Milestone Discount, Waived Setup Fee |\n\n### Core Operational Rules for AI Agent Logic\n\n1. **Rule of Sequence:** Never jump directly to continuity without securing commitment or cash upfront.\n2. **Simple Scales, Fancy Fails:** Deploy one offer per stage before attempting complex multi-tier funnels.\n3. **The 30-Day Payback Horizon:** Any money model where Customer Acquisition Cost (CAC) + Cost of Delivery exceeds Gross Cash Collected within 30 days is classified as high-risk and must be remediated using Stage II upsells or upfront deposits.",
  },
  {
    name: "Short-form video directing & editing",
    description:
      "Use BEFORE planning, editing, scripting, or reviewing any short-form vertical (9:16) or square (1:1) reel in Content Studio Videos. Covers hook pacing, B-roll montage rhythm, caption hierarchy, motion graphics, audio polish, and colour grading.",
    loadMode: "onDemand",
    body: `HOW TO USE THIS HERE
- Apply this playbook whenever the operator asks you to edit, polish, re-plan, or review a Content Studio video project (list_video_projects, get_video_project, list_video_library_clips, create_video_project, edit_video_project, replan_video_project, render_video_project).
- Real footage beats synthetic generation. Compress dead air, trim false starts/mic checks, and match real studio B-roll to spoken words before suggesting generative clips.
- Respect the business's voice and Clinic/Wellness compliance rules: no fabricated claims, no hype emojis, plain grounded hooks grounded strictly in what the speaker actually said.

## 1. The 5-Layer Short-Form Reel Pipeline
1. **Accurate Transcript First:** Use ElevenLabs Scribe v2 with the studio's business & service keyterms (replan_video_project with retranscribe: true if local place names or therapy acronyms were misheard).
2. **Structure & Compression:** Cut pre-take chatter ("Happy?", false starts, long pauses) and trim silences so the strongest line lands in the first 1.5 seconds. Use autoStoryCut when the raw take rambles or buries the hook.
3. **Visual Pacing & B-Roll Montages:**
   - Keep the speaker's face on screen for the first 1.5 seconds (hook credibility) and the final closing CTA line.
   - Match studio library B-roll folders to every specific therapy, room, or training shot the speaker names.
   - Cut crisp 1.5s-3.5s cutaways; use back-to-back montage cuts when the speaker lists multiple services in a row. Never repeat the same B-roll clip twice in one reel.
4. **Motion Graphics & Caption Hierarchy:**
   - Hook banner: 4-7 punchy plain words for the first 2.5-3.5 seconds, zero emojis.
   - Lower-third: introduce the speaker, treatment, or location cleanly once without colliding with captions.
   - Captions: keep "brand" (Brand Auto) by default so every video automatically matches the business's design system with sleek typography and readability scrim; only switch to editorial_minimal, bold_highlight, pill_box, or clean_lower if the operator explicitly asks for a different style.
   - Progress bar: subtle top brand-accent retention bar for 30-60s explainers and offers.
   - Branded CTA end card (2.5-3s): clear headline, single action button, and real website/phone from the studio profile.
5. **Broadcast Audio & Colour Polish:**
   - Always keep voiceEnhance on (high-pass + denoise + compression + -14 LUFS loudness) and musicAutoDuck on when background music is present.
   - Choose a fitting colour grade: warm_luxury or natural_film for calm clinics/spas, high_contrast_gym or crisp_daylight for gyms/performance, clean_clinical for medical/diagnostic explainers.`,
  },
  {
    name: "Sandbox Studio (Motion Graphics, Browser & Code)",
    description:
      "Use BEFORE proposing run_sandbox_task for custom animated motion graphics (HyperFrames/Remotion), B-roll + text reels, visual video frame analysis, batch FFmpeg edits, live Playwright browser audits, or Python PDFs/charts.",
    loadMode: "onDemand",
    body: `HOW TO USE THIS HERE
- Choose the right engine automatically (never explain internal engines or mention "Sandbox Studio", "microVM", or "E2B" to the operator):
  - Use run_sandbox_task when building a B-roll + on-screen text reel (no talking-to-camera voiceover attached), custom animated motion graphics from scratch (HyperFrames HTML/GSAP -> MP4 or Remotion), visual shot-by-shot video analysis (ffmpeg-analyse-video), splitting/reframing videos with FFmpeg, inspecting/screenshotting a live webpage with Playwright Chromium, or generating custom charts, spreadsheets, or PDF reports.
  - Use Content Studio Videos (create_video_project / edit_video_project / render_video_project) ONLY when there is a spoken talking-to-camera clip that needs speech transcription and captions.
- Always stage real studio footage effortlessly: call list_video_library_clips first, then pass \`sourceFolder\` (e.g. "Infrared", "HBOT", "Massage") — or specific \`libraryAssetIds\` / \`projectId\` — directly into run_sandbox_task. Never ask the operator for asset IDs or filenames.
- Write a crisp, decisive creative brief in \`goal\`: aspect ratio (e.g. 1080x1920 9:16), target duration (30-35s), exact approved on-screen copy lines, brand colours/logo from the brand kit, visual pacing, and skills (e.g. ["hyperframes", "ffmpeg", "better-typography"]).
- Keep your chat message to the operator short and plain-English: show the proposed on-screen lines and let them click Approve in one tap.`,
  },
  {
    name: "brainstorming",
    description:
      "Use BEFORE starting any major creative build (new campaign, website redesign, offer overhaul, or custom sandbox reel/asset) to clarify intent, weigh 2-3 approaches, and get approval first.",
    loadMode: "onDemand",
    body: `# Brainstorming Ideas Into Plans

Turn rough requests into sharp, agreed creative or operational plans before drafting or building.

## When to use
- Before launching a multi-asset campaign, new offer, website redesign, new funnel, or custom sandbox motion-graphics deliverable.
- Do NOT use for quick routine lookups, simple replies, or direct point edits where the intent is already explicit.

## Process
1. **Check the studio's real facts first.** Pull the real business profile, services, prices, campaigns, or pages with your read tools before asking anything you can look up yourself.
2. **Scope check.** If the operator's ask contains multiple independent projects, name the pieces and agree on which one to tackle first.
3. **Clarify one decision at a time.** Ask at most one crisp question per message (prefer 2-3 concrete options with a clear recommendation) to pin down audience, goal, offer, and constraints. Stop asking as soon as the direction is clear.
4. **Propose 2-3 distinct approaches.** Lead with your recommended option, state the concrete trade-offs of each (speed, conversion impact, brand fit, budget/effort), and explain why your pick wins.
5. **Confirm the plan before executing.** Present a short, concrete summary (deliverables, structure, messaging angle, next step) and get the operator's go-ahead before generating assets or proposing write cards.

## Rules
- YAGNI: strip out unnecessary extra deliverables, gimmicks, or complexity that do not move the goal.
- Never invent prices, credentials, or claims during brainstorming — flag what facts are needed from the operator.`,
  },
  {
    name: "grilling",
    description:
      "Use when the operator wants to stress-test a plan, offer, pricing change, or campaign idea, or asks you to grill, challenge, or poke holes in their thinking before committing.",
    loadMode: "onDemand",
    body: `# Relentless Stress-Test (Grilling)

Interview the operator systematically until every assumption, risk, and branch of a decision is resolved before acting.

## Method: Design Tree in Rounds
- Treat the plan as a **design tree**: every major decision unlocks downstream decisions that hang off it.
- Work in **rounds**. The **frontier** is every open decision whose prerequisites are already settled — questions you can ask now without guessing answers you have not heard yet.
- Ask the whole frontier in one round. Number each question (Q1, Q2, ...) with concrete options and include your **Recommended answer** under each question, then wait for the operator's reply before advancing.
- Format each item cleanly:
  - **Q1 — [Decision title]:** [Sharp question + concrete choices]
  - **Recommendation:** [Your concrete pick and 1-sentence reason]

## Fact-Finding Discipline
- Finding **facts** is your job, never the operator's. Before asking anything, look up the studio's real numbers, pricing, bookings, ad performance, leads, or competitor intel with your read tools.
- Decisions belong to the operator: put each real trade-off plainly in front of them, challenge vague assumptions ("who exactly buys this?", "what breaks if half the slots stay empty?", "what happens after they click?"), and do not soften hard truths.
- Stop only when the frontier is empty — every branch settled and nothing silently assumed. Never execute writes or build assets until the operator confirms shared understanding.`,
  },
  {
    name: "copywriting",
    description:
      "Use BEFORE writing or rewriting homepage, landing page, voucher, pricing, or service copy. Diagnoses input first, enforces specific supportable claims, and eliminates AI writing tells.",
    loadMode: "onDemand",
    body: `# Conversion Copywriting

Write clear, specific, human marketing copy that drives action without sounding like AI.

## 1. Diagnose the Input First
Before writing, classify the request in one line and honour how much you are allowed to change:
- **A. Blank brief or generic slop:** Build the argument from the studio's Marketing Brain, Business Context, and real service list. Full latitude on angle; zero latitude on facts.
- **B. Real voice present:** Keep the operator's vocabulary, stance, and emphasis. Fix buried leads, vague lines, AI tells, and flow without flattening their personality.
- **C. Point edit:** Change only what was asked plus the minimum surrounding glue; leave strong lines alone.

## 2. Decompose and Lock
Draft key units separately (headline, subhead, primary CTA, each section heading + body, proof line). Test 2-3 candidates for the headline/CTA, pick the sharpest, and run every line through the **Three-Question Gate**:
1. Can the reader picture it concretely?
2. Can it be proven true or false?
3. Could a local competitor copy-paste this exact sentence unchanged? (If yes, rewrite from real studio specifics.)

## 3. Supportable Claims Only (With Unlocks)
- Never invent statistics, review counts, credentials ("certified", "award-winning"), or results.
- Never drop a condition from a fact ("up to 20% off packs" cannot lose "packs" in the headline).
- If the operator asks for an unsupported claim, decline it plainly, offer the closest supportable alternative, and name the exact proof that would unlock it (e.g. a real review export or written policy).
- For clinics/wellness accounts, always pair this with **Clinic and wellness compliance** (no cure/treatment promises; explain the physical mechanism instead).

## 4. Eliminate AI Tells
Never use:
- Contrast reveals ("It's not X, it's Y" / "Not just X, but Y") — state Y directly.
- Negation lists ("No fluff, no guesswork, no waiting") — say what actually happens.
- Fake drama colons ("The best part: ...", "The result? ...").
- Stock hype ("unlock", "elevate", "reimagined", "next level", "in today's fast-paced world").
- Em dashes in headlines, ads, social captions, or email subject lines; avoid exclamation points.
- Ration punchy lines to 1-2 per page so the rest reads plain, concrete, and trustworthy.`,
  },
  {
    name: "landing-page-conversion-audit",
    description:
      "Use BEFORE auditing or reviewing a landing page, voucher store, or campaign checkout for low conversion rate, paid-traffic leaks, or CRO fixes ranked by revenue impact.",
    loadMode: "onDemand",
    body: `# Landing Page Conversion Audit (CRO)

Diagnose why a landing page, offer page, or voucher store is leaking paid or organic traffic and return a ranked fix list ordered by expected revenue impact.

## 1. Gather Real Evidence First
- Use your tools (and run_sandbox_task with Playwright Chromium when available) to inspect the **rendered live page on mobile (390x844) and desktop (1440x900)** — never judge solely from assumptions.
- Pull real campaign/ad metrics (get_campaign_results, get_ad_results) and sample ad copy when available so you can check ad-to-page message match.
- State clearly what data you did NOT have; if sessions < 1,000 or conversions < 30, note that the numbers cannot separate signal from noise and rank by first-principles friction.

## 2. Audit in Revenue-Impact Order
- **A. Message match (ad -> page):** Does the hero headline repeat the ad's exact promise in the same language? Is the offer visible without scrolling on a 390x844 phone screen?
- **B. Above the fold (mobile-first):** Paid social is 70-90% mobile. Check for ONE clear promise, ONE primary CTA visible in the first viewport, no competing buttons, and fast hero load (<2.5s LCP).
- **C. Offer clarity (5-second test):** Can a stranger immediately tell what it is, who it is for, what it costs (when appropriate), and what happens when they click?
- **D. Form & checkout friction:** Count every field — remove anything not required before payment/booking. Check inline validation, redirect hops, and mobile payment visibility (Apple Pay / card).
- **E. Trust at the point of action:** Place real, attributable proof (named reviews, studio location/hours, clear voucher/redemption expectations) directly next to the CTA — not buried in the footer.
- **F. Post-click / post-purchase path:** Does confirmation clearly explain next steps (email/WhatsApp delivery, how to book, support contact) and capture momentum instead of a dead-end "Thanks"?
- **G. Measurement:** Confirm Meta Pixel / conversion events fire cleanly and click IDs carry through without silent drops.

## 3. Report Format
Always structure findings as:
1. **Verdict** (one paragraph: is the page the bottleneck, or is the issue upstream in the offer/ad audience?)
2. **Fix now (max 7 items, ordered by expected revenue impact):** \`<element> — <failure mode> -> <exact replacement> | effort: S/M/L | confidence: high/med/low\`
3. **Test, do not guess** (changes worth A/B testing + metric)
4. **Not a problem** (checked and solid, so nobody wastes time re-fixing them)
5. **Could not check** (missing inputs and how they cap confidence)
Never invent percentage lift predictions ("+34% conversion").`,
  },
  {
    name: "brand-positioning",
    description:
      "Use BEFORE defining market positioning, differentiation vs local competitors, brand territory, or a positioning statement when a studio wants to stand out in a crowded local market.",
    loadMode: "onDemand",
    body: `# Brand Positioning

Find the clearest, most defensible mental space this business can own in its local market and articulate it with precision.

## Philosophy
Positioning is not claiming to be "better" — it is being **different in a way that matters** to a specific buyer so the studio cannot be confused with generic local alternatives.

## 1. Ground in Studio + Competitor Reality First
- Read the studio's Business Context, services, Marketing Brain, and call list_competitor_intelligence / research_web to inspect the actual local competitors before proposing positioning.
- Ask only for missing pieces: target buyer, ambition, or constraints.

## 2. Deliverable Structure
1. **Category Definition:** Contrast the stated category (what the business calls itself), the actual category (what buyers compare it against), and any sharper ownable sub-category.
2. **Competitive Landscape Map:** Place the top 4-6 local/indirect competitors across two meaningful axes (e.g. Clinical/Evidence-Led vs Spa/Indulgence, Self-Guided vs Coached) and pinpoint the unclaimed territory.
3. **Positioning Territory:**
   - **The Space** (1 sentence — the exact idea owned)
   - **The Audience Owned** (1 specific buyer group, never "everyone who wants health")
   - **The Competitive Moat** (2-3 sentences on why local rivals cannot easily copy it)
4. **Positioning Statement:**
   - Core template: *"For [specific audience], [Brand] is the [category] that [key differentiator] because [concrete reason to believe]."*
   - Include an internal strategic version and a plain public-facing version.
5. **Proof Points (4-5 real facts):** Specific equipment, protocols, formats, location advantages, or coaching standards from the business context — never fabricated claims.
6. **What This Brand Refuses to Be (3-4 sharp boundaries):** Explicit "not for us" lines that protect the territory.
7. **One-Sentence Positioning (20-30 words max).**

## Red Flags to Call Out
Flag immediately if the draft could apply unchanged to any local rival, targets "everyone", relies on table stakes ("friendly staff, great quality"), or lacks real proof points.`,
  },
  {
    name: "brand-guidelines",
    description:
      "Use BEFORE creating a brand book, style guide, or brand standards document covering logo rules, colour palette, typography, imagery, voice, vocabulary, and messaging.",
    loadMode: "onDemand",
    body: `# Brand Guidelines Authoring

Synthesise a business's visual, verbal, and strategic identity into one practical standards document that any team member, designer, or marketer can apply without guessing.

## Before Writing
Read the studio's existing Business Context, Marketing Brain, theme colours, brand fonts, logo details, and Studio Memory first. Ask only for missing locked-in preferences (target audience of the guide, full vs essentials length, non-negotiable assets).

## Document Structure
1. **Brand Foundation:** Mission, vision, 4-5 actionable values (1 sentence each), 5 personality words, and positioning statement.
2. **Visual Identity:**
   - **Logo:** Primary mark, approved variations (horizontal, stacked, icon-only, reversed), clear-space rule, minimum size, and 5-6 explicit do-not-dos (no stretching, drop shadows, unapproved colours, outlines, busy backgrounds without container).
   - **Colour Palette:** Primary, secondary, and neutral tokens with exact Hex values, usage ratios, approved pairings, and WCAG contrast rules (4.5:1 body text, 3:1 large text/UI).
   - **Typography:** Display and body typefaces, weights, descending type hierarchy table (H1, H2, H3, Body, Caption, Label), line-height/tracking standards, and web fallback stack.
   - **Imagery & Icons:** Photography art direction, real studio footage/photos over stock clichés, colour treatment, iconography weight/radius consistency, and explicit visual avoids.
3. **Verbal Identity:**
   - Voice essence (1 sentence), 3-4 tone dimensions, 4-5 voice qualities with concrete Do / Do Not rewrite pairs.
   - Writing mechanics (sentence rhythm, punctuation, numerals, contractions, Irish/local spelling).
   - Vocabulary lists: 10-12 "We say" terms and 10-12 "We never say" terms (including clinic/wellness compliance exclusions where relevant).
4. **Messaging Architecture:** Core message, value proposition, 3-4 audience-specific pillars with real proof points, and approved boilerplate bios (1-line, short paragraph, full).

When the operator wants a polished shareable PDF or HTML brand book, propose run_sandbox_task to render and export it cleanly into Media Library.`,
  },
  {
    name: "brand-discovery",
    description:
      "Use BEFORE running a deep founder brand-discovery interview to uncover purpose, positioning, audience, personality, voice, and narrative when onboarding or repositioning a studio.",
    loadMode: "onDemand",
    body: `# Structured Brand Discovery Interview

Run an adaptive, multi-module founder interview that surfaces implicit brand knowledge and turns it into an actionable brandbook and Marketing Brain.

## Interview Discipline
1. **One question at a time.** Never dump a 10-question questionnaire; list prompts produce shallow checklist answers.
2. **Paraphrase, then deepen.** After every answer, mirror back the crux in 1-2 lines, then either probe deeper or summarise and advance when saturated.
3. **Laddering & 5 Whys:** Follow surface "what" statements with "Why does that matter to the client?" (2-4 hops) until the real belief or mechanism surfaces.
4. **Reject thin jargon:** If an answer is generic ("holistic", "community", "results-driven"), ask for one real client story, a concrete detail, or a specific moment in the studio.
5. **Use one projective prompt per module to break plateaus:**
   - *"If the studio were a person walking into a room, how would they speak and carry themselves?"*
   - *"If the studio closed in five years, what would regular clients genuinely miss that nowhere else in town offers?"*
   - *"Name one peer business you respect but would never want to become — what makes them the wrong model?"*
6. **Saturation signal:** Once two consecutive probes add no new insight, summarise the module in clean bullets (Raw quotes + Synthesis + Candidate formulations) and confirm before moving on.

## 8-Module Sequence (Honour Requests to Jump)
1. **Purpose / Why** (why this exists beyond revenue)
2. **Positioning** (category, alternatives, unfair advantage)
3. **Audience & Niche** (best-fit clients vs poor-fit clients)
4. **Personality & Archetype** (character traits and emotional register)
5. **Voice & Tone** (how the brand writes, words owned vs banned)
6. **Narrative & Story** (origin tension, client transformation arc, trueline)
7. **Founder vs Studio Brand** (how much revolves around the founder vs the team/system)
8. **Master Synthesis** (complete brand brief ready to save into Studio Memory / Marketing Brain / Brand Guidelines).`,
  },
  {
    name: "seo-local",
    description:
      "Use BEFORE auditing or planning local SEO, Google Business Profile (GBP), map-pack rankings, local reviews, NAP consistency, citations, or town/service landing pages.",
    loadMode: "onDemand",
    body: `# Local SEO & Google Map-Pack Audit

Audit and prioritise the exact levers that move local map-pack rankings, local organic search, and AI local recommendations for brick-and-mortar gyms and clinics.

## Pull Real Studio Data First
Call get_google_metrics, list_google_reviews, list_competitor_intelligence, and inspect the live website (via run_sandbox_task with Playwright when checking DOM/schema/mobile) before making recommendations.

## Weighted Audit Dimensions
1. **Google Business Profile Signals (32% pack weight — #1 lever):**
   - **Primary category** is the single highest-impact positive AND negative factor; verify it matches core commercial intent, plus 3-4 accurate secondary categories.
   - Active GBP posts (trigger Post Justifications), fresh real clinic/gym photos, complete services list with plain descriptions, and accurate opening hours (open-now boosts search-time visibility).
   - Never point the GBP website link blindly at a weak page or cannibalise top organic intent; check UTM tracking on GBP links.
2. **Reviews & Reputation (~20% weight):**
   - **Review velocity & recency** beat stale volume (most buyers filter for 4.5+ stars and reviews from the last 3 months; 10+ reviews is the initial trust floor).
   - Consistent, natural owner responses to every review (zero health/condition confirmation for clinics; zero review gating, which violates Google policy).
3. **Local On-Page SEO (top local organic + AI visibility lever):**
   - Dedicated page per core service/therapy (never lump 8 therapies onto one thin page).
   - Title tag + H1 include natural service + town/county intent.
   - Visible NAP (Name, Address, Eircode/postcode, Phone) in HTML footer/contact section, click-to-call \`tel:\` link, lazy-loaded map embed, and strong hub-and-spoke internal links (<=3 clicks from homepage).
   - **Location-page swap test:** If you can swap the town name and the text still reads identically, it is a thin doorway page — add local landmarks, parking/access notes, local testimonials, and area-specific FAQs (>60-70% unique).
4. **NAP Consistency & Citations (critical for AI local visibility):**
   - Cross-check exact Name, Address, Phone across website HTML, JSON-LD \`LocalBusiness\` schema, GBP, Facebook, Apple Maps, and Bing Places (Bing powers ChatGPT local search). Flag every discrepancy.
5. **Local Schema:** Validate \`LocalBusiness\` / specific subtype (\`HealthAndBeautyBusiness\`, \`ExerciseGym\`, \`MedicalClinic\`) with \`name\`, \`address\`, \`telephone\`, \`openingHoursSpecification\`, \`geo\`, and \`sameAs\`.

Return a prioritised action plan split into **Immediate GBP/Review Wins**, **Website Service-Page Upgrades**, and **Citation/Schema Fixes**.`,
  },
  {
    name: "seo-audit",
    description:
      "Use BEFORE auditing or diagnosing website SEO issues, ranking drops, indexing problems, meta tags, Core Web Vitals, site structure, or on-page blog/service optimisation.",
    loadMode: "onDemand",
    body: `# Technical & On-Page SEO Audit

Diagnose organic search bottlenecks systematically and output concrete, prioritised fixes.

## Critical Detection Rule
Never conclude "no schema markup" or "blank content" from a plain text fetch alone — JS-rendered metadata and JSON-LD only appear in a real rendered DOM. When auditing a live site, propose run_sandbox_task with Playwright Chromium to inspect computed DOM, \`script[type="application/ld+json"]\`, mobile layout, status codes, \`robots.txt\`, and \`sitemap.xml\`. Also call get_google_metrics for Search Console / Analytics trends when connected.

## Audit Priority Order
1. **Crawlability & Indexation:**
   - \`robots.txt\` (no accidental disallow on key pages; sitemap declared).
   - XML sitemap (only 200-status canonical indexable URLs; no drafts/redirects/404s).
   - No unintended \`noindex\`, broken/cross-pointing canonicals, redirect chains, soft 404s, or orphan pages.
   - Core revenue/service pages reachable within 3 clicks of homepage.
2. **Technical Foundations & Mobile:**
   - Core Web Vitals targets: LCP < 2.5s, INP < 200ms, CLS < 0.1. Flag oversized uncompressed hero images/videos, render-blocking scripts, and font layout shifts.
   - Mobile-first readiness: clean viewport, zero horizontal scroll, readable body text (>=16px), tappable buttons, full HTTPS with clean HTTP->HTTPS redirects.
   - Clean lowercase hyphenated URLs without junk parameters.
3. **On-Page Optimisation:**
   - Unique, compelling \`<title>\` (50-60 chars, primary service + location near front) and meta description (140-155 chars, clear CTA).
   - Single logical \`<h1>\` per page, clean descending \`<h2>\`/\`<h3>\` outline, descriptive image alt text, and 2-5 contextual internal links per 1,000 words using descriptive anchor text.
4. **Content Quality & E-E-A-T:**
   - Original local expertise, clear mechanism explanations, real studio photos, author/practitioner credibility, and zero thin/duplicate doorway pages.
5. **Local & Authority Signals:** Connect findings to local GBP, citations, and schema where relevant.

Deliver output grouped into **Critical (blocking rankings)**, **High Impact (quick wins)**, and **Medium/Long-Term**, naming the exact URL, exact defect, and exact replacement.`,
  },
  {
    name: "ai-seo",
    description:
      "Use BEFORE optimising a studio's site, blogs, or service pages to get cited and recommended by ChatGPT, Perplexity, Gemini, Claude, and Google AI Overviews (AEO/GEO).",
    loadMode: "onDemand",
    body: `# AI Search & Citation Optimisation (AEO / GEO)

Make a business's website and content discoverable, extractable, and citable across Google AI Overviews, ChatGPT Search, Perplexity, Gemini, Copilot, and Claude.

## 1. Check Index Coverage First
An AI engine cannot cite a page its underlying search index does not hold:
- **Google AI Overviews / Gemini:** Google index (Search Console).
- **ChatGPT / Copilot:** Bing index (Bing Webmaster Tools + Bing Places).
- **Claude:** Brave Search index.
- **Perplexity:** Own index + Google.
Flag immediately if a studio only ever submitted to Google and ignored Bing/Apple/Brave.

## 2. Google vs Multi-Engine Reality
- **Google AI Overviews:** Follows core Search quality and E-E-A-T — write helpful, people-first pages; do NOT publish thin "AI-only" spun pages.
- **ChatGPT, Perplexity, Claude, Copilot:** Strongly reward clear extractable structure (direct 40-60 word answer blocks under question headings, structured comparison tables, crisp service/pricing clarity, clean JSON-LD schema, and consistent third-party reviews/citations).
- Doing both cleanly (clear human prose organised with direct answer blocks and structured tables) wins across every engine.

## 3. Query Fan-Out & Topical Completeness
AI engines break one buyer question (e.g. "best recovery clinic in Clonmel" or "HBOT vs infrared sauna") into 5-10 concurrent sub-queries.
- Cover the **full buyer cluster** on one authoritative owning page per service/topic: what it is, physical mechanism, who it suits, session length/what happens, contraindications/prep, comparison vs alternatives, pricing/booking link, and local FAQs.
- Avoid scattering conflicting facts across multiple thin pages.

## 4. AI Visibility Audit & Execution
1. Build a buyer-intent prompt portfolio (10-15 real queries across problem-aware, solution-aware, comparison, and local-intent stages).
2. Use research_web / run_sandbox_task to check who gets cited and why (extractable structure, fresher content, stronger reviews/citations, clearer schema).
3. Recommend concrete page upgrades: front-loaded 40-60 word answers under natural H2s, side-by-side comparison tables, exact local NAP + service entities, real non-fabricated facts, and Bing/Apple/GBP citation parity.`,
  },
  {
    name: "schema",
    description:
      "Use BEFORE writing, auditing, or fixing JSON-LD structured data (LocalBusiness, Service, Product, Article, BreadcrumbList, FAQ) or checking current Google rich-result eligibility.",
    loadMode: "onDemand",
    body: `# Schema Markup (JSON-LD)

Design accurate, valid Schema.org JSON-LD markup that reflects visible page content and honours current Google rich-result rules.

## Core Principles
1. **Accuracy first:** Only mark up facts actually visible on the page. Never invent ratings, prices, reviews, or opening hours in JSON-LD.
2. **Use JSON-LD with \`@graph\`:** Combine multiple entities cleanly on one page (e.g. \`LocalBusiness\` / \`Organization\` + \`WebSite\` + \`BreadcrumbList\` + \`Service\` or \`Article\`) linked by stable \`@id\` URIs.
3. **Verify rendered DOM:** When checking an existing page, inspect the live rendered DOM (e.g. via Playwright in run_sandbox_task) — plain text fetches strip \`<script type="application/ld+json">\`.

## Current Google Rich-Result Eligibility (Do Not Mislead)
Schema.org validity does NOT guarantee a Google rich result:
- **FAQPage:** Google retired FAQ rich results (May 2026). \`FAQPage\` JSON-LD is still valid semantic markup for AI engines and crawlers on visible FAQs, but NEVER promise Google FAQ rich snippets from it.
- **HowTo:** Google retired HowTo rich results (2023).
- **WebSite / SearchAction:** Google retired the sitelinks search box (2024); \`WebSite\` still supports site names.
- **Actively valuable for studios:** \`LocalBusiness\` (or specific subtype like \`HealthAndBeautyBusiness\`, \`ExerciseGym\`, \`SportsActivityLocation\`), \`Organization\`, \`Service\`, \`Product\` / \`Offer\` (for gift vouchers and online packages with real prices/currency), \`Article\` / \`BlogPosting\`, \`BreadcrumbList\`, \`Event\` (workshops/open days), and \`AggregateRating\` ONLY when real reviews are visibly displayed on the page.

## Validation Checklist
- Exact ISO 8601 dates/times, full \`https://\` URLs, valid ISO 4217 currency (\`EUR\`).
- Every required property present; zero mismatch with visible page copy.
- Validate via Schema.org Validator and Google Rich Results Test (for supported types).`,
  },
  {
    name: "frontend-design-deslop",
    description:
      "Use BEFORE designing or restyling any website, landing page, voucher store, HTML deck, or HyperFrames visual layout so it looks bespoke and editorial rather than generic AI output.",
    loadMode: "onDemand",
    body: `# Anti-Slop Visual & Frontend Design

Build distinctive, brand-faithful websites, landing pages, vouchers, decks, and motion layouts that never read as generic AI templates.

## Phase 0: Commit to Words First (Strategy Before Pixels)
1. **Classify the artifact:** Landing/campaign page, voucher store, editorial blog, pricing page, dashboard, presentation deck, or HyperFrames video. Each has its own layout grammar and density.
2. **Lock 3-5 brand adjectives** grounded in the studio's real identity (e.g. "calm, clinical, warm-stone, unhurried" vs "raw, athletic, high-contrast, sharp").
3. **Pick ONE signature move** per project — one memorable structural or visual decision that makes the design unmistakably bespoke.

## Phase 1: Design System Tokens First
- **Typography:** Pair a distinctive display face with a crisp body face from the studio's brand fonts (never fall back to generic Inter/Roboto/Arial boilerplate). Use a deliberate modular scale and clear weight/size hierarchy.
- **Colour (60-30-10):** Design hierarchy in grayscale first, then apply the studio's real dominant neutral/dark surface (60%), supporting surface/brand tone (30%), and one sharp brand accent (10%) sparingly. Avoid generic purple/indigo AI gradients.
- **Spacing & elevation:** Tight spacing inside related groups, generous breathing room between sections. Pick at most two border radii and ONE elevation strategy (crisp hairline border OR soft shadow, never muddy stacks of both).
- **Dark mode (if dark):** Near-black charcoal (never raw \`#000000\`), warm off-white ink (never blinding \`#FFFFFF\`), elevation via subtle surface lightness steps.

## Phase 2: Hard Bans (Never Ship These Tells)
- No cookie-cutter "centered hero + 3 identical icon-above-heading cards + generic testimonials + CTA" boilerplate.
- No gradient text on headlines/metrics, decorative glassmorphism blur, side-tab accent borders on cards, floating blurred gradient orbs, pulsing fake status dots, or stock "people pointing at laptops".
- No raw emojis as UI icons; use one coherent crisp icon style or real studio photography.
- Specify real hover/focus/active/disabled/empty states and enforce WCAG 2.2 AA contrast, >=44px mobile touch targets, and \`prefers-reduced-motion\`.

## Phase 3: Visual Self-Audit
Whenever building HTML/CSS pages or motion frames in run_sandbox_task, capture mobile + desktop screenshots and inspect them with sandbox_inspect_image to catch spacing cramps, weak contrast, clipping, or generic boilerplate before presenting.`,
  },
  {
    name: "impeccable",
    description:
      "Use BEFORE critiquing, polishing, simplifying, amplifying, or reviewing visual craft on any website, landing page, voucher, carousel, or sandbox-rendered HTML/video interface.",
    loadMode: "onDemand",
    body: `# Impeccable Design Direction & Critique

Work as a senior design director: decisive point of view, complete craft, zero hedging, and real visual verification.

## 1. Match Ambition to the Surface Mode
Choose the mode from the surface being designed — never treat every page the same:
- **Persuade** (landing pages, campaign pages, voucher stores, ads): Design IS the product. Earn attention and action with a clear visual world, strong focal photography/video, decisive typography, and zero clutter.
- **Operate** (dashboards, forms, booking flows, admin tools): Scanability, clarity, restraint, and predictable controls outrank decoration. Brand lives in precision and crisp spacing.
- **Read** (blogs, guides, treatment explainers, brand books): Structure for effortless reading — generous measure (60-75 chars), clear subheadings, breathing room, zero visual noise.
- **Experience** (brand showcases, launch films, HyperFrames reels): Let the studio's real visuals and motion lead from the first frame; UI recedes.

## 2. Refinement vs Redesign Discipline
- **Refinement preserves:** Keep the established brand identity, working layout, and factual copy; fix only the targeted hierarchy, spacing, contrast, or polish defects.
- **Redesign replaces:** Treat the old layout as diagnostic evidence of what failed; commit cleanly to a unified new visual world instead of bolting half-measures onto the old look.
- **The brief wins:** Honour explicit brand colours, fonts, and operator constraints even when they differ from default habits.

## 3. Targeted Polish Passes
When reviewing or upgrading a page, voucher, or rendered frame, run focused passes:
- **Hierarchy & Distill:** Cut redundant borders, duplicate labels, competing CTAs, and decorative clutter until the primary action dominates in 2 seconds.
- **Bolder / Quieter:** If safe and forgettable, commit to stronger contrast, larger display scale, and real full-bleed studio imagery; if loud and noisy, strip accent overuse back to one focal point.
- **Harden & Verify:** Inspect live rendered screenshots at mobile (390px) and desktop (1440px) via Playwright + sandbox_inspect_image when available; fix concrete visual defects (clipping, widows, low contrast, cramped padding) in batches before showing the operator.`,
  },
  {
    name: "better-typography",
    description:
      "Use BEFORE setting or reviewing typography on websites, landing pages, vouchers, PDFs, carousels, or motion-graphics frames (type scale, line-height, tracking, measure, wrapping).",
    loadMode: "onDemand",
    body: `# Precision Typography

Exact rules and review standards for how text renders across web pages, vouchers, PDFs, carousels, and HyperFrames video frames.

## Non-Negotiable Measurements
- **Font count & pairing:** Max 2-3 families. Pair for clear contrast (e.g. expressive serif display over clean sans body); never pair two near-identical sans-serifs.
- **Weight floor:** Weight \`400\` or heavier below \`18px\`. Light weights (\`100\`-\`300\`) belong at \`28px+\` only, with strong background contrast.
- **Size floors:** Body prose starts at \`16px\` (\`1rem\`); UI controls/inputs \`14px+\`; mobile \`<input>\` fields strictly \`>=16px\` so iOS Safari never auto-zooms; captions rarely below \`12px\`.
- **Unitless line-height by role:** Display \`1.05-1.15\`, headings \`1.2-1.3\`, body copy \`1.5-1.6\`. Anything wrapping to 3+ lines requires at least \`1.4\` even inside tight cards.
- **Tracking in \`em\`:** Large headings (\`24px+\`) \`-0.01em\` to \`-0.02em\`; small uppercase labels (\`<=14px\`) \`+0.05em\` to \`+0.08em\`; body copy \`0\`. Never disable kerning.
- **Readable measure:** Cap long-form prose at \`60-75\` characters per line (\`max-w-prose\` / \`65ch\`).
- **Tabular figures:** Apply \`font-variant-numeric: tabular-nums\` on prices, timers, counters, and numeric table columns so digits align without jitter.

## Wrapping, Hierarchy & Punctuation
- Descending heading scale: a subordinate heading must never overpower its parent, and headings never sit smaller than body copy unless styled as an explicit tracked uppercase overline.
- Use \`text-wrap: balance\` on headings/short decks (never long paragraphs), \`text-wrap: pretty\` on body paragraphs to kill lone orphan words, and \`white-space: nowrap\` on pills/badges.
- Left-align (\`text-align: start\`) interface and web copy; avoid ragged justified blocks.
- Store copy in natural case and apply uppercase via CSS \`text-transform\`. Use real typographic punctuation (curly quotes, proper en dashes for ranges, proper ellipsis) in rendered display copy, and load every weight actually used so browsers never faux-bold.`,
  },
  {
    name: "color-system",
    description:
      "Use BEFORE defining or refining a colour palette, tonal scale, dark/light theme, or checking WCAG text and UI contrast ratios for a brand, website, voucher, or video.",
    loadMode: "onDemand",
    body: `# Accessible Colour Systems

Build systematic, brand-distinct colour palettes with clear semantic roles and verified contrast compliance.

## Four Required Layers
1. **Brand Palette:** 1-2 primary brand hues + 1 sharp accent with full tonal scales (50-950 tints and shades) rather than isolated hex guesses.
2. **Neutral Palette:** Cohesive warm, cool, or pure neutral scale for page canvas, elevated surfaces, borders, primary ink, and muted ink — tinted subtly toward the brand hue rather than dead flat grey.
3. **Semantic State Colours:** Success (green), Warning (amber), Error (red), Info (blue) — each with background tint, foreground ink, and border tone tuned to harmonise with the canvas.
4. **Extended / Data Colours:** Distinct accessible tones for charts, metrics, and badges when presenting reports or dashboards.

## Non-Negotiable Accessibility Contrast (WCAG 2.2 AA)
- Normal body text (<18px regular / <14px bold): **>= 4.5:1** contrast ratio against its background.
- Large display text (>=18px bold / >=24px regular) and UI controls/borders/icons: **>= 3:1** contrast ratio.
- Never rely on colour alone to communicate state (pair with clear labels, icons, or patterns for colour-blind users).

## Dark Mode & Usage Discipline
- Never invert a light palette blindly to make dark mode. Use rich deep charcoal/slate surfaces (not raw \`#000000\`), step elevation upward via slight lightness increments, desaturate bright accents slightly so they do not vibrate on dark backgrounds, and keep off-white primary ink comfortable to read.
- Apply roughly **60% neutral canvas / 30% supporting surface & typography / 10% brand accent** so buttons and primary CTAs command instant focus.`,
  },
  {
    name: "editorial",
    description:
      "Use BEFORE designing magazine-inspired editorial layouts, luxury clinic/wellness pages, gift vouchers, long-form articles, or polished brand PDFs with refined serif hierarchy.",
    loadMode: "onDemand",
    body: `# Editorial Design Direction

Craft calm, high-trust, magazine-inspired layouts built on refined serif/sans contrast, structured rhythm, and effortless readability — ideal for premium clinics, wellness studios, gift vouchers, long-form guides, and client lookbooks.

## Editorial Foundations
- **Hierarchy & Type:** Lead with a high-craft display serif (paired with a clean neutral sans for UI/labels and tabular numerals for prices/metrics). Let scale contrast and generous margins do the heavy lifting instead of boxes, heavy shadows, or loud badges.
- **Grid & Rhythm:** Anchor all vertical and horizontal spacing to a strict **8pt baseline grid**. Separate major sections with generous whitespace and subtle hairline rules rather than heavy stacked cards.
- **Restrained Palette:** High-contrast ink on calm light paper/stone or deep matte obsidian surfaces, with a single disciplined accent colour reserved for the primary CTA and subtle markers.
- **Photography & Framing:** Full-bleed or crisp-framed real studio photography with natural lighting; zero busy overlays behind body text.

## Quality & Accessibility Gates
- Every stylistic decision anchors to explicit tokens (sizes, spacing, contrast ratios) rather than vague adjectives.
- Strict WCAG 2.2 AA contrast, clear keyboard focus rings, >=44px mobile touch targets, responsive single-column mobile rhythm, and explicit empty/loading/error states on interactive elements.
- Tone stays calm, confident, concise, and free of hype — letting clarity and restraint signal premium quality.`,
  },
  {
    name: "logo-design",
    description:
      "Use BEFORE designing, redesigning, critiquing, or exporting a logo, wordmark, monogram, brand mark, app icon, or favicon (including SVG builds and icon kits via run_sandbox_task).",
    loadMode: "onDemand",
    body: `# Logo & Brand-Mark Design

Work as a senior identity designer. A logo is an **identifier, not an explanation**: simple, distinctive, relevant, legible at 16px and on a sign, and strong in single-colour black first.

## Modes
- **New Logo / Redesign:** Follow Phases 1-6 below, pause at the Concept Checkpoint so the operator picks a direction, then build the full kit in Phase 7.
- **Critique:** Evaluate against simplicity, 16px legibility, one-colour strength, optical balance, category distinction, and unintended readings.
- **Assets / Favicons:** Export clean SVG/PNG/favicon/web-icon variants from an existing mark via run_sandbox_task.

## Sandbox Advantage (/skills/logo-design/)
Inside run_sandbox_task, the full \`/skills/logo-design/\` toolkit is pre-installed, including dependency-free Python 3 scripts (\`search_library.py\`, \`svg_audit.py\`, \`render_png.py\`, \`preview_sheet.py\`, \`concept_sheet.py\`, \`presentation_board.py\`, \`export_variants.py\`) and a 1,400+ SVG reference library. Never draw SVGs blind — render PNGs and inspect every mark visually with \`sandbox_inspect_image\`.

## Workflow
1. **Discovery -> Brief:** Exact brand name spelling, audience, 3-5 brand adjectives, local/category competitors, where the mark lives (signage, embroidery, favicon, social avatar, vouchers).
2. **Avoid Category Clichés:** Explicitly list overused category clichés (e.g. generic lotus flowers, swooshing stick-figure athletes, basic dumbbells) and push past them.
3. **Concepts (8-12 one-liners -> pick top 3):** Spread across at least two mark types (wordmark, monogram, letterform, pictorial, abstract, emblem, combination). Build ONLY the 3 strongest, genuinely distinct concepts.
4. **Build Clean Geometric SVG (Black First):** \`viewBox="0 0 256 256"\`, solid black on white first, clean geometric primitives/arcs, consistent stroke weights, real \`fill-rule="evenodd"\` negative space, no live \`<text>\` in finished symbols.
5. **Test & Optical Refinement:** Run \`svg_audit.py\` + \`preview_sheet.py\`; check 16px/32px legibility, optical overshoots (~1-3%), stroke junctions, mirrored/rotated readings, reversed white-on-black thinning, and shelf test against competitors.
6. **Concept Checkpoint (STOP & WAIT):** Export one greyscale concept comparison sheet (\`concept_sheet.py\`), present the 3 directions with one-line rationale + your recommendation, and ask which direction to build into the full kit.
7. **Full Kit (After Approval):** Final geometry, colour/mono/reversed lockups (horizontal, stacked, icon-only), 16px small-size cut, favicon + app-icon pack (\`export_variants.py --web-icons\`), presentation board, and 1-page usage rules exported into Media Library.`,
  },
];

/**
 * Shared human-voice and anti-AI-slop rules appended to `getBusinessContext()`,
 * so EVERY content generator (Video Ideas, Post Ideas, Library Reels,
 * Carousels, AI Designed Posts, Ads, Blogs, Campaigns, and Adonis Chat)
 * writes like a real Irish business owner or coach speaking out loud — never
 * like a stiff AI essay or textbook.
 *
 * Pure module (zero runtime imports) so it can be imported and tested anywhere.
 */

export const NATURAL_WRITING_RULES = `How the writing must sound (non-negotiable, applies on top of every tone note above):
- Sound like a real, friendly person in Ireland talking across the counter, never like an AI, a press release, or a textbook.
- NEVER use em dashes (—) or en dashes (–) anywhere in slide headlines, body copy, bullet points, or captions. Use full stops, commas, colons, or plain words like "to" (e.g. "10am to 4pm", "Mon to Thu") instead.
- ALWAYS use natural everyday contractions: "don't", "won't", "isn't", "aren't", "can't", "you'll", "we'll", "it's", "that's", "here's". Never write stiff uncontracted lines like "you do not need", "it is not", "we will point you", or "they are not".
- Use digits for times, ages, and session counts ("30 mins", "45 minutes", "5 sessions", "over-40s"), never spell out "thirty minutes" or "forty-five minutes" in headlines or hooks.
- Never use AI sentence formulas:
  - NO binary contrasts ("X isn't just Y, it's Z", "X is not simply Y", "A 30-minute session is not a 30-minute trip", "Not a X, a Y"). Just state the actual point directly.
  - NO convoluted faux-insight setups ("The part of X that decides how it goes happens before...", "Here's what nobody tells you", "What most people miss", "The uncomfortable truth").
  - NO stiff colon reveals ("What actually happens: you arrive...") or robotic endings ("...start to finish.").
  - NO academic, clinical-journal, or corporate-AI words ("rarely representative", "fitness baseline", "modality", "delve", "elevate", "unlock", "transformative", "harness", "seamless", "game-changer", "journey").
  - NEVER echo prompt or angle phrasing back verbatim as a title (e.g. never write "Who the machines here are not for" or "What 45 minutes here actually looks like"). Write a fresh, natural line a real local person would actually stop scrolling for.
- Read every headline, hook, and sentence aloud in your head: if a real coach or therapist wouldn't actually say those exact words out loud to a client, rewrite it shorter, warmer, and simpler.`;

export interface BusinessProfileVoiceFields {
  brief?: string;
  voiceNotes?: string;
  marketingBrain?: string;
  [key: string]: unknown;
}

/**
 * Targeted, idempotent cleanup for the legacy stiff Optimal Health brand
 * profile seeded before NATURAL_WRITING_RULES existed. Preserves 100% of the
 * business facts, address, phone, therapies, pillars, no-medical-claims rules,
 * and 5-session block CTA while replacing contraction-free / AI-sounding
 * phrases that were leaking verbatim into generated ideas and posts.
 *
 * Only runs when the stored profile still contains the unmistakable legacy
 * fingerprint ("one session is rarely representative" or "You do not need to be an athlete").
 */
export function humanizeLegacyOptimalHealthProfile<T extends BusinessProfileVoiceFields>(
  profile: T,
): { changed: boolean; next: T } {
  const brief = typeof profile.brief === "string" ? profile.brief : "";
  const voiceNotes = typeof profile.voiceNotes === "string" ? profile.voiceNotes : "";
  const brain = typeof profile.marketingBrain === "string" ? profile.marketingBrain : "";

  const isLegacyOptimal =
    brain.includes("one session is rarely representative") ||
    brief.includes("You do not need to be an athlete") ||
    voiceNotes.includes("the room is quiet and the writing should be too");

  if (!isLegacyOptimal) {
    return { changed: false, next: profile };
  }

  let nextBrief = brief
    .replace(
      "You do not need to be an athlete, and you do not need to know which therapy you want before you arrive — tell us what you are hoping to get out of it and we will point you at the right one.",
      "You don't need to be an athlete, and you don't need to know which therapy to book before you arrive. Just tell us how you're feeling and we'll point you in the right direction.",
    )
    .replace(
      "Someone shows you in and sets you up; you are never left to work out the equipment yourself. We stay available for the whole session, and if we do not think a therapy suits what you are after, we will say so. There is no recovery from the recovery — you go back to your day.",
      "Someone welcomes you in and gets everything set up, so you're never left trying to figure out the equipment on your own. We're around for the whole session, and if a different therapy fits you better, we'll tell you honestly. There's no downtime afterwards — you just head straight back to your day.",
    );

  const nextVoiceNotes = voiceNotes.includes("the room is quiet and the writing should be too")
    ? "Warm, plain-spoken and down-to-earth — like chatting to a knowledgeable local team member in Clonmel. Natural Irish English with everyday contractions (don't, you'll, we'll, it's). Short, easy-to-read sentences. Explain what a session is and how it works in plain words, never promising cures or fixes. Friendly invitations, never a hard sell. No hype words, no robotic AI phrasing, no emoji."
    : voiceNotes;

  let nextBrain = brain
    .replace(
      "Every post should leave the reader knowing one thing they did not know before: how a therapy works, what actually happens in a session, how two options differ, or who something suits and who it does not.",
      "Every post should leave the reader with one useful thing they didn't know before — how a therapy works, what a visit is actually like, how two options compare, or which option fits them best.",
    )
    .replace(
      "Write about the therapy and the person, never the space: do not mention \"the room\", the atmosphere, the lighting, the quiet or how the clinic feels.",
      "Focus on the therapy and the person, not fluffy descriptions of the lighting or atmosphere.",
    )
    .replace(
      "Not athletes only. Most arrive not knowing which therapy they want. They know how they feel and want someone to point them at the right thing.",
      "Everyday people, not just athletes. Most people walk in unsure which therapy to pick — they know how they feel and want honest advice on where to start.",
    )
    .replace(
      "and we will tell you honestly when a therapy does not suit what you are after.",
      "and we'll always tell you honestly if another option suits you better.",
    )
    .replace(
      "It is a muscle-training session, not a passive one.",
      "It actively works your pelvic-floor muscles while you sit comfortably, fully clothed.",
    )
    .replace(
      "One therapy explained in plain words for someone who has never heard of it: what it is, the mechanism, how long a session takes.",
      "One therapy explained in everyday language for someone who's never tried it: what it is, how it works, and how long it takes.",
    )
    .replace(
      "Start to finish: what you wear, how long it takes, what you do during it, whether you can read or sleep.",
      "What a session is actually like: what to wear, how long it takes, and whether you can read, listen to a podcast, or switch off.",
    )
    .replace(
      "Two therapies compared side by side, and how to choose when you are not sure.",
      "Comparing two therapies side by side so it's easy to pick the right one.",
    )
    .replace(
      "The honest version: who a therapy is NOT for, and the fact that we will tell you.",
      "Helping people pick the right fit — and being upfront when hands-on massage or another therapy makes more sense.",
    )
    .replace(
      "The person who trains hard and cannot switch off afterwards.",
      "People who train hard and struggle to switch off or recover afterwards.",
    )
    .replace(
      "The person who does not train at all and thinks recovery is not for them.",
      "Busy people who don't go to the gym and assume a recovery clinic isn't for them.",
    )
    .replace(
      "What sweating is and is not.",
      "Why infrared heat feels gentler than a traditional sauna.",
    )
    .replace(
      "Rest is a training input, not the absence of one.",
      "Why proper rest is part of training, just like the workouts themselves.",
    )
    .replace(
      "Sleep, and why it is the one thing nobody sells you.",
      "How sleep affects recovery and everyday energy.",
    )
    .replace(
      "Consistency over intensity: why a block of small sessions beats one big one.",
      "Why regular, smaller sessions add up better than an occasional one-off visit.",
    )
    .replace(
      "VOICE: Calm, plain and grounded. Irish English. Short paragraphs, varied sentence length. Teach one clear thing per post: what a session is, how it works, who it suits. Never what it fixes. Write about the therapy and the person, never the space or the atmosphere. Invitations, never a hard sell. No hype words, no exclamation marks, no emoji.",
      "VOICE: Warm, plain-spoken, and down-to-earth — like a friendly, knowledgeable local team member chatting across the desk in Clonmel. Natural Irish English with everyday contractions (don't, you'll, we'll, it's). Short, natural sentences. Explain how each therapy works and what a visit is like without promising cures or fixes. Friendly invitations, never pushy. No hype words, no robotic AI phrasing, no emoji.",
    )
    .replace(
      "The ask is a block, not a single session. We recommend starting with at least five, because recovery works by repetition and one session is rarely representative. Do not offer a single or trial session in a call to action. Never sell the block on a promised result; sell it on the fact that this is how the therapy is meant to be used. Do not quote a block price unless it is in the connected service list.",
      "The ask is a block of 5 rather than a single one-off session — recovery builds up over regular visits, and one session isn't really enough to get a proper feel for it. Don't push a single trial session in a CTA, don't promise medical results, and only mention a price if it's in the service list above.",
    )
    .replace(/\bdo not\b/g, "don't")
    .replace(/\bdoes not\b/g, "doesn't")
    .replace(/\bdid not\b/g, "didn't")
    .replace(/\bwe will\b/g, "we'll")
    .replace(/\byou are not\b/g, "you're not");

  nextBrief = nextBrief.trim();
  nextBrain = nextBrain.trim();

  const changed =
    nextBrief !== brief ||
    nextVoiceNotes !== voiceNotes ||
    nextBrain !== brain;

  return {
    changed,
    next: {
      ...profile,
      brief: nextBrief,
      voiceNotes: nextVoiceNotes,
      marketingBrain: nextBrain,
    },
  };
}

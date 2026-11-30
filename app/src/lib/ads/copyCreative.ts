/**
 * "Like the existing ones": the parts of an ad's creative that a new video ad
 * in the same ad set copies (the Page and Instagram account it runs from, the
 * main text, headline, description, the button with its link or lead form,
 * and the url tags), read from what Meta returns for the creative. Pure, so
 * the shapes Meta uses are pinned by tests.
 *
 * Meta keeps these in one of three places: object_story_spec.link_data (an
 * image ad), object_story_spec.video_data (a video ad), or asset_feed_spec
 * (an ad with text options or placement sizes, as AdonisAgent launches them
 * and as Ads Manager builds them). The first text in each list is the one
 * shown by default, so that is the one copied.
 */

import { CTAS, type Cta } from "./spec";

type Cta_ = { type?: string; value?: Record<string, unknown> };

export interface MetaCreativeRead {
  id?: string;
  url_tags?: string;
  instagram_user_id?: string;
  instagram_actor_id?: string;
  /** The Page post the ad runs (set on every ad; alone, it means the ad runs an existing post). */
  effective_object_story_id?: string;
  object_story_spec?: {
    page_id?: string;
    instagram_user_id?: string;
    instagram_actor_id?: string;
    link_data?: { link?: string; message?: string; name?: string; description?: string; call_to_action?: Cta_ };
    video_data?: { message?: string; title?: string; link_description?: string; call_to_action?: Cta_ };
  };
  asset_feed_spec?: {
    bodies?: Array<{ text?: string }>;
    titles?: Array<{ text?: string }>;
    descriptions?: Array<{ text?: string }>;
    link_urls?: Array<{ website_url?: string }>;
    call_to_action_types?: string[];
    call_to_actions?: Cta_[];
  };
}

export interface CopiedCreative {
  pageId: string | null;
  instagramUserId: string | null;
  message: string | null;
  title: string | null;
  description: string | null;
  /** The button as Meta takes it: type plus value (link, lead form or Messenger). */
  callToAction: { type: string; value: Record<string, unknown> } | null;
  urlTags: string | null;
  /** The ad runs an existing Page post: Meta gives no texts or link to copy. */
  fromExistingPost: boolean;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** What a new ad copies from an existing ad's creative. Missing parts are null. */
export function copyableCreative(c: MetaCreativeRead | null | undefined): CopiedCreative {
  const oss = c?.object_story_spec ?? {};
  const ld = oss.link_data;
  const vd = oss.video_data;
  const feed = c?.asset_feed_spec;
  const feedLink = text(feed?.link_urls?.[0]?.website_url);

  let callToAction: CopiedCreative["callToAction"] = null;
  const direct = ld?.call_to_action ?? vd?.call_to_action;
  if (direct?.type) {
    callToAction = { type: direct.type, value: { ...(direct.value ?? {}) } };
  } else if (feed?.call_to_actions?.[0]?.type) {
    const a = feed.call_to_actions[0];
    callToAction = { type: a.type!, value: { ...(a.value ?? {}) } };
  } else if (feed?.call_to_action_types?.[0]) {
    callToAction = { type: feed.call_to_action_types[0], value: {} };
  }
  // The link sits beside the button in link_data and asset_feed_spec; a video
  // ad and an ad with options both need it in the button's value.
  const link = text(ld?.link) ?? feedLink;
  if (callToAction && link && !hasDestination(callToAction.value)) callToAction.value.link = link;

  return {
    pageId: text(oss.page_id),
    instagramUserId: text(oss.instagram_user_id) ?? text(oss.instagram_actor_id) ?? text(c?.instagram_user_id) ?? text(c?.instagram_actor_id),
    message: text(ld?.message) ?? text(vd?.message) ?? text(feed?.bodies?.[0]?.text),
    title: text(ld?.name) ?? text(vd?.title) ?? text(feed?.titles?.[0]?.text),
    description: text(ld?.description) ?? text(vd?.link_description) ?? text(feed?.descriptions?.[0]?.text),
    callToAction,
    urlTags: text(c?.url_tags),
    fromExistingPost: Boolean(text(c?.effective_object_story_id)) && !ld && !vd && !feed,
  };
}

/** Whether a button already says where it goes: a link, an instant form or a message inbox. */
export function hasDestination(value: Record<string, unknown> | undefined): boolean {
  if (!value) return false;
  return Boolean(text(value.link) || value.lead_gen_form_id || value.app_destination);
}

/**
 * A button the operator named (a CTA from our list) on top of the copied one:
 * the copied value (its lead form or link) is kept, the link replaced when one
 * is given. Meta's "Get offer" on a website link is GET_OFFER_VIEW.
 */
export function mergeCallToAction(
  copied: CopiedCreative["callToAction"],
  override: { cta?: string | null; linkUrl?: string | null },
): CopiedCreative["callToAction"] {
  const cta = override.cta && (CTAS as readonly string[]).includes(override.cta) ? (override.cta as Cta) : null;
  const value: Record<string, unknown> = { ...(copied?.value ?? {}) };
  if (override.linkUrl && !value.lead_gen_form_id && !value.app_destination) value.link = override.linkUrl;
  const leadForm = Boolean(value.lead_gen_form_id);
  const type = cta ? (cta === "GET_OFFER" && !leadForm ? "GET_OFFER_VIEW" : cta) : copied?.type ?? null;
  if (!type) return null;
  return { type, value };
}

/** The button type back in our list (for the saved plan): GET_OFFER_VIEW is GET_OFFER; anything else unknown is LEARN_MORE. */
export function ctaForPlan(type: string | null | undefined): Cta {
  if (type === "GET_OFFER_VIEW") return "GET_OFFER";
  return type && (CTAS as readonly string[]).includes(type) ? (type as Cta) : "LEARN_MORE";
}

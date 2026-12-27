import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import { getCurrentMembership } from "@/lib/auth";
import { getCarousel, updateSlide } from "@/lib/image/carousels";
import { editPostImage } from "@/lib/ai/image/editPostImage";
import { isImageEditConfigured } from "@/lib/ai/image/openaiImageClient";
import { photoChoiceFor, photoChoices } from "@/lib/image/library";
import { DESIGNED_TEMPLATE_ID } from "@/lib/image/paintSlide";
import { archetypePhotoGrade } from "@/lib/design/archetypes";
import { getDesignSystem } from "@/lib/design/system";
import { renderDesignedSlide } from "@/lib/design/renderDesignedSlide";
import { redesignSlide } from "@/lib/ai/designPost";
import { resolveLogoPath } from "@/lib/branding";
import { MAX_PHOTO_SLOTS, photoSlotsUsed, usesPhoto } from "@/lib/design/photoSlots";
import { parsePhotoAssetIds, serialisePhotoAssetIds } from "@/lib/image/photoAssetIds";
import { sceneForSlot, serialisePhotoScenes } from "@/lib/image/photoScenes";
import { findTextRuns } from "@/lib/design/textRuns";
import { AiCapError } from "@/lib/ai/usage";
import { generatePostImage } from "@/lib/ai/image/generatePostImage";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { getBrandImageStyle } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";
import { buildImagePrompt, defaultImageStyle } from "@/lib/ai/image/prompt";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * A photographic brief from the slide's own words, for a slide that never
 * recorded one. Designed slides keep their copy inside the markup rather than
 * in headingText/bodyText, so the text runs ARE the copy — the first two carry
 * the heading and its supporting line, which is as much of a brief as the
 * words can give. Deliberately no house style here: the caller wraps it.
 */
function sceneFromSlideCopy(slide: { designHtml: string | null }): string {
  const words = findTextRuns(slide.designHtml ?? "")
    .map((r) => r.text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(" — ");
  return words || "an atmospheric scene that fits the brand";
}

/**
 * Change the photograph on an AI-DESIGNED slide, and re-render it.
 *
 * Why a route of its own rather than the existing slides/[slideId]/image: that
 * one sets a slide's BACKGROUND, which a template slide paints underneath its
 * copy at display time. A designed slide has no background -- the photograph is
 * embedded in its markup and baked into a stored PNG -- so changing the asset
 * alone would record a new picture and show the old one. The re-render is the
 * point, and it is what this route adds.
 *
 * Three shapes of body, not two -- the dialog (ImageDesigner.tsx) used to
 * drive this route's one-shot generate mode, but now runs "make a new
 * photo" as two requests of its own so it can name which one is in flight:
 *
 *   { assetId }                     -- swap in a photo already in the
 *                                       library, and re-render. Not an AI
 *                                       call, so not metered.
 *   { generate, onlyGenerate: true } -- the dialog's step 1: make a photo
 *                                       from the scene the design asked for,
 *                                       save it to the library, and hand it
 *                                       straight back. Metered; touches
 *                                       nothing else on the slide. The
 *                                       dialog does step 2 itself: another
 *                                       call here with { assetId } when the
 *                                       slide has a {{PHOTO}} slot, or a
 *                                       call to .../redesign with
 *                                       { photoAssetId } when it does not.
 *   { generate }  (no onlyGenerate)  -- the older one-shot mode: generate,
 *                                       then either swap the result in or
 *                                       redesign the slide around it, all in
 *                                       this one request -- up to two
 *                                       metered calls. Still supported for
 *                                       any caller besides the dialog, but
 *                                       no longer exercised by the app's own
 *                                       client. This is why the route still
 *                                       carries the 120s ceiling below: an
 *                                       image plus a design, in one request.
 *
 * Every shape also takes an optional `slot` -- which of the slide's photo
 * slots the picture is for, 1-based. Absent means slot 1, so every caller
 * written before two-photograph slides keeps working.
 *
 * A slide the designer built on a flat ground has no {{PHOTO}} placeholder,
 * and NEITHER shape is refused there: both fall through to the redesign
 * branch, which rebuilds the slide around the photograph and so gives it the
 * slot it never had. Picking used to be refused ("there's nowhere to put
 * one") with the operator pointed at “Make a new photo”, which charged them
 * for a generated picture purely to reach the redesign -- discarding the one
 * they had already chosen. A pick that redesigns is one metered call; the
 * refusal made it two.
 *
 * So a pick is metered AFTER ALL on such a slide, which is the one thing about
 * this route that is not obvious from its body shape: { assetId } is free when
 * the markup has a slot and costs a design call when it does not. The client
 * says which is about to happen before the click (see SlidePhotoLibrary) and
 * snapshots the slide for undo when it is the second -- a redesign REPLACES
 * designHtml, and a picture is one click.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string; slideId: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const membership = getCurrentMembership();
  if (!membership) {
    return NextResponse.json({ ok: false, error: "No active account" }, { status: 401 });
  }
  const tenantId = membership.tenant.id;

  const carousel = getCarousel(Number(params.id));
  if (!carousel) {
    return NextResponse.json({ ok: false, error: "Design not found." }, { status: 404 });
  }
  const slide = carousel.slides.find((s) => s.id === Number(params.slideId));
  if (!slide) {
    return NextResponse.json({ ok: false, error: "Slide not found." }, { status: 404 });
  }
  if (slide.templateId !== DESIGNED_TEMPLATE_ID || !slide.designHtml) {
    return NextResponse.json(
      { ok: false, error: "That slide was not designed by Adonis." },
      { status: 400 },
    );
  }
  const system = getDesignSystem();
  if (!system) {
    return NextResponse.json(
      { ok: false, error: "This account has no design system." },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const o = (body ?? {}) as {
    assetId?: unknown;
    generate?: unknown;
    onlyGenerate?: unknown;
    /** Which photo slot to act on, 1-based. Absent means slot 1. */
    slot?: unknown;
    /** Edit the photograph this slot already has, using `note`. */
    edit?: unknown;
    /** The operator's own words: what to change. Steers a generation, and IS
     *  the instruction for an edit. */
    note?: unknown;
  };

  // Resolved here, above every branch, because all three body shapes can end
  // with a photograph on this slide and each of them has to target the same
  // slot. Absent means slot 1, so every caller written before two-photograph
  // slides keeps working unchanged. A slot the markup does not use is refused
  // rather than stored: a photograph nothing renders is exactly how the
  // columns and the pixels drift apart. A slide with NO slots at all is not
  // refused -- it falls through to the redesign branch below, which gives it
  // one.
  const slotsInMarkup = photoSlotsUsed(slide.designHtml);
  // photoSlotsUsed REPORTS slots past MAX_PHOTO_SLOTS on purpose -- the slide
  // audit is what rejects that markup, not this module -- so an over-cap slot
  // reaches here as a usable one unless it is filtered out. Left in, it
  // validated, rendered, and was then sliced away by serialisePhotoAssetIds:
  // the photograph baked into the PNG and absent from the row, gone at the
  // next text edit. Filtering keeps the gate below unchanged for markup that
  // uses NO slot at all (still the redesign branch's job).
  const slots = slotsInMarkup.filter((s) => s <= MAX_PHOTO_SLOTS);
  // An absent slot means slot 1, so every caller written before two-photograph
  // slides keeps working unchanged. A slot that IS sent but is not a whole
  // number of 1 or more is a caller bug: coercing it (0, -1, true, {}, "2")
  // silently wrote the photograph to slot 1, which is a surprise write rather
  // than an answer. Refuse it instead.
  let slot = 1;
  if (o.slot != null) {
    if (typeof o.slot !== "number" || !Number.isInteger(o.slot) || o.slot < 1) {
      return NextResponse.json(
        { ok: false, error: "Photo slot must be a whole number, 1 or more." },
        { status: 400 },
      );
    }
    slot = o.slot;
  }
  if (slotsInMarkup.length > 0 && !slots.includes(slot)) {
    return NextResponse.json(
      { ok: false, error: `This slide has no photo slot ${slot}.` },
      { status: 400 },
    );
  }

  let photo: { id: number; path: string } | null = null;
  let scene = "";

  // EDIT the photograph this slot already has, rather than making a different
  // one. The operator typed "replace the guy in the photo with a woman" into
  // the redesign box and pressed the only two buttons there were: one rewrites
  // the MARKUP and cannot touch a picture, and the other threw the sentence
  // away and regenerated from the stored scene -- which, on that slide, reads
  // "no people visible". Neither could ever have done it. This is the branch
  // that can. See lib/ai/image/editPostImage.
  if (o.edit === true) {
    if (!isImageEditConfigured()) {
      return NextResponse.json(
        { ok: false, error: "Photo editing isn't configured on this account." },
        { status: 400 },
      );
    }
    const instruction = typeof o.note === "string" ? o.note.trim() : "";
    if (!instruction) {
      return NextResponse.json(
        { ok: false, error: "Say what to change about the photo." },
        { status: 400 },
      );
    }
    // The picture in THIS slot, which is the one the operator is looking at.
    // A slot with no photograph has nothing to edit, and saying so beats
    // silently editing slot 1's.
    const currentId = parsePhotoAssetIds(slide.photoAssetIds, slide.backgroundAssetId)[slot - 1];
    const current = currentId == null ? null : photoChoiceFor(currentId);
    if (!current?.path) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "There's no photograph in that slot to edit yet. Use “Make a new photo” first.",
        },
        { status: 400 },
      );
    }
    try {
      const asset = await editPostImage(
        {
          sourcePath: current.path,
          instruction,
          aspectRatio: (slide.aspectRatio as "1:1" | "9:16" | "4:5") ?? "1:1",
        },
        { tenantId, agentKey: "carousel" },
      );
      // Same two-step contract as a generation: the new picture goes into the
      // library and comes back, and the CLIENT decides whether to put it on
      // the slide. An edit the operator does not like must not already have
      // replaced the photograph they had.
      return NextResponse.json({ ok: true, asset });
    } catch (err) {
      if (err instanceof AiCapError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 429 });
      }
      const message = err instanceof Error ? err.message : "Couldn't edit the photo.";
      console.error("[slide-photo] edit failed:", err);
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  if (o.generate === true) {
    if (!isImageGenConfigured()) {
      return NextResponse.json(
        { ok: false, error: "Image generation isn't configured on this account." },
        { status: 400 },
      );
    }
    // The scene the DESIGN asked for FOR THIS SLOT, stored on the slide when
    // it was written. Per slot, because a two-photograph slide asks for two
    // different pictures -- infrared above, HBOT below -- and briefing slot 2
    // with slot 1's scene generated a second infrared bed. sceneForSlot falls
    // back to slot 1's scene, which is all a one-photograph slide has and what
    // this always used.
    //
    // Every designed slide records one now (designPost.parse.ts), but slides
    // designed before that, and the odd slide where the model left the field
    // empty, have none — and refusing there made Generate dead on most of a
    // set. The slide's own words are a worse brief than the designer's, and a
    // far better one than nothing.
    scene =
      sceneForSlot(slide.photoScenes, slide.imagePrompt, slot) ||
      sceneFromSlideCopy(slide);
    // What the operator typed, if anything, STEERS the scene rather than
    // replacing it: the design's brief still describes the shot this slide was
    // composed around, and the note is the change they want made to it. It
    // used to be dropped on the floor -- the client never sent it -- so typing
    // "put a woman in it" and pressing Make a new photo regenerated the
    // identical empty room and reported success.
    const steer = typeof o.note === "string" ? o.note.trim() : "";
    if (steer) scene = `${scene}. ${steer}`;
    try {
      const asset = await generatePostImage(
        {
          prompt: buildImagePrompt({
            houseStyle: getBrandImageStyle() ?? defaultImageStyle(getBusinessProfile()),
            scene,
          }),
          aspectRatio: "1:1",
        },
        { tenantId, agentKey: "carousel" },
      );
      photo = { id: asset.id, path: photoChoiceFor(asset.id)?.path ?? "" };
      if (!photo.path) photo = null;

      // The client's two-step path: make the photograph, put it in the
      // library, hand it back, and touch nothing else. The client then
      // decides -- swap it in, or redesign around it -- and can say which
      // step it is on while it does, which one long request never could.
      if (o.onlyGenerate === true) {
        // The scene goes back with it: a slide with no photo slot redesigns
        // around this picture next, and the redesign needs to know what it
        // shows (see briefsAfterRedesign).
        return NextResponse.json({ ok: true, asset, scene });
      }
    } catch (err) {
      if (err instanceof AiCapError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 429 });
      }
      const message = err instanceof Error ? err.message : "Couldn't generate an image.";
      console.error("[slide-photo] generate failed:", err);
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  } else {
    // NO usesPhoto GATE HERE, deliberately. Picking a library photo for a
    // slide designed on a flat ground used to be refused outright ("there's
    // nowhere to put one") and the operator was told to press "Make a new
    // photo" instead -- which meant paying for a photograph they did not want
    // in order to reach the redesign that puts one on the slide. The picture
    // they had already chosen was the thing being thrown away.
    //
    // A pick with no slot to fill falls through to the redesign branch below
    // instead: same call, same persistence, one fewer image generated. The
    // model rebuilds the slide WITH the chosen photograph available, which is
    // also why this cannot be done by injecting an <img> here -- copy written
    // for a flat ground is not legible over a photograph, and only a redesign
    // re-composes it.
    const assetId = Number(o.assetId);
    if (!Number.isFinite(assetId)) {
      return NextResponse.json({ ok: false, error: "Pick a photo." }, { status: 400 });
    }
    photo = photoChoices().find((p) => p.id === assetId) ?? null;
    if (!photo) {
      return NextResponse.json(
        { ok: false, error: "That photo isn't in your library." },
        { status: 404 },
      );
    }
  }

  if (!photo) {
    return NextResponse.json(
      { ok: false, error: "Couldn't find the photo to use." },
      { status: 500 },
    );
  }

  // A slide designed on a flat ground has no {{PHOTO}} to swap into, so the
  // new picture can only reach it through a redesign: the model rebuilds the
  // slide WITH photography available. Refusing here (which is what used to
  // happen) left "Make a new photo" dead on most of a set, since the designer
  // typically photographs one slide in five.
  if (!usesPhoto(slide.designHtml)) {
    try {
      const slotSlides = carousel.slides.filter((s) => s.slotKey === slide.slotKey);
      const slideIndex = Math.max(0, slotSlides.findIndex((s) => s.id === slide.id));
      const result = await redesignSlide(
        {
          topic: carousel.name,
          previousHtml: slide.designHtml,
          previousArchetypeSpec: slide.archetypeSpec ?? null,
          slideIndex,
          slideCount: Math.max(1, slotSlides.length),
          note: "Use the photograph on this slide.",
          aspectRatio: slide.aspectRatio,
          photo,
          // Set when this route just made the picture; a library pick has no
          // brief, and the model's stands for it.
          photoBrief: scene || null,
          photoLibrary: photoChoices(),
          logoPath: carousel.showLogo ? resolveLogoPath() : null,
        },
        { tenantId, agentKey: "carousel" },
      );
      if (!result) {
        return NextResponse.json(
          { ok: false, error: "This account has no design system." },
          { status: 400 },
        );
      }
      // A redesign can come back with markup and no render -- the model wrote
      // something satori refuses, or the render otherwise failed -- and
      // renderFilename is null rather than the redesign throwing. Writing that
      // null onto the row would REPLACE the slide's existing good render with
      // nothing, and the operator would see it silently fall back to the
      // template painter instead of an error. The slide keeps what it had.
      if (!result.slide.renderFilename) {
        return NextResponse.json(
          {
            ok: false,
            error:
              result.slide.violations[result.slide.violations.length - 1] ??
              "Couldn't render the slide with that photograph.",
          },
          { status: 500 },
        );
      }
      updateSlide(slide.id, {
        designHtml: result.slide.html,
        archetypeSpec: result.slide.archetypeSpec ?? null,
        renderFilename: result.slide.renderFilename,
        // Written explicitly, never skipped: `undefined` means "leave the
        // column" to drizzle, so a redesign that came back using only
        // {{PHOTO:2}} stored the list [null, id] beside a STALE
        // background_asset_id. The renderers read the list and looked right
        // while every direct reader of the column -- applyTemplate, the delete
        // path's "is this photo on the slide" check, slideToBlob -- acted on a
        // photograph the slide no longer has. photoAssetId IS photoAssetIds[0]
        // (see designPost.ts), so null is the honest answer for slot 1 empty.
        backgroundAssetId: result.slide.photoAssetId ?? null,
        // The redesign is free to come back with TWO photographs -- the model
        // is taught {{PHOTO:2}} and a comparison is the obvious thing to reach
        // for -- and slot 2's id has nowhere but this column to live. Writing
        // only background_asset_id rendered both pictures and remembered one:
        // the next text edit read the list as a single entry and dropped slot 2
        // for good. Null for a one-photograph result, which also clears a stale
        // list left by the markup this redesign just replaced.
        photoAssetIds: serialisePhotoAssetIds(result.slide.photoAssetIds),
        imagePrompt: result.slide.photo || scene,
        // Written alongside the ids for the same reason: this redesign
        // replaced the markup, so a second scene from the markup it replaced
        // would brief a slot that no longer exists. Null for a one-scene
        // result, which is also how a stale list clears.
        photoScenes: serialisePhotoScenes(result.slide.photoScenes),
      });
      const after = getCarousel(carousel.id);
      return NextResponse.json({
        ok: true,
        slide: after?.slides.find((s) => s.id === slide.id) ?? null,
      });
    } catch (err) {
      if (err instanceof AiCapError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 429 });
      }
      const message =
        err instanceof Error ? err.message : "Couldn't redesign the slide around the photo.";
      console.error("[slide-photo] redesign-with-photo failed:", err);
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  // The slide's WHOLE cast of photographs, with one part recast. A swap that
  // knew only about the picture it was changing re-rendered a two-photograph
  // slide with the other slot empty, and wrote that render onto the row.
  //
  // The list is padded to reach the slot when the slide has never had one
  // there (a second slot in the markup that no photograph has filled yet), so
  // slot 1 keeps index 0 whatever order the operator works in.
  //
  // It is then cut to the slots the markup ACTUALLY has, because the stored
  // list can outlive the markup: a redesign that comes back with one
  // photograph leaves the old "[7,9]" behind, and writing it forward kept a
  // photograph for a slot nothing renders -- and made a one-photograph slide
  // store a list at all, which is the case serialisePhotoAssetIds exists to
  // keep as null. slots is non-empty here: markup with no slot at all
  // returned from the redesign branch above.
  const slotCount = slots[slots.length - 1];
  const nextIds = parsePhotoAssetIds(slide.photoAssetIds, slide.backgroundAssetId);
  while (nextIds.length < slotCount) nextIds.push(null);
  nextIds.length = slotCount;
  nextIds[slot - 1] = photo.id;

  // Every slot the markup asks for gets a photograph, including the ones this
  // swap is not touching.
  //
  // A slot left null does not render as "no picture": fillPhotoSlots removes
  // its <img> entirely, so a composition built around two photographs comes
  // back with a HOLE where the second one belongs -- the label still there,
  // the picture gone. That is what an operator saw after picking a photograph
  // for the top half of an infrared/HBOT comparison: the bottom half went
  // blank, because the stored list had never covered slot 2 and the padding
  // above filled it with null.
  //
  // An unfilled slot takes one from the library, preferring a picture not
  // already on this slide so a comparison shows two things rather than one
  // thing twice. Only slots the markup actually has are filled -- the list
  // was cut to those above -- and a deliberate clear never reaches here,
  // because a designed slide's clear returns before this branch.
  // Iterated over the markup's OWN slot numbers, never over the padded
  // array's indices: a design that writes {{PHOTO:2}} alone has no slot 1,
  // and index 0 exists there only to keep slot 2 at index 1. Filling it would
  // record a photograph for a slot nothing renders.
  if (slots.some((n) => nextIds[n - 1] == null)) {
    const library = photoChoices();
    for (const n of slots) {
      if (nextIds[n - 1] != null || library.length === 0) continue;
      const unused = library.find((p) => !nextIds.includes(p.id));
      nextIds[n - 1] = (unused ?? library[0]).id;
    }
  }

  // A slot whose id is missing from the library (deleted under the slide)
  // resolves to null and loses its <img>, rather than photoChoiceFor's
  // "any photograph" answer dropping an unrelated picture into it.
  const photos = nextIds.map((id) => (id == null ? null : photoChoiceFor(id)));

  try {
    // The whole recipe -- grade, substitute, render, stamp, measure, store --
    // behind one call. The overflow it measures has nowhere to go in this
    // route's response shape yet; it is computed all the same, because the
    // alternative is a render path that cannot tell a clipped slide from a
    // clean one.
    const isArchetype = Boolean(slide.archetypeSpec);
    const { filename: renderFilename } = await renderDesignedSlide({
      html: slide.designHtml,
      aspectRatio: slide.aspectRatio,
      photos,
      logoPath: carousel.showLogo ? resolveLogoPath() : null,
      system,
      gradePerSlot: isArchetype,
      photoGradeOverride: isArchetype ? archetypePhotoGrade(system) : undefined,
    });
    // designHtml is untouched: the placeholder is the source of truth, and the
    // photograph is what it resolves to. Storing the resolved markup would bake
    // a data URI into the row and make the next change impossible.
    updateSlide(slide.id, {
      renderFilename,
      // Both columns in one call, so they cannot disagree. background_asset_id
      // is slot 1's home and photo_asset_ids is the rest; writing only the
      // former left a stale [a,b] in the list, and the text-edit route prefers
      // the list -- so the operator's swap was silently reverted the next time
      // they changed a word.
      backgroundAssetId: nextIds[0] ?? null,
      photoAssetIds: serialisePhotoAssetIds(nextIds),
      // scene is only ever set on the one-shot { generate } path above; a
      // plain { assetId } swap -- what the dialog's own step 2 now sends --
      // reaches here with scene still "", so this is a no-op for it and
      // imagePrompt is left as the slide already had it.
      //
      // Slot 1 only: image_prompt is SLOT 1's scene (lib/image/photoScenes),
      // so recording a brief generated for slot 2 there would hand slot 2's
      // scene to slot 1 the next time anything read it.
      ...(scene && slot === 1 && !slide.imagePrompt ? { imagePrompt: scene } : {}),
    });

    const after = getCarousel(carousel.id);
    return NextResponse.json({
      ok: true,
      slide: after?.slides.find((s) => s.id === slide.id) ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Couldn't render the slide.";
    console.error("[slide-photo] render failed:", err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

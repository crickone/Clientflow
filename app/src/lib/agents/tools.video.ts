import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getVenueType } from "@/lib/settings";
import { getLibraryAsset } from "@/lib/image/library";
import { listClips } from "@/lib/video/brollLibrary";
import {
  createProject,
  getAssets,
  getProject,
  listProjects,
  runPlan,
  runRender,
  runTranscription,
  updateProjectFields,
} from "@/lib/video/projects";
import { copyLibraryClipIntoProject, saveClips } from "@/lib/video/saveClips";
import { listTracks } from "@/lib/video/music";
import { CAPTION_FONTS } from "@/lib/video/captions";
import { synthesizeTimeline } from "@/lib/video/firstCut";
import {
  DEFAULT_VIDEO_EDIT_CONFIG,
  parseVideoEditConfig,
  parseVisionSummary,
} from "@/lib/video/styleModel";
import { outputDuration, parseTimeline } from "@/lib/video/timeline";
import {
  applyAiVideoEditPlan,
  type ProjectEditableFields,
} from "@/lib/video/aiEditModel";
import { runAiVideoEdit } from "@/lib/ai/video/aiEditDirector";
import type { Transcript } from "@/lib/ai/transcribe";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";

function projectUrl(id: number): string {
  return `/content-studio/videos/${id}`;
}

export const VIDEO_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_video_projects",
    description:
      "List the business's Content Studio video projects (newest first): id, name, status (transcribing, planning, transcribed, rendering, rendered, failed), aspect ratio, target length, B-roll count, colour grade, caption style, hook title, editor link, and whether a finished MP4 is rendered.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Maximum projects to return (1-30, default 15).",
        },
      },
    },
    category: "content",
    stepLabel: "Checking video projects",
    run: (ctx, input) => listVideoProjectsTool(ctx, input),
  }),

  defineTool({
    name: "get_video_project",
    description:
      "Read one Content Studio video project in full: status, spoken transcript with sentence timestamps, attached main + B-roll clips, current B-roll cutaways on the timeline, colour grade, caption style, hook banner, lower-third, end card, music, and output video link when rendered.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "integer",
          description: "Numeric video project id (from list_video_projects).",
        },
      },
      required: ["projectId"],
    },
    category: "content",
    stepLabel: "Reading video project",
    run: (ctx, input) => getVideoProjectTool(ctx, input),
  }),

  defineTool({
    name: "list_video_library_clips",
    description:
      "List reusable video clips in this business's Content Studio Media Library, grouped by folder (e.g. 'B-roll / HBOT', 'B-roll / Infrared'). Use this before creating a video project from a library clip or pulling specific folder B-roll into an edit.",
    inputSchema: {
      type: "object",
      properties: {
        folder: {
          type: "string",
          description: "Optional case-insensitive folder filter (e.g. 'HBOT', 'Infrared', 'Massage').",
        },
      },
    },
    category: "content",
    stepLabel: "Browsing video library",
    run: (ctx, input) => listVideoLibraryClipsTool(ctx, input),
  }),

  defineTool({
    name: "create_video_project",
    description:
      "Create a new Content Studio video project from a video already in the studio's Media Library (either by libraryAssetId from a chat attachment like [Attached to the library: ... — video #id] or by libraryFilename from list_video_library_clips). Automatically runs ElevenLabs Scribe v2 transcription, auto-matches studio B-roll from library folders (unless specific brollFilenames/brollFolder are supplied or autoPickLibraryBroll is false), vision analysis, and AI cut planning in the background.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Project title (e.g. 'Christmas Vouchers Reel')." },
        libraryAssetId: {
          type: "integer",
          description: "Library video asset id (from chat attachment or Media Library).",
        },
        libraryFilename: {
          type: "string",
          description: "Library clip filename (from list_video_library_clips) if libraryAssetId is not provided.",
        },
        aspectRatio: {
          type: "string",
          enum: ["9:16", "1:1"],
          description: "9:16 for Reels/TikTok/Shorts (default) or 1:1 for Square feed.",
        },
        targetSeconds: {
          type: "integer",
          description: "Target length in seconds (10-120, default 45).",
        },
        toneNotes: {
          type: "string",
          description: "Optional tone, pacing, or hook instructions for the AI director.",
        },
        brollFolder: {
          type: "string",
          description: "Optional library folder name (e.g. 'HBOT', 'Massage') to pull up to 10 B-roll clips from immediately.",
        },
        brollFilenames: {
          type: "array",
          items: { type: "string" },
          description: "Optional explicit list of library clip filenames to attach as B-roll.",
        },
        autoPickLibraryBroll: {
          type: "boolean",
          description: "When true (default) and no B-roll is explicitly passed, AI automatically matches B-roll from this studio's library folders to the spoken script.",
        },
      },
      required: ["name"],
    },
    category: "content",
    stepLabel: "Creating video project",
    write: {
      label: "Create video project",
      summarize: ({ v, input }) => {
        const name = v("name") || "Untitled video";
        const ratio = v("aspectRatio") || "9:16";
        const folder = v("brollFolder");
        const extra = folder
          ? ` with ${folder} B-roll`
          : input.autoPickLibraryBroll === false
            ? " (no B-roll)"
            : " with auto-matched library B-roll";
        return `Create ${ratio} video project "${name}"${extra}`;
      },
    },
    run: (ctx, input) => createVideoProjectTool(ctx, input),
  }),

  defineTool({
    name: "edit_video_project",
    description:
      "Apply natural-language AI video edits to an existing Content Studio video project (using the same director engine as 'Ask AI to Edit'): colour grades, caption styles/fonts/accent colours, hook title banners, lower-thirds, branded CTA end cards, top progress bar, music track/volume, voice polish, punch-in zooms, B-roll dissolves, trimming/removing spoken lines, or adding/removing B-roll cutaways. Optionally pulls fresh B-roll clips from a named studio library folder first.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "integer", description: "Video project id to edit." },
        instruction: {
          type: "string",
          description: "Clear plain-English editing brief (e.g. 'Apply warm luxury grade, add a lower-third for Optimal Health Clonmel, enable the branded end card, add a progress bar, and remove the opening mic check').",
        },
        addBrollFromFolder: {
          type: "string",
          description: "Optional studio library folder name (e.g. 'HBOT', 'Infrared') to copy up to 6 clips from into the project before applying the edit.",
        },
      },
      required: ["projectId", "instruction"],
    },
    category: "content",
    stepLabel: "Editing video project",
    write: {
      label: "Edit video project",
      summarize: ({ v }) => {
        const id = v("projectId") || "?";
        const note = v("instruction").slice(0, 90);
        return note
          ? `Edit video #${id}: ${note}`
          : `Edit video project #${id}`;
      },
    },
    run: (ctx, input) => editVideoProjectTool(ctx, input),
  }),

  defineTool({
    name: "replan_video_project",
    description:
      "Re-run ElevenLabs Scribe v2 transcription (when retranscribe is true) and/or re-run AI B-roll matching & cut planning on a Content Studio video project. Automatically pulls matching B-roll clips from this studio's Media Library if the project has none. Set autoStoryCut: true to reorder sentences hook-first and remove retakes/filler.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "integer", description: "Video project id." },
        retranscribe: {
          type: "boolean",
          description: "When true, re-transcribes audio with ElevenLabs Scribe v2 + tenant keyterms before re-planning.",
        },
        autoStoryCut: {
          type: "boolean",
          description: "When true, reorders spoken sentences hook-first and trims filler/retakes.",
        },
      },
      required: ["projectId"],
    },
    category: "content",
    stepLabel: "Re-planning video cut",
    write: {
      label: "Re-plan video project",
      summarize: ({ v, input }) => {
        const id = v("projectId") || "?";
        const parts: string[] = [];
        if (input.retranscribe) parts.push("re-transcribe");
        parts.push(input.autoStoryCut ? "hook-first story cut + B-roll plan" : "re-plan B-roll & style");
        return `Video #${id}: ${parts.join(" + ")}`;
      },
    },
    run: (ctx, input) => replanVideoProjectTool(ctx, input),
  }),

  defineTool({
    name: "render_video_project",
    description:
      "Export and render the final MP4 for a Content Studio video project using the broadcast FFmpeg + animated motion-graphics pipeline (colour grade, animated hook banner, animated lower-third, karaoke captions, B-roll dissolves, voice polish, music auto-ducking, animated branded end card). Runs in the background (typically 30-90 seconds); check status with get_video_project.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "integer", description: "Video project id to render." },
      },
      required: ["projectId"],
    },
    category: "content",
    stepLabel: "Rendering video export",
    write: {
      label: "Render video export",
      chatOnly: true,
      summarize: ({ v }) => `Render final MP4 for video project #${v("projectId") || "?"}`,
    },
    run: (ctx, input) => renderVideoProjectTool(ctx, input),
  }),
];

async function listVideoProjectsTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const limit = Math.min(30, Math.max(1, Math.round(Number(input.limit) || 15)));
  const rows = runWithTenant(ctx.tenantId, () => {
    const all = listProjects().slice(0, limit);
    return all.map((p) => {
      const assets = getAssets(p.id);
      const brollCount = assets.filter((a) => a.kind === "broll").length;
      const edit = parseVideoEditConfig(p.editConfigJson);
      const tl = parseTimeline(p.timelineJson);
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        aspectRatio: p.aspectRatio,
        targetSeconds: p.targetSeconds,
        brollAssets: brollCount,
        brollCutawaysPlaced: tl?.brollInserts.length ?? 0,
        colorGrade: edit.colorGrade,
        captionStyle: edit.captionStyle,
        hookTitle: edit.hookTitle,
        rendered: Boolean(p.outputFilename),
        editorUrl: projectUrl(p.id),
        error: p.error,
        updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : null,
      };
    });
  });
  return {
    text: fenceUntrusted(JSON.stringify({ count: rows.length, projects: rows })),
  };
}

async function getVideoProjectTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const projectId = Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return { text: JSON.stringify({ error: "Provide a valid numeric projectId." }) };
  }
  const data = runWithTenant(ctx.tenantId, () => {
    const p = getProject(projectId);
    if (!p) return null;
    const assets = getAssets(projectId);
    const edit = parseVideoEditConfig(p.editConfigJson);
    const tl = parseTimeline(p.timelineJson);
    let transcript: Transcript | null = null;
    if (p.transcriptJson) {
      try {
        transcript = JSON.parse(p.transcriptJson) as Transcript;
      } catch {}
    }
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      error: p.error,
      aspectRatio: p.aspectRatio,
      targetSeconds: p.targetSeconds,
      toneNotes: p.toneNotes,
      editorUrl: projectUrl(p.id),
      downloadUrl: p.outputFilename
        ? `/api/content-studio/projects/${p.id}/output`
        : null,
      editConfig: edit,
      captionFont: p.captionFont,
      musicFilename: p.musicFilename,
      musicVolume: p.musicVolume,
      timelineDurationSec: tl ? Number(outputDuration(tl.mainSegments).toFixed(2)) : null,
      mainSegments: tl?.mainSegments ?? [],
      brollInserts: tl?.brollInserts ?? [],
      assets: assets.map((a) => ({
        id: a.id,
        kind: a.kind,
        originalName: a.originalName,
        durationSeconds: a.durationSeconds,
        width: a.width,
        height: a.height,
        visionSummary: parseVisionSummary(a.visionSummary),
      })),
      transcript: transcript
        ? {
            durationSeconds: transcript.durationSeconds,
            text: transcript.text,
            segments: transcript.segments,
          }
        : null,
    };
  });
  if (!data) {
    return { text: JSON.stringify({ error: `Video project #${projectId} not found.` }) };
  }
  return { text: fenceUntrusted(JSON.stringify(data)) };
}

async function listVideoLibraryClipsTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const folderFilter = String(input.folder || "").trim().toLowerCase();
  const payload = await runWithTenant(ctx.tenantId, async () => {
    const clips = await listClips();
    const filtered = folderFilter
      ? clips.filter((c) => {
          const cat = (c.category || "Unfiled").toLowerCase();
          return cat.includes(folderFilter) || c.label.toLowerCase().includes(folderFilter);
        })
      : clips;

    const byFolder = new Map<
      string,
      Array<{ filename: string; label: string; durationSeconds: number | null }>
    >();
    for (const c of filtered) {
      const key = c.category || "Unfiled";
      const list = byFolder.get(key) ?? [];
      list.push({
        filename: c.filename,
        label: c.label,
        durationSeconds: c.durationSeconds,
      });
      byFolder.set(key, list);
    }

    const folders = [...byFolder.entries()].map(([folder, items]) => ({
      folder,
      clipCount: items.length,
      sampleClips: items.slice(0, 12),
    }));

    return {
      totalClips: filtered.length,
      folderCount: folders.length,
      folders,
    };
  });
  return { text: fenceUntrusted(JSON.stringify(payload)) };
}

async function createVideoProjectTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const name = String(input.name || "").trim();
  if (!name) return { text: JSON.stringify({ error: "Project name is required." }) };

  const aspectRatio = input.aspectRatio === "1:1" ? "1:1" : "9:16";
  const targetSeconds = Math.max(
    10,
    Math.min(120, Math.round(Number(input.targetSeconds) || 45)),
  );
  const toneNotes = String(input.toneNotes || "").trim() || null;
  const autoPickLibraryBroll = input.autoPickLibraryBroll !== false;

  return runWithTenant(ctx.tenantId, async () => {
    let mainFilename = String(input.libraryFilename || "").trim() || null;
    if (!mainFilename && input.libraryAssetId != null) {
      const asset = getLibraryAsset(Number(input.libraryAssetId));
      if (!asset || asset.kind !== "video") {
        return {
          text: JSON.stringify({
            error: `Library video #${input.libraryAssetId} was not found.`,
          }),
        };
      }
      mainFilename = asset.filename;
    }
    if (!mainFilename) {
      return {
        text: JSON.stringify({
          error:
            "Provide libraryAssetId (from an attached video) or libraryFilename (from list_video_library_clips) for the main video.",
        }),
      };
    }

    const explicitBroll = Array.isArray(input.brollFilenames)
      ? input.brollFilenames.map((v) => String(v).trim()).filter(Boolean)
      : [];

    const folderQuery = String(input.brollFolder || "").trim().toLowerCase();
    if (folderQuery && explicitBroll.length === 0) {
      const clips = await listClips();
      const matched = clips
        .filter((c) => {
          if (c.filename === mainFilename) return false;
          const cat = (c.category || "").toLowerCase();
          return cat.includes(folderQuery) || c.label.toLowerCase().includes(folderQuery);
        })
        .slice(0, 10);
      for (const m of matched) explicitBroll.push(m.filename);
    }

    const project = createProject({
      name,
      aspectRatio,
      targetSeconds,
      toneNotes,
    });

    if (!autoPickLibraryBroll) {
      updateProjectFields(project.id, {
        editConfigJson: JSON.stringify({
          ...DEFAULT_VIDEO_EDIT_CONFIG,
          autoPickLibraryBroll: false,
        }),
      });
    }

    try {
      await saveClips(project.id, ctx.tenantId, {
        libraryMain: mainFilename,
        broll: [],
        libraryBroll: explicitBroll,
      });
    } catch (err) {
      return {
        text: JSON.stringify({
          error: err instanceof Error ? err.message : "Failed to copy clips into project.",
        }),
      };
    }

    runTranscription(project.id);

    return {
      text: JSON.stringify({
        ok: true,
        projectId: project.id,
        name: project.name,
        status: "transcribing",
        attachedBrollCount: explicitBroll.length,
        autoMatchLibraryBroll: explicitBroll.length === 0 && autoPickLibraryBroll,
        editorUrl: projectUrl(project.id),
        note: "ElevenLabs Scribe v2 transcription, B-roll matching, and AI cut planning are running in the background (~30-60s). Call get_video_project to check progress.",
      }),
    };
  });
}

async function editVideoProjectTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const projectId = Number(input.projectId);
  const instruction = String(input.instruction || "").trim();
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return { text: JSON.stringify({ error: "Provide a valid projectId." }) };
  }
  if (!instruction) {
    return { text: JSON.stringify({ error: "Provide an editing instruction." }) };
  }

  return runWithTenant(ctx.tenantId, async () => {
    const project = getProject(projectId);
    if (!project) {
      return { text: JSON.stringify({ error: `Video project #${projectId} not found.` }) };
    }
    if (
      project.status === "transcribing" ||
      project.status === "planning" ||
      project.status === "rendering"
    ) {
      return {
        text: JSON.stringify({
          error: `Video project #${projectId} is currently "${project.status}". Wait for that step to finish before editing.`,
        }),
      };
    }
    if (!project.transcriptJson) {
      return {
        text: JSON.stringify({
          error: `Video project #${projectId} has no transcript yet. Run replan_video_project with retranscribe: true first.`,
        }),
      };
    }

    const addedFromFolder: string[] = [];
    const folderQuery = String(input.addBrollFromFolder || "").trim().toLowerCase();
    if (folderQuery) {
      const existingNames = new Set(getAssets(projectId).map((a) => a.originalName.toLowerCase()));
      const clips = await listClips();
      const matched = clips
        .filter((c) => {
          if (existingNames.has(c.label.toLowerCase())) return false;
          const cat = (c.category || "").toLowerCase();
          return cat.includes(folderQuery) || c.label.toLowerCase().includes(folderQuery);
        })
        .slice(0, 6);
      for (const m of matched) {
        const id = await copyLibraryClipIntoProject(projectId, ctx.tenantId, m.filename, "broll");
        if (id != null) addedFromFolder.push(m.label);
      }
    }

    let transcript: Transcript;
    try {
      transcript = JSON.parse(project.transcriptJson) as Transcript;
    } catch {
      return { text: JSON.stringify({ error: "Stored transcript is unreadable." }) };
    }

    const assets = getAssets(projectId);
    const mainAsset = assets.find((a) => a.kind === "main") ?? null;
    const brollAssets = assets.filter(
      (a) =>
        a.kind === "broll" &&
        !!a.filename &&
        a.genStatus !== "generating" &&
        a.genStatus !== "failed",
    );
    const timeline =
      parseTimeline(project.timelineJson) ?? synthesizeTimeline(project, transcript);
    const editConfig = parseVideoEditConfig(project.editConfigJson);
    const fields: ProjectEditableFields = {
      captionFont: project.captionFont,
      musicFilename: project.musicFilename,
      musicVolume: project.musicVolume,
      showIntroOutro: project.showIntroOutro,
      introDurationSec: project.introDurationSec,
    };

    const profile = getBusinessProfile();
    const businessContact = [profile.website, profile.phone].filter(Boolean).join(" · ");
    const musicTracks = listTracks().map((t) => ({ filename: t.filename, label: t.label }));

    const aiResult = await runAiVideoEdit({
      tenantId: ctx.tenantId,
      instruction,
      transcript,
      timeline,
      editConfig,
      fields,
      mainAsset: mainAsset
        ? {
            assetId: mainAsset.id,
            originalName: mainAsset.originalName,
            durationSeconds: mainAsset.durationSeconds ?? transcript.durationSeconds,
          }
        : null,
      brollAssets: brollAssets.map((b) => ({
        assetId: b.id,
        originalName: b.originalName,
        durationSeconds: b.durationSeconds ?? 0,
        visionSummary: parseVisionSummary(b.visionSummary),
      })),
      businessName: profile.businessName || "Your Studio",
      businessContact,
      musicTracks,
      venueType: getVenueType(),
    });

    if (!aiResult.ok) {
      return { text: JSON.stringify({ error: aiResult.error }) };
    }

    const applied = applyAiVideoEditPlan({
      plan: aiResult.plan,
      transcript,
      currentTimeline: timeline,
      currentEditConfig: editConfig,
      currentFields: fields,
      mainDurationSec: mainAsset?.durationSeconds ?? transcript.durationSeconds,
      mainAssetId: mainAsset?.id ?? null,
      validBrollAssets: brollAssets.map((b) => {
        const vs = parseVisionSummary(b.visionSummary);
        return {
          id: b.id,
          durationSeconds: b.durationSeconds ?? 0,
          ...(vs ? { bestStartSec: vs.bestStartSec } : {}),
        };
      }),
      validCaptionFonts: CAPTION_FONTS.map((f) => f.name),
      validMusicFilenames: musicTracks.map((t) => t.filename),
    });

    updateProjectFields(projectId, {
      timelineJson: JSON.stringify(applied.timeline),
      editConfigJson: JSON.stringify(applied.editConfig),
      ...applied.fieldsPatch,
    });

    return {
      text: JSON.stringify({
        ok: true,
        projectId,
        summary: aiResult.plan.summary,
        appliedChanges: applied.appliedChanges,
        addedFromFolder,
        timelineDurationSec: Number(outputDuration(applied.timeline.mainSegments).toFixed(2)),
        brollCutawaysCount: applied.timeline.brollInserts.length,
        editConfig: applied.editConfig,
        v2vSuggestion: applied.v2vSuggestion,
        editorUrl: projectUrl(projectId),
        note: "Edits are saved to the project timeline. Call render_video_project when ready to export the final MP4.",
      }),
    };
  });
}

async function replanVideoProjectTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const projectId = Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return { text: JSON.stringify({ error: "Provide a valid projectId." }) };
  }
  const retranscribe = Boolean(input.retranscribe);
  const autoStoryCut =
    typeof input.autoStoryCut === "boolean" ? input.autoStoryCut : undefined;

  return runWithTenant(ctx.tenantId, () => {
    const project = getProject(projectId);
    if (!project) {
      return { text: JSON.stringify({ error: `Video project #${projectId} not found.` }) };
    }
    if (
      project.status === "transcribing" ||
      project.status === "planning" ||
      project.status === "rendering"
    ) {
      return {
        text: JSON.stringify({
          error: `Video project #${projectId} is already "${project.status}". Wait for that step to finish.`,
        }),
      };
    }

    if (retranscribe) {
      runTranscription(projectId);
      return {
        text: JSON.stringify({
          ok: true,
          projectId,
          status: "transcribing",
          editorUrl: projectUrl(projectId),
          note: "Re-transcribing with ElevenLabs Scribe v2 + tenant keyterms and re-planning B-roll in the background (~30-60s).",
        }),
      };
    }

    if (!project.transcriptJson) {
      return {
        text: JSON.stringify({
          error: "Project has no transcript yet. Call replan_video_project with retranscribe: true.",
        }),
      };
    }

    runPlan(projectId, { autoStoryCut });
    return {
      text: JSON.stringify({
        ok: true,
        projectId,
        status: "planning",
        autoStoryCut: autoStoryCut ?? false,
        editorUrl: projectUrl(projectId),
        note: "AI B-roll matching and cut planning are running in the background (~20-45s). Call get_video_project to inspect the finished plan.",
      }),
    };
  });
}

async function renderVideoProjectTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const projectId = Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return { text: JSON.stringify({ error: "Provide a valid projectId." }) };
  }
  return runWithTenant(ctx.tenantId, () => {
    const project = getProject(projectId);
    if (!project) {
      return { text: JSON.stringify({ error: `Video project #${projectId} not found.` }) };
    }
    if (
      project.status === "transcribing" ||
      project.status === "planning" ||
      project.status === "rendering"
    ) {
      return {
        text: JSON.stringify({
          error: `Video project #${projectId} is currently "${project.status}". Wait until it finishes before rendering.`,
        }),
      };
    }
    runRender(projectId);
    return {
      text: JSON.stringify({
        ok: true,
        projectId,
        status: "rendering",
        editorUrl: projectUrl(projectId),
        downloadUrl: `/api/content-studio/projects/${projectId}/output`,
        note: "Final MP4 render started in the background (~30-90s). Once status reaches 'rendered', the video is ready to watch or download on the editor page.",
      }),
    };
  });
}

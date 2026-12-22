import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { getLibraryAsset } from "@/lib/image/library";
import { listClips } from "@/lib/video/brollLibrary";
import {
  applyConversationalAiEdit,
  canEditProject,
  canPlanProject,
  canRenderProject,
  canTranscribeProject,
  createProjectWithClips,
  getAssets,
  getProject,
  listProjects,
  runPlan,
  runRender,
  runTranscription,
} from "@/lib/video/projects";
import { filterReadyAssets } from "@/lib/video/readyAssets";
import { copyLibraryClipIntoProject } from "@/lib/video/saveClips";
import {
  parseVideoEditConfig,
  parseVisionSummary,
} from "@/lib/video/styleModel";
import { outputDuration, parseTimeline } from "@/lib/video/timeline";
import type { Transcript } from "@/lib/ai/transcribe";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { normalizeVideoStyle } from "@/lib/ai/video/videoIdeas.model";
import { createAndQueueLibraryReel } from "@/lib/video/libraryReel";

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
    name: "create_library_video",
    description:
      "Create and automatically render a complete Content Studio video (9:16 Reel or 1:1 Square) directly from this business's Content Library clips and photos — NO talking-to-camera clip needed. Supports two styles: 'text_music' (fast-cut B-roll + bold timed on-screen beats + music + hook banner + branded end card) or 'voiceover' (scripted AI voiceover with ElevenLabs narration + karaoke captions + auto-ducked music + matched B-roll + branded end card). Falls back to smoothly animating matching library photos when video clips are scarce. Opens in the full Video Editor so the operator can still tweak clips, captions, or music afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description:
            "What the video is about — include the hook, key points to teach, or concrete offer/angle.",
        },
        name: {
          type: "string",
          description: "Optional short title for the project in Content Studio.",
        },
        style: {
          type: "string",
          enum: ["text_music", "voiceover"],
          description:
            "'text_music' (default: bold timed on-screen text beats + royalty-free music) or 'voiceover' (AI narration + karaoke captions + auto-ducked music).",
        },
        aspectRatio: {
          type: "string",
          enum: ["9:16", "1:1"],
          description: "9:16 for Reels/TikTok/Shorts (default) or 1:1 for Square feed.",
        },
        targetSeconds: {
          type: "integer",
          description: "Target length in seconds (15–60, default 25).",
        },
        voicePreset: {
          type: "string",
          enum: ["calm_female", "natural_female", "confident_male", "friendly_male"],
          description: "Optional narrator voice when style is 'voiceover'.",
        },
        preferredFolder: {
          type: "string",
          description:
            "Optional Content Library folder name to pull footage from first (e.g. 'HBOT', 'Infrared', 'Massage').",
        },
        toneNotes: {
          type: "string",
          description: "Optional pacing, tone, or call-to-action instructions.",
        },
      },
      required: ["topic"],
    },
    category: "content",
    stepLabel: "Building video from library",
    write: {
      label: "Create library video",
      summarize: ({ v }) => {
        const title = v("name") || v("topic").slice(0, 64) || "Untitled video";
        const style = v("style") === "voiceover" ? "AI voiceover" : "music + text";
        const ratio = v("aspectRatio") || "9:16";
        const secs = v("targetSeconds") || "25";
        const folder = v("preferredFolder");
        return `Create ${ratio} ${secs}s ${style} video "${title}"${folder ? ` from ${folder}` : " from Content Library"}`;
      },
    },
    run: (ctx, input) => createLibraryVideoTool(ctx, input),
  }),

  defineTool({
    name: "create_video_project",
    description:
      "Create a new Content Studio video project from a SPOKEN / talking-to-camera video in the Media Library (either by libraryAssetId from a chat attachment or libraryFilename from list_video_library_clips). Automatically transcribes speech, matches studio B-roll from library folders, and plans cuts in the background. Do NOT use this for silent B-roll-only reels (use run_sandbox_task with sourceFolder instead, as transcription requires spoken audio).",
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
      const brollCount = filterReadyAssets(assets, "broll").length;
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
      Array<{
        assetId: number | null;
        filename: string;
        label: string;
        durationSeconds: number | null;
        width: number | null;
        height: number | null;
      }>
    >();
    for (const c of filtered) {
      const key = c.category || "Unfiled";
      const list = byFolder.get(key) ?? [];
      list.push({
        assetId: c.assetId ?? null,
        filename: c.filename,
        label: c.label,
        durationSeconds: c.durationSeconds,
        width: c.width,
        height: c.height,
      });
      byFolder.set(key, list);
    }

    const folders = [...byFolder.entries()].map(([folder, items]) => ({
      folder,
      clipCount: items.length,
      sampleClips: items.slice(0, 20),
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

    let project;
    try {
      project = await createProjectWithClips(
        {
          name,
          aspectRatio,
          targetSeconds,
          toneNotes,
          autoPickLibraryBroll,
        },
        {
          libraryMain: mainFilename,
          broll: [],
          libraryBroll: explicitBroll,
        },
      );
    } catch (err) {
      return {
        text: JSON.stringify({
          error:
            err instanceof Error
              ? err.message
              : "Failed to copy clips into project.",
        }),
      };
    }

    runTranscription(project.id);

    return {
      text: JSON.stringify({
        ok: true,
        result: `Started video project "${project.name}"${explicitBroll.length > 0 ? ` with ${explicitBroll.length} B-roll clips` : ""} — transcribing and planning cuts now.`,
        projectId: project.id,
        name: project.name,
        status: "transcribing",
        attachedBrollCount: explicitBroll.length,
        autoMatchLibraryBroll: explicitBroll.length === 0 && autoPickLibraryBroll,
        editorUrl: projectUrl(project.id),
        note: "Transcription, B-roll matching, and cut planning are running in the background (~30-60s). Call get_video_project to check progress.",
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
      return {
        text: JSON.stringify({ error: `Video project #${projectId} not found.` }),
      };
    }
    const editCheck = canEditProject(project);
    if (!editCheck.ok) {
      return { text: JSON.stringify({ error: editCheck.error }) };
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
      const existingNames = new Set(
        getAssets(projectId).map((a) => a.originalName.toLowerCase()),
      );
      const clips = await listClips();
      const matched = clips
        .filter((c) => {
          if (existingNames.has(c.label.toLowerCase())) return false;
          const cat = (c.category || "").toLowerCase();
          return (
            cat.includes(folderQuery) ||
            c.label.toLowerCase().includes(folderQuery)
          );
        })
        .slice(0, 6);
      for (const m of matched) {
        const id = await copyLibraryClipIntoProject(
          projectId,
          ctx.tenantId,
          m.filename,
          "broll",
        );
        if (id != null) addedFromFolder.push(m.label);
      }
    }

    const result = await applyConversationalAiEdit(projectId, instruction, {
      persist: true,
    });

    if (!result.ok) {
      return { text: JSON.stringify({ error: result.error }) };
    }

    return {
      text: JSON.stringify({
        ok: true,
        result: result.summary || `Updated video project #${projectId}.`,
        projectId,
        summary: result.summary,
        appliedChanges: result.appliedChanges,
        addedFromFolder,
        timelineDurationSec: Number(
          outputDuration(result.timeline.mainSegments).toFixed(2),
        ),
        brollCutawaysCount: result.timeline.brollInserts.length,
        editConfig: result.editConfig,
        v2vSuggestion: result.v2vSuggestion,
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
      return {
        text: JSON.stringify({ error: `Video project #${projectId} not found.` }),
      };
    }

    if (retranscribe) {
      const check = canTranscribeProject(project);
      if (!check.ok) {
        return { text: JSON.stringify({ error: check.error }) };
      }
      runTranscription(projectId);
      return {
        text: JSON.stringify({
          ok: true,
          result: `Re-transcribing and re-planning video project #${projectId}.`,
          projectId,
          status: "transcribing",
          editorUrl: projectUrl(projectId),
          note: "Re-transcribing and re-planning B-roll in the background (~30-60s).",
        }),
      };
    }

    const check = canPlanProject(project);
    if (!check.ok) {
      const error =
        !project.transcriptJson && check.status === 400
          ? "This clip has no spoken transcript yet — re-transcribe if it has speech, or use a motion-graphics B-roll reel instead."
          : check.error;
      return { text: JSON.stringify({ error }) };
    }

    runPlan(projectId, { autoStoryCut });
    return {
      text: JSON.stringify({
        ok: true,
        result: `Re-planning B-roll and cuts for video project #${projectId}.`,
        projectId,
        status: "planning",
        autoStoryCut: autoStoryCut ?? false,
        editorUrl: projectUrl(projectId),
        note: "B-roll matching and cut planning are running in the background (~20-45s). Call get_video_project to inspect the finished plan.",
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
      return {
        text: JSON.stringify({ error: `Video project #${projectId} not found.` }),
      };
    }
    const check = canRenderProject(project);
    if (!check.ok) {
      return { text: JSON.stringify({ error: check.error }) };
    }
    runRender(projectId);
    return {
      text: JSON.stringify({
        ok: true,
        result: `Started rendering "${project.name}" — your finished MP4 will be ready shortly.`,
        projectId,
        status: "rendering",
        editorUrl: projectUrl(projectId),
        downloadUrl: `/api/content-studio/projects/${projectId}/output`,
        note: "Final MP4 render started in the background (~30-90s). Once status reaches 'rendered', the video is ready to watch or download on the editor page.",
      }),
    };
  });
}

async function createLibraryVideoTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const topic = typeof input.topic === "string" ? input.topic.trim() : "";
  if (!topic) {
    return { text: JSON.stringify({ error: "Provide a topic for the video." }) };
  }
  const name = typeof input.name === "string" ? input.name.trim() || undefined : undefined;
  const style = normalizeVideoStyle(input.style);
  const aspectRatio = input.aspectRatio === "1:1" ? "1:1" : "9:16";
  const rawSeconds = Number(input.targetSeconds ?? (style === "voiceover" ? 30 : 20));
  const targetSeconds = Number.isFinite(rawSeconds)
    ? Math.max(15, Math.min(60, Math.round(rawSeconds)))
    : 25;
  const voicePreset =
    typeof input.voicePreset === "string" && input.voicePreset.trim()
      ? input.voicePreset.trim()
      : null;
  const preferredFolder =
    typeof input.preferredFolder === "string" && input.preferredFolder.trim()
      ? input.preferredFolder.trim()
      : null;
  const toneNotes =
    typeof input.toneNotes === "string" && input.toneNotes.trim()
      ? input.toneNotes.trim()
      : null;

  try {
    const created = await runWithTenant(ctx.tenantId, () =>
      createAndQueueLibraryReel({
        topic,
        name,
        style,
        aspectRatio,
        targetSeconds,
        voicePreset,
        preferredFolder,
        toneNotes,
      }),
    );
    return {
      text: JSON.stringify({
        ok: true,
        result: `Building "${created.name}" (${aspectRatio}, ~${targetSeconds}s, ${style === "voiceover" ? "AI voiceover + captions" : "music + on-screen text"}) from your Content Library.`,
        projectId: created.projectId,
        name: created.name,
        style,
        aspectRatio,
        targetSeconds,
        status: "planning",
        editorUrl: projectUrl(created.projectId),
        note: "Adonis is scripting the scenes, matching your Content Library clips/photos, adding music/captions, and rendering the final MP4 in the background (~45-90s). Check progress with get_video_project.",
      }),
    };
  } catch (err) {
    return {
      text: JSON.stringify({
        error: err instanceof Error ? err.message : "Could not start building the library video.",
      }),
    };
  }
}

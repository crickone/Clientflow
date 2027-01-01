import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { getAssets, getProject } from "@/lib/video/projects";
import { ProjectDetail } from "@/components/content-studio/ProjectDetail";
import { VideoEditor } from "@/components/content-studio/editor/VideoEditor";
import { parseTimeline, resolveProjectTimeline } from "@/lib/video/timeline";
import { CAPTION_FONTS } from "@/lib/video/captions";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getDesignSystem } from "@/lib/design/system";
import { getTheme, getVenueType } from "@/lib/settings";
import { resolveVideoBrandStyle } from "@/lib/video/brandStyle";
import type { Transcript } from "@/lib/ai/transcribe";

export const dynamic = "force-dynamic";

export default async function VideoProjectPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const id = Number(params.id);
  const project = getProject(id);
  if (!project) notFound();
  const assets = getAssets(id);
  const theme = getTheme();
  const profile = getBusinessProfile();
  const brandStyle = resolveVideoBrandStyle({
    designSystem: getDesignSystem(),
    theme,
    venueType: getVenueType(),
  });
  const businessProfile = {
    businessName: profile.businessName,
    phone: profile.phone,
    website: profile.website,
    location: profile.location,
  };

  // Once a transcript exists, the project enters the CapCut-style editor.
  // Before that (uploading / transcribing), keep the original status flow.
  let body;
  if (project.transcriptJson) {
    const transcript = JSON.parse(project.transcriptJson) as Transcript;
    const persisted = parseTimeline(project.timelineJson);
    const timeline = resolveProjectTimeline(project, transcript);
    body = (
      <VideoEditor
        initialProject={project}
        initialAssets={assets}
        initialTimeline={timeline}
        timelinePersisted={Boolean(persisted && persisted.mainSegments.length > 0)}
        transcript={transcript}
        captionFonts={CAPTION_FONTS.map((f) => ({ name: f.name, label: f.label }))}
        brandAccentHex={brandStyle.captionAccentHex}
        brandStyle={brandStyle}
        businessProfile={businessProfile}
      />
    );
  } else {
    body = (
      <ProjectDetail
        initialProject={project}
        initialAssets={assets}
        brandAccentHex={brandStyle.captionAccentHex}
        businessProfile={businessProfile}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={`Video #${project.id}`}
        title={project.name}
        subtitle={`${project.aspectRatio} · ${project.targetSeconds}s target`}
      />
      {body}
    </>
  );
}

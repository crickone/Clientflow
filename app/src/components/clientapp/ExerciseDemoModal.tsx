"use client";

import { ExternalLink } from "lucide-react";

import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { parseYouTubeId, youtubeEmbedUrl } from "@/lib/youtube";

export interface DemoVideoTarget {
  name: string;
  videoUrl: string;
}

/**
 * Mobile-friendly exercise demonstration video player for the client app
 * (program preview and active workout logger). Keeps the member inside their
 * workout without losing set inputs or the running rest timer.
 */
export function ExerciseDemoModal({
  target,
  onClose,
}: {
  target: DemoVideoTarget | null;
  onClose: () => void;
}) {
  const videoId = target ? parseYouTubeId(target.videoUrl) : null;

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={target?.name || "Exercise demo"} width={560}>
        {target && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {videoId ? (
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  paddingTop: "56.25%",
                  borderRadius: "var(--radius)",
                  overflow: "hidden",
                  border: "1px solid var(--hairline)",
                  background: "#000",
                }}
              >
                <iframe
                  src={youtubeEmbedUrl(videoId)}
                  title={`${target.name} demo video`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    border: "none",
                  }}
                />
              </div>
            ) : (
              <div style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                This exercise demo opens in a new tab.
              </div>
            )}
            <a
              href={target.videoUrl}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12.5,
                color: "var(--text-secondary)",
                textDecoration: "none",
                alignSelf: "flex-end",
              }}
            >
              Open video
              <ExternalLink size={12} aria-hidden />
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

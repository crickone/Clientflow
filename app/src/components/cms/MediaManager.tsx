"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { updateAltAction, deleteMediaAction } from "@/app/cms/[siteSlug]/media/actions";

export type MediaItem = {
  id: number;
  url: string;
  originalName: string;
  alt: string;
  mimeType: string;
  source?: "library" | "legacy";
};

export function MediaManager({
  siteSlug,
  items,
  legacyItems = [],
}: {
  siteSlug: string;
  items: MediaItem[];
  legacyItems?: MediaItem[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [, startTransition] = useTransition();

  async function onUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("file", f));
    // Upload directly into the shared CMS library so Visual Studio MediaDrawer
    // and Blog ImagePicker see new uploads immediately.
    const res = await fetch("/api/cms/library", { method: "POST", body: fd });
    setUploading(false);
    if (res.ok) {
      toast.success("Uploaded to website media library");
      router.refresh();
    } else {
      const j = await res.json().catch(() => ({}));
      toast.error(j.error ?? "Upload failed");
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  async function saveAlt(m: MediaItem, alt: string) {
    if (m.source === "legacy") {
      await updateAltAction(siteSlug, m.id, alt);
      toast.success("Alt saved");
      router.refresh();
      return;
    }
    const res = await fetch(`/api/cms/library/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alt }),
    });
    if (res.ok) {
      toast.success("Alt saved");
      router.refresh();
    } else {
      toast.error("Couldn't save alt text");
    }
  }

  async function remove(m: MediaItem) {
    if (!(await confirm({ title: "Delete this image?", destructive: true }))) return;
    if (m.source === "legacy") {
      await deleteMediaAction(siteSlug, m.id);
      router.refresh();
      return;
    }
    const res = await fetch(`/api/cms/library/${m.id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Deleted");
      router.refresh();
    } else {
      toast.error("Couldn't delete image");
    }
  }

  const renderGrid = (list: MediaItem[]) => (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
        gap: 16,
      }}
    >
      {list.map((m) => (
        <Card key={`${m.source ?? "library"}-${m.id}`} style={{ display: "grid", gap: 10 }}>
          <div
            style={{
              aspectRatio: "4/3",
              background: "var(--surface-2)",
              borderRadius: 8,
              overflow: "hidden",
              display: "grid",
              placeItems: "center",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={m.url}
              alt={m.alt}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </div>
          <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
            ID {m.id} · {m.originalName}
          </div>
          <form
            action={async (fd) => {
              await saveAlt(m, String(fd.get("alt") ?? ""));
            }}
            style={{ display: "flex", gap: 6 }}
          >
            <Input name="alt" defaultValue={m.alt} placeholder="Alt text" />
            <Button type="submit" variant="ghost" size="sm">
              Save
            </Button>
          </form>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => startTransition(() => void remove(m))}
          >
            <Trash2 size={14} /> Delete
          </Button>
        </Card>
      ))}
    </div>
  );

  return (
    <div>
      <Card style={{ marginBottom: 20, display: "flex", alignItems: "center", gap: 14 }}>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => onUpload(e.target.files)}
        />
        <Button onClick={() => fileRef.current?.click()} disabled={uploading}>
          <Upload size={15} />
          {uploading ? "Uploading…" : "Upload images"}
        </Button>
        <span style={{ color: "var(--text-tertiary)", fontSize: 13 }}>
          JPEG, PNG, WebP, SVG, GIF — available immediately in Visual Studio and Blog posts
        </span>
      </Card>

      {items.length === 0 ? (
        <p style={{ color: "var(--text-tertiary)" }}>No website media yet.</p>
      ) : (
        renderGrid(items)
      )}

      {legacyItems.length > 0 && (
        <details style={{ marginTop: 28 }}>
          <summary
            style={{
              cursor: "pointer",
              fontSize: 13,
              fontWeight: 500,
              color: "var(--text-secondary)",
              marginBottom: 14,
            }}
          >
            Legacy site-block images ({legacyItems.length}) — referenced by ID in raw page blocks
          </summary>
          {renderGrid(legacyItems)}
        </details>
      )}
    </div>
  );
}

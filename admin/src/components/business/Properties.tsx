"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";

import { notify } from "@/lib/toast";
import { setMetaAction } from "@/app/(console)/gyms/[id]/business-actions";
import { stageLabel } from "@/lib/labels";
import type { PlatformStaffRow, Stage, TenantMeta } from "@/lib/types";

const STAGES: Stage[] = ["trial", "onboarding", "active", "at_risk", "churned", "not_launched", "internal"];

const LABEL_STYLE = {
  fontSize: 12,
  fontWeight: 500,
  color: "var(--text-tertiary)",
} as const;

/** Stage, owner, tags: the strip under the business header. Each control saves on change. */
export function Properties({ tenantId, meta, staff }: { tenantId: number; meta: TenantMeta; staff: PlatformStaffRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [stage, setStage] = useState<string>(meta.stage ?? "");
  const [owner, setOwner] = useState<string>(meta.ownerUserId ? String(meta.ownerUserId) : "");
  const [tag, setTag] = useState("");
  const [tags, setTags] = useState<string[]>(meta.tags);

  useEffect(() => setStage(meta.stage ?? ""), [meta.stage]);
  useEffect(() => setOwner(meta.ownerUserId ? String(meta.ownerUserId) : ""), [meta.ownerUserId]);
  useEffect(() => setTags(meta.tags), [meta.tags]);

  const saveStage = (next: string) => {
    const prev = stage;
    setStage(next);
    start(async () => {
      const r = await setMetaAction(tenantId, { stage: (next || null) as Stage | null });
      if (r.ok) {
        notify.ok("Stage saved");
        router.refresh();
      } else {
        setStage(prev);
        notify.fail(r.error);
      }
    });
  };

  const saveOwner = (next: string) => {
    const prev = owner;
    setOwner(next);
    start(async () => {
      const r = await setMetaAction(tenantId, { ownerUserId: next ? Number(next) : null });
      if (r.ok) {
        notify.ok("Owner saved");
        router.refresh();
      } else {
        setOwner(prev);
        notify.fail(r.error);
      }
    });
  };

  const saveTags = (next: string[], okMsg: string) => {
    const prev = tags;
    setTags(next);
    start(async () => {
      const r = await setMetaAction(tenantId, { tags: next });
      if (r.ok) {
        notify.ok(okMsg);
        router.refresh();
      } else {
        setTags(prev);
        notify.fail(r.error);
      }
    });
  };

  const commitTag = () => {
    const v = tag.trim();
    if (!v) return;
    if (v.length > 30) {
      notify.fail("Tags must be 30 characters or fewer.");
      return;
    }
    if (tags.some((t) => t.toLowerCase() === v.toLowerCase())) {
      setTag("");
      return;
    }
    if (tags.length >= 20) {
      notify.fail("A business can have at most 20 tags.");
      return;
    }
    setTag("");
    saveTags([...tags, v], "Tag added");
  };

  return (
    <div
      className="props"
      style={{
        padding: "14px 16px",
        borderRadius: "var(--radius-lg)",
        background: "var(--surface-1)",
        border: "1px solid var(--hairline)",
        alignItems: "flex-end",
      }}
    >
      <label className="prop">
        <span style={LABEL_STYLE}>Stage</span>
        <select
          className="input"
          value={stage}
          disabled={pending}
          onChange={(e) => saveStage(e.target.value)}
        >
          <option value="">Auto ({stageLabel(meta.stageAuto)})</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {stageLabel(s)}
            </option>
          ))}
        </select>
      </label>

      <label className="prop">
        <span style={LABEL_STYLE}>Owner</span>
        <select
          className="input"
          value={owner}
          disabled={pending}
          onChange={(e) => saveOwner(e.target.value)}
        >
          <option value="">Unassigned</option>
          {staff.map((s) => (
            <option key={s.userId} value={s.userId}>
              {s.name ?? s.email}
            </option>
          ))}
        </select>
      </label>

      <div className="prop prop--tags">
        <span style={LABEL_STYLE}>
          Tags{pending ? " · Saving…" : ""}
        </span>
        <span className="tags">
          {tags.map((t) => (
            <span key={t} className="chip">
              {t}
              <button
                type="button"
                aria-label={`Remove ${t}`}
                disabled={pending}
                onClick={() => saveTags(tags.filter((x) => x !== t), "Tag removed")}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input
              className="input tag-input"
              placeholder="Add tag…"
              maxLength={30}
              disabled={pending}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                commitTag();
              }}
            />
            {tag.trim().length > 0 && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                style={{ height: 30, padding: "0 8px" }}
                disabled={pending}
                onClick={commitTag}
                aria-label="Add tag"
              >
                <Plus size={13} />
              </button>
            )}
          </span>
        </span>
      </div>
    </div>
  );
}

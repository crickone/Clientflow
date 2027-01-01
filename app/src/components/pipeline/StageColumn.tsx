"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, Plus } from "lucide-react";
import { useDroppable } from "@dnd-kit/core";
import { Tooltip } from "@/components/ui/Tooltip";

export interface StageColumnProps {
  stageId: number;
  stage: { name: string; colour: string };
  count: number; // cards shown in this column
  total?: number; // all-time count (shown when it differs from `count`, e.g. won-stage 30d window)
  rail?: boolean; // lapsed / lost render as a slim collapsible rail
  expanded?: boolean;
  onToggle?: () => void;
  addHref?: string;
  children: ReactNode;
}

/**
 * One droppable pipeline column styled in Macro's compact card-column layout:
 * stage dot + title + pill count inside the top of a content-hugging surface,
 * with a quiet `+` quick-add link on the right. `lapsed`/`lost` collapse into
 * a slim vertical drop target that expands on click or drag-over.
 */
export function StageColumn({
  stageId,
  stage,
  count,
  total,
  rail = false,
  expanded = true,
  onToggle,
  addHref,
  children,
}: StageColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: String(stageId) });
  const collapsed = rail && !expanded && !isOver;

  if (collapsed) {
    return (
      <button
        ref={setNodeRef}
        type="button"
        onClick={onToggle}
        title={`${stage.name} (${count})`}
        className="leads-col-rail"
      >
        <span className="leads-col-dot" style={{ background: stage.colour }} />
        <span className="leads-col-rail-name">{stage.name}</span>
        <span className="leads-col-rail-count">{count}</span>
      </button>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className="leads-col"
      data-over={isOver || undefined}
      style={
        isOver
          ? {
              background: `${stage.colour}12`,
              borderColor: `${stage.colour}66`,
            }
          : undefined
      }
    >
      <div className="leads-col-head">
        <span className="leads-col-dot" style={{ background: stage.colour }} />
        <span className="leads-col-name">{stage.name}</span>
        <span className="leads-col-count">
          {total != null && total !== count ? `${count} / ${total}` : count}
        </span>

        <span className="leads-col-head-end">
          {rail && onToggle ? (
            <Tooltip label="Collapse">
              <button
                type="button"
                onClick={onToggle}
                aria-label="Collapse"
                className="leads-col-add"
              >
                <ChevronLeft size={14} />
              </button>
            </Tooltip>
          ) : addHref ? (
            <Tooltip label="Add lead">
              <Link href={addHref} className="leads-col-add" aria-label={`Add lead to ${stage.name}`}>
                <Plus size={14} />
              </Link>
            </Tooltip>
          ) : null}
        </span>
      </div>

      <div className="leads-col-body">
        {count === 0 ? (
          <div className="leads-col-empty">No leads</div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

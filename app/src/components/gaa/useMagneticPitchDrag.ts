"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GaaRoleBadge, GaaRsvpStatus } from "@/lib/gaa/model";

export interface DragPayload {
  /** Present when dragging from an existing pitch or bench jersey slot. */
  sourceSlot: number | null;
  /** Squad player clientId (null for a guest / custom-label token). */
  clientId: number | null;
  playerName: string;
  customLabel?: string | null;
  roleBadge?: GaaRoleBadge | null;
  rsvpStatus?: GaaRsvpStatus | null;
  /** Jersey badge shown while in free flight before snapping onto a dock. */
  originNumber?: number | null;
}

export interface ActiveMagneticDrag extends DragPayload {
  /** Currently magnetized drop slot number, or null when in free flight. */
  magnetSlot: number | null;
  /** Initial viewport position for first-frame paint before pointermove ticks. */
  initialX: number;
  initialY: number;
}

interface DropTargetRect {
  slotNumber: number;
  kind: "pitch" | "bench";
  cx: number;
  cy: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const DRAG_THRESHOLD_PX = 6;
const PITCH_MAGNET_CAPTURE_PX = 76;
const PITCH_MAGNET_RELEASE_PX = 90;
const BENCH_HIT_PAD_PX = 10;
/** How strongly the floating disc pulls onto the magnetized slot center (0 = none, 1 = rigid). */
const MAGNET_PULL = 0.78;

function measureDropTargets(): DropTargetRect[] {
  const els = document.querySelectorAll<HTMLElement>("[data-gaa-drop-slot]");
  const list: DropTargetRect[] = [];
  els.forEach((el) => {
    const slotNumber = Number(el.dataset.gaaDropSlot);
    if (!Number.isFinite(slotNumber)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const kind = el.dataset.gaaDropKind === "bench" ? "bench" : "pitch";
    list.push({
      slotNumber,
      kind,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
    });
  });
  return list;
}

function findMagneticTarget(
  px: number,
  py: number,
  targets: DropTargetRect[],
  currentMagnet: number | null,
): DropTargetRect | null {
  let bestPitch: { target: DropTargetRect; dist: number } | null = null;

  for (const t of targets) {
    if (t.kind === "pitch") {
      const dist = Math.hypot(px - t.cx, py - t.cy);
      const limit =
        currentMagnet === t.slotNumber ? PITCH_MAGNET_RELEASE_PX : PITCH_MAGNET_CAPTURE_PX;
      if (dist <= limit && (!bestPitch || dist < bestPitch.dist)) {
        bestPitch = { target: t, dist };
      }
    }
  }
  if (bestPitch) return bestPitch.target;

  for (const t of targets) {
    if (t.kind === "bench") {
      if (
        px >= t.left - BENCH_HIT_PAD_PX &&
        px <= t.right + BENCH_HIT_PAD_PX &&
        py >= t.top - BENCH_HIT_PAD_PX &&
        py <= t.bottom + BENCH_HIT_PAD_PX
      ) {
        return t;
      }
    }
  }

  return null;
}

/**
 * Pointer-driven magnetic drag-and-drop engine for the GAA tactical pitch.
 * - Uses direct DOM `translate3d` updates via `ghostRef` for 60/120fps drag with
 *   zero per-frame React re-renders (React only re-renders when `magnetSlot` changes).
 * - Applies gravitational pull + hysteresis when entering a slot's magnetic field.
 * - Preserves crisp single-click selection via a 6px drag threshold and post-drag click guard.
 */
export function useMagneticPitchDrag({
  onDropOnSlot,
}: {
  onDropOnSlot: (payload: DragPayload, targetSlot: number) => number[];
}) {
  const [activeDrag, setActiveDrag] = useState<ActiveMagneticDrag | null>(null);
  const [snappedSlots, setSnappedSlots] = useState<Set<number>>(() => new Set());

  const ghostRef = useRef<HTMLDivElement | null>(null);
  const onDropRef = useRef(onDropOnSlot);
  onDropRef.current = onDropOnSlot;

  const justDraggedUntilRef = useRef<number>(0);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    started: boolean;
    payload: DragPayload;
    targets: DropTargetRect[];
    magnet: DropTargetRect | null;
  } | null>(null);

  const applyGhostPosition = useCallback((px: number, py: number, magnet: DropTargetRect | null) => {
    const el = ghostRef.current;
    if (!el) return;
    let rx = px;
    let ry = py;
    if (magnet) {
      rx = magnet.cx + (px - magnet.cx) * (1 - MAGNET_PULL);
      ry = magnet.cy + (py - magnet.cy) * (1 - MAGNET_PULL);
    }
    el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -50%)`;
  }, []);

  const triggerSnapPop = useCallback((slots: number[]) => {
    if (slots.length === 0) return;
    if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
    setSnappedSlots(new Set(slots));
    snapTimerRef.current = setTimeout(() => {
      setSnappedSlots(new Set());
    }, 280);
  }, []);

  const endSession = useCallback(
    (commit: boolean) => {
      const s = sessionRef.current;
      sessionRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (!s) return;

      if (s.started) {
        justDraggedUntilRef.current = Date.now() + 180;
        if (commit && s.magnet) {
          const affected = onDropRef.current(s.payload, s.magnet.slotNumber);
          triggerSnapPop(affected);
        }
        setActiveDrag(null);
      }
    },
    [triggerSnapPop],
  );

  useEffect(() => {
    function handleMove(e: PointerEvent) {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      s.lastX = e.clientX;
      s.lastY = e.clientY;

      if (!s.started) {
        const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
        if (dist < DRAG_THRESHOLD_PX) return;
        s.started = true;
        s.targets = measureDropTargets();
        s.magnet = findMagneticTarget(e.clientX, e.clientY, s.targets, null);
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
        setActiveDrag({
          ...s.payload,
          magnetSlot: s.magnet?.slotNumber ?? null,
          initialX: s.magnet ? s.magnet.cx : e.clientX,
          initialY: s.magnet ? s.magnet.cy : e.clientY,
        });
        return;
      }

      e.preventDefault();
      const nextMagnet = findMagneticTarget(
        e.clientX,
        e.clientY,
        s.targets,
        s.magnet?.slotNumber ?? null,
      );
      const prevSlot = s.magnet?.slotNumber ?? null;
      const nextSlot = nextMagnet?.slotNumber ?? null;
      s.magnet = nextMagnet;

      applyGhostPosition(e.clientX, e.clientY, nextMagnet);

      if (prevSlot !== nextSlot) {
        setActiveDrag((prev) => (prev ? { ...prev, magnetSlot: nextSlot } : prev));
      }
    }

    function handleUp(e: PointerEvent) {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      endSession(true);
    }

    function handleCancel(e: PointerEvent) {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      endSession(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && sessionRef.current) {
        endSession(false);
      }
    }

    function handleViewportChange() {
      const s = sessionRef.current;
      if (s?.started) {
        s.targets = measureDropTargets();
        s.magnet = findMagneticTarget(s.lastX, s.lastY, s.targets, s.magnet?.slotNumber ?? null);
        applyGhostPosition(s.lastX, s.lastY, s.magnet);
      }
    }

    window.addEventListener("pointermove", handleMove, { passive: false });
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);

    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleCancel);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [applyGhostPosition, endSession]);

  // Synchronize ghost DOM transform right after initial mount of the floating token
  useEffect(() => {
    const s = sessionRef.current;
    if (activeDrag && s?.started) {
      applyGhostPosition(s.lastX, s.lastY, s.magnet);
    }
  }, [activeDrag, applyGhostPosition]);

  useEffect(() => {
    return () => {
      if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

  const beginPointerDrag = useCallback((e: React.PointerEvent, payload: DragPayload) => {
    // Only primary mouse button or touch/pen; protect against multi-touch jumps
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (sessionRef.current) return;
    sessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      started: false,
      payload,
      targets: [],
      magnet: null,
    };
  }, []);

  const wasJustDragged = useCallback(() => Date.now() < justDraggedUntilRef.current, []);

  return {
    activeDrag,
    snappedSlots,
    ghostRef,
    beginPointerDrag,
    wasJustDragged,
  };
}

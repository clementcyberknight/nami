import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cx } from '@/utils/cx';
import { ORB_POSES, type OrbPose } from '../types';
import { VoiceOrb } from './VoiceOrb';

const ORB_SIZE = 72;
const VIEWPORT_MARGIN = 8;
const CLICK_SLOP_PX = 4;
const KEY_STEP_PX = 16;

interface Offset {
  x: number;
  y: number;
}

interface Bounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface DragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly origin: Offset;
  readonly bounds: Bounds;
  moved: boolean;
}

/**
 * The orb is anchored bottom-right in CSS and moved with a transform offset,
 * so dragging never triggers layout. Bounds keep it fully inside the window.
 */
function computeBounds(element: HTMLElement, offset: Offset): Bounds {
  const rect = element.getBoundingClientRect();
  const baseLeft = rect.left - offset.x;
  const baseTop = rect.top - offset.y;
  return {
    minX: VIEWPORT_MARGIN - baseLeft,
    maxX: window.innerWidth - VIEWPORT_MARGIN - (baseLeft + rect.width),
    minY: VIEWPORT_MARGIN - baseTop,
    maxY: window.innerHeight - VIEWPORT_MARGIN - (baseTop + rect.height),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function nextPose(pose: OrbPose): OrbPose {
  const index = ORB_POSES.indexOf(pose);
  return ORB_POSES[(index + 1) % ORB_POSES.length] ?? 'idle';
}

/**
 * The voice orb, floating at the bottom-right of the window by default and
 * draggable anywhere. Press (without dragging) or Enter/Space steps through the
 * poses until the voice pipeline drives them; arrow keys nudge it.
 */
export function FloatingVoiceOrb() {
  const rootRef = useRef<HTMLDivElement>(null);
  const offset = useRef<Offset>({ x: 0, y: 0 });
  const drag = useRef<DragState | null>(null);
  const [pose, setPose] = useState<OrbPose>('idle');
  const [isDragging, setIsDragging] = useState(false);

  const place = useCallback((x: number, y: number): void => {
    offset.current = { x, y };
    const root = rootRef.current;
    if (root !== null) root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }, []);

  // Keep the orb on screen when the window shrinks.
  useEffect(() => {
    const onResize = (): void => {
      const root = rootRef.current;
      if (root === null) return;
      const bounds = computeBounds(root, offset.current);
      place(clamp(offset.current.x, bounds.minX, bounds.maxX), clamp(offset.current.y, bounds.minY, bounds.maxY));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [place]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const root = event.currentTarget;
    root.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...offset.current },
      bounds: computeBounds(root, offset.current),
      moved: false,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current;
    if (state?.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
    if (!state.moved) {
      state.moved = true;
      setIsDragging(true);
    }
    const { bounds, origin } = state;
    place(clamp(origin.x + dx, bounds.minX, bounds.maxX), clamp(origin.y + dy, bounds.minY, bounds.maxY));
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current;
    if (state?.pointerId !== event.pointerId) return;
    drag.current = null;
    setIsDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!state.moved && event.type === 'pointerup') setPose(nextPose);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setPose(nextPose);
      return;
    }
    const step = {
      ArrowLeft: [-KEY_STEP_PX, 0],
      ArrowRight: [KEY_STEP_PX, 0],
      ArrowUp: [0, -KEY_STEP_PX],
      ArrowDown: [0, KEY_STEP_PX],
    }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const bounds = computeBounds(event.currentTarget, offset.current);
    place(
      clamp(offset.current.x + (step[0] ?? 0), bounds.minX, bounds.maxX),
      clamp(offset.current.y + (step[1] ?? 0), bounds.minY, bounds.maxY),
    );
  };

  return (
    <div
      ref={rootRef}
      role="button"
      tabIndex={0}
      aria-label={`Voice assistant, ${pose}. Drag to move.`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onKeyDown={handleKeyDown}
      className={cx(
        'fixed right-6 bottom-6 z-40 touch-none rounded-full outline-none select-none will-change-transform',
        'focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-offset-2',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      style={{ width: ORB_SIZE, height: ORB_SIZE }}
    >
      <VoiceOrb pose={pose} size={ORB_SIZE} />
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { CloseButton } from '@/components/base/buttons/close-button';
import { useMayaAgent } from '@/features/agent';
import { useNavigation } from '@/features/shell/NavigationContext';
import { SettingsIcon, StopIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';
import type { OrbPose } from '../types';
import { VoiceOrb } from './VoiceOrb';

const ORB_SIZE = 72;
const VIEWPORT_MARGIN = 12;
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

const POSE_STATUS: Readonly<Record<OrbPose, string>> = {
  idle: 'Tap to talk to Maya',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking · tap or talk to interrupt',
};

const BADGE_CHIP_COLOR = {
  neutral: 'neutral',
  lime: 'lime',
  blue: 'cyan',
  amber: 'orange',
  rose: 'rose',
} as const;

/**
 * Draggable floating Maya Voice Orb anchored at bottom-right by default.
 * Clicking toggles a live Zoom Voice Agent WebSocket session (or interrupts TTS when speaking);
 * dragging repositions smoothly via GPU transform without layout thrash.
 */
export function FloatingVoiceOrb() {
  const {
    voiceActive,
    voiceConnecting,
    orbPose,
    liveTranscript,
    liveReply,
    lastVoiceBadge,
    voiceError,
    dismissVoiceError,
    proactiveReminderText,
    proactiveReminderBadge,
    dismissProactiveReminder,
    toggleVoiceSession,
    stopVoiceSession,
  } = useMayaAgent();

  const { setSettingsOpen } = useNavigation();

  const rootRef = useRef<HTMLDivElement>(null);
  const offset = useRef<Offset>({ x: 0, y: 0 });
  const drag = useRef<DragState | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const place = useCallback((x: number, y: number): void => {
    offset.current = { x, y };
    const root = rootRef.current;

    if (root !== null) {
      root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }, []);

  useEffect(() => {
    const onResize = (): void => {
      const root = rootRef.current;

      if (root === null) return;
      const bounds = computeBounds(root, offset.current);
      place(
        clamp(offset.current.x, bounds.minX, bounds.maxX),
        clamp(offset.current.y, bounds.minY, bounds.maxY),
      );
    };

    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [place]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const orbEl = event.currentTarget;
    const container = rootRef.current ?? orbEl;
    orbEl.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...offset.current },
      bounds: computeBounds(container, offset.current),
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
    place(
      clamp(origin.x + dx, bounds.minX, bounds.maxX),
      clamp(origin.y + dy, bounds.minY, bounds.maxY),
    );
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current;

    if (state?.pointerId !== event.pointerId) return;
    drag.current = null;
    setIsDragging(false);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (!state.moved && event.type === 'pointerup') {
      void toggleVoiceSession();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      void toggleVoiceSession();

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
    const container = rootRef.current ?? event.currentTarget;
    const bounds = computeBounds(container, offset.current);
    place(
      clamp(offset.current.x + (step[0] ?? 0), bounds.minX, bounds.maxX),
      clamp(offset.current.y + (step[1] ?? 0), bounds.minY, bounds.maxY),
    );
  };

  const isProactiveBanner = !voiceActive && !voiceConnecting && proactiveReminderText !== null;
  const showBubble = voiceActive || voiceConnecting || voiceError !== null || isProactiveBanner;

  const activeText = isProactiveBanner
    ? proactiveReminderText
    : liveReply.trim() !== ''
      ? liveReply
      : liveTranscript;

  const displayedBadge = isProactiveBanner ? proactiveReminderBadge : lastVoiceBadge;

  return (
    <div
      ref={rootRef}
      className="fixed right-6 bottom-6 z-40 flex items-end gap-3 select-none will-change-transform"
    >
      {showBubble && (
        <div className="flex w-72 max-w-[calc(100vw-7rem)] flex-col gap-2 rounded-2xl border border-border-button-default bg-background-primary-default p-3.5 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption-1-semibold text-text-primary">
              {voiceError !== null
                ? 'Voice setup'
                : voiceConnecting
                  ? 'Connecting to Maya…'
                  : isProactiveBanner
                    ? 'Maya Reminder'
                    : POSE_STATUS[orbPose]}
            </span>

            {voiceActive ? (
              <Button
                variant="secondary"
                size="xs"
                leadingIcon={StopIcon}
                onClick={() => {
                  void stopVoiceSession();
                }}
              >
                End
              </Button>
            ) : (
              <CloseButton
                size="xs"
                aria-label="Dismiss voice notice"
                onClick={() => {
                  if (isProactiveBanner) {
                    dismissProactiveReminder();
                  } else {
                    dismissVoiceError();
                  }
                }}
              />
            )}
          </div>

          {voiceError !== null ? (
            <div className="flex flex-col gap-2.5">
              <p className="text-caption-1-regular text-text-secondary">{voiceError}</p>
              <div>
                <Button
                  variant="secondary"
                  size="xs"
                  leadingIcon={SettingsIcon}
                  onClick={() => {
                    dismissVoiceError();
                    setSettingsOpen(true);
                  }}
                >
                  Open Settings
                </Button>
              </div>
            </div>
          ) : (
            <>
              {displayedBadge !== null && (
                <div>
                  <Chip variant="caption" color={BADGE_CHIP_COLOR[displayedBadge.tone]}>
                    {displayedBadge.label}
                  </Chip>
                </div>
              )}

              {activeText.trim() !== '' ? (
                <p className="line-clamp-4 text-body-2-regular text-text-secondary">
                  {activeText}
                </p>
              ) : (
                <p className="text-caption-1-regular text-text-tertiary">
                  Say &ldquo;Go to POS&rdquo;, &ldquo;Summarize today&rsquo;s dashboard&rdquo;, or &ldquo;Add 2 Grilled Chicken Bowls&rdquo;.
                </p>
              )}
            </>
          )}
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label={`Maya voice assistant, ${orbPose}. Click to ${voiceActive ? 'stop or interrupt' : 'start talking'}. Drag to move.`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleKeyDown}
        className={cx(
          'relative shrink-0 touch-none rounded-full outline-none',
          'focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-offset-2',
          isDragging ? 'cursor-grabbing' : 'cursor-pointer',
        )}
        style={{ width: ORB_SIZE, height: ORB_SIZE }}
      >
        <VoiceOrb pose={orbPose} size={ORB_SIZE} />
      </div>
    </div>
  );
}

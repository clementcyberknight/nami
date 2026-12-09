import { useEffect, useRef } from 'react';
import { FluidOrb } from '@/ui/FluidOrb';
import { cx } from '@/utils/cx';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import type { OrbPose } from '../types';

interface VoiceOrbProps {
  readonly pose: OrbPose;
  readonly size?: number;
  /** Eyes follow the pointer. Turn off where many orbs would compete for attention. */
  readonly gaze?: boolean;
}

const EYE_RATIO: Readonly<Record<OrbPose, { readonly w: number; readonly h: number }>> = {
  idle: { w: 0.11, h: 0.2 },
  listening: { w: 0.13, h: 0.26 },
  thinking: { w: 0.13, h: 0.11 },
  speaking: { w: 0.11, h: 0.2 },
};

const POSE_MOTION: Readonly<Record<OrbPose, string>> = {
  idle: 'orb-blink',
  listening: 'orb-blink',
  thinking: 'orb-think',
  speaking: 'orb-blink',
};

/** Fraction of the orb's size the eyes may travel while following the pointer. */
const GAZE_TRAVEL = 0.13;
const GAZE_REACH_PX = 200;
const GAZE_RATE = 10;
const MOUTH_REST = 0.15;

/**
 * The fluid WebGL orb with a face. Poses change the eyes; speaking adds a
 * synthetic waveform on the mouth (no microphone involved). Gaze and waveform
 * write straight to element styles, so neither re-renders React.
 */
export function VoiceOrb({ pose, size = 72, gaze = true }: VoiceOrbProps) {
  const reducedMotion = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const gazeRef = useRef<HTMLDivElement>(null);
  const mouthRef = useRef<HTMLDivElement>(null);

  // Framerate-independent pointer gaze. The loop sleeps once the eyes settle.
  useEffect(() => {
    const root = rootRef.current;
    const eyes = gazeRef.current;

    if (!gaze || reducedMotion || root === null || eyes === null) return;

    const travel = size * GAZE_TRAVEL;
    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let frame = 0;
    let last = 0;

    const tick = (now: number): void => {
      const delta = Math.min((now - last) / 1000, 0.1);
      last = now;
      const ease = 1 - Math.exp(-delta * GAZE_RATE);
      current.x += (target.x - current.x) * ease;
      current.y += (target.y - current.y) * ease;
      eyes.style.transform = `translate3d(${(current.x * travel).toFixed(2)}px, ${(current.y * travel).toFixed(2)}px, 0)`;
      const settled = Math.abs(target.x - current.x) < 0.002 && Math.abs(target.y - current.y) < 0.002;
      frame = settled ? 0 : requestAnimationFrame(tick);
    };

    const wake = (): void => {
      if (frame !== 0) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const lookAt = (event: PointerEvent): void => {
      const rect = root.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const distance = Math.hypot(dx, dy);

      if (distance === 0) return;
      const strength = Math.min(distance / GAZE_REACH_PX, 1);
      target.x = (dx / distance) * strength;
      target.y = (dy / distance) * strength;
      wake();
    };

    const reset = (): void => {
      target.x = 0;
      target.y = 0;
      wake();
    };

    const onVisibility = (): void => {
      if (document.hidden) reset();
    };

    window.addEventListener('pointermove', lookAt, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', lookAt);
      document.documentElement.removeEventListener('pointerleave', reset);
      document.removeEventListener('visibilitychange', onVisibility);
      eyes.style.transform = '';
    };
  }, [gaze, reducedMotion, size]);

  // Synthetic speech waveform on the mouth, only while speaking.
  useEffect(() => {
    const mouth = mouthRef.current;

    if (pose !== 'speaking' || mouth === null) return;

    if (reducedMotion) {
      mouth.style.transform = 'scaleY(0.6)';

      return () => {
        mouth.style.transform = `scaleY(${MOUTH_REST.toFixed(2)})`;
      };
    }

    const start = performance.now();
    let frame = 0;

    const tick = (now: number): void => {
      const t = (now - start) / 1000;
      const amplitude = Math.abs(Math.sin(t * 9)) * 0.6 + Math.abs(Math.sin(t * 5.3 + 1.2)) * 0.4;
      mouth.style.transform = `scaleY(${(MOUTH_REST + amplitude * (1 - MOUTH_REST)).toFixed(3)})`;
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      mouth.style.transform = `scaleY(${MOUTH_REST.toFixed(2)})`;
    };
  }, [pose, reducedMotion]);

  return (
    <div
      ref={rootRef}
      className={cx(
        'relative rounded-full shadow-md transition-transform duration-300 ease-out motion-reduce:transition-none',
        pose === 'listening' && 'scale-105',
      )}
      style={{ width: size, height: size }}
    >
      <FluidOrb size={size} />

      <div ref={gazeRef} aria-hidden="true" className="pointer-events-none absolute inset-0 will-change-transform">
        <div
          className={cx('absolute inset-x-0 flex items-center justify-center', !reducedMotion && POSE_MOTION[pose])}
          style={{ top: size * 0.34, gap: size * 0.16 }}
        >
          {[0, 1].map((eye) => (
            <span
              key={eye}
              className="rounded-full bg-text-white transition-[height,width] duration-200 ease-out motion-reduce:transition-none"
              style={{ width: size * EYE_RATIO[pose].w, height: size * EYE_RATIO[pose].h }}
            />
          ))}
        </div>
        <div
          ref={mouthRef}
          className={cx(
            'absolute left-1/2 -translate-x-1/2 rounded-full bg-text-white transition-opacity duration-200 motion-reduce:transition-none',
            pose === 'speaking' ? 'opacity-100' : 'opacity-0',
          )}
          style={{ top: size * 0.66, width: size * 0.2, height: size * 0.13, transform: `scaleY(${MOUTH_REST.toFixed(2)})` }}
        />
      </div>
    </div>
  );
}

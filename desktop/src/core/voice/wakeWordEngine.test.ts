import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WAKE_WORD_SAMPLE_RATE } from '@pos/shared/wakeWord';
import { WakeWordEngine } from './wakeWordEngine';
import { prepareWakeWordClipFromBase64 } from './wakeWordMatcher';

function resolveModelsDir(): string {
  const cwd = process.cwd();
  const repoRoot = basename(cwd).toLowerCase() === 'desktop' ? resolve(cwd, '..') : resolve(cwd);

  return join(repoRoot, 'desktop', 'resources', 'models');
}

function buildSyntheticSpeechBase64(params: {
  readonly syllables: readonly { readonly freqHz: number; readonly durationMs: number }[];
  readonly amplitude: number;
  readonly leadSilenceMs?: number;
}): string {
  const leadSamples = Math.floor(((params.leadSilenceMs ?? 180) / 1000) * WAKE_WORD_SAMPLE_RATE);

  let totalSyllableSamples = 0;

  for (const s of params.syllables) {
    totalSyllableSamples += Math.floor((s.durationMs / 1000) * WAKE_WORD_SAMPLE_RATE);
  }

  const tailSamples = Math.floor(0.25 * WAKE_WORD_SAMPLE_RATE);
  const totalSamples = leadSamples + totalSyllableSamples + tailSamples;
  const buf = Buffer.alloc(totalSamples * 2);

  let cursor = leadSamples;

  for (const syl of params.syllables) {
    const len = Math.floor((syl.durationMs / 1000) * WAKE_WORD_SAMPLE_RATE);

    for (let i = 0; i < len; i += 1) {
      const t = i / WAKE_WORD_SAMPLE_RATE;
      const env = Math.sin((Math.PI * i) / len);

      // Rich harmonic contour so melspectrogram bins see distinct formants
      const wave =
        0.6 * Math.sin(2 * Math.PI * syl.freqHz * t) +
        0.3 * Math.sin(2 * Math.PI * syl.freqHz * 2.4 * t) +
        0.1 * Math.sin(2 * Math.PI * syl.freqHz * 3.8 * t);

      const sample = Math.round(wave * env * params.amplitude);
      buf.writeInt16LE(Math.max(-32_768, Math.min(32_767, sample)), (cursor + i) * 2);
    }

    cursor += len;
  }

  return buf.toString('base64');
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('WakeWordEngine (local openWakeWord ONNX + 8-15 multi-speaker DTW)', () => {
  it('rejects silent and overly brief clips during enrollment quality check', () => {
    const silent = Buffer.alloc(16_000 * 2).toString('base64');
    const silentRes = prepareWakeWordClipFromBase64(silent);
    expect(silentRes.ok).toBe(false);

    const click = buildSyntheticSpeechBase64({
      syllables: [{ freqHz: 440, durationMs: 80 }],
      amplitude: 12_000,
    });

    const clickRes = prepareWakeWordClipFromBase64(click);
    expect(clickRes.ok).toBe(false);
  });

  it('enrolls 8-10 owner & staff samples, auto-enables at 8, matches enrolled contours, and rejects unrelated speech', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nami-wakeword-test-'));
    tempDirs.push(dir);

    const engine = new WakeWordEngine({
      profilePath: join(dir, 'wake-word-profile.json'),
      modelsDir: resolveModelsDir(),
    });

    // Owner voice contour ("Hey" -> "Na" -> "mi")
    const ownerSyllables = [
      { freqHz: 210, durationMs: 260 },
      { freqHz: 340, durationMs: 300 },
      { freqHz: 520, durationMs: 320 },
    ] as const;

    // Staff voice contour (higher pitch register, same syllable transition)
    const staffSyllables = [
      { freqHz: 270, durationMs: 250 },
      { freqHz: 420, durationMs: 290 },
      { freqHz: 640, durationMs: 310 },
    ] as const;

    for (let i = 0; i < 5; i += 1) {
      const clip = buildSyntheticSpeechBase64({
        syllables: ownerSyllables,
        amplitude: 9_000 + i * 1_500,
        leadSilenceMs: 150 + i * 15,
      });

      const res = await engine.executeCommand({
        kind: 'enroll_sample',
        pcm16Base64: clip,
        speakerLabel: 'Owner',
      });

      expect(res.kind).toBe('enroll_result');

      if (res.kind === 'enroll_result') {
        expect(res.accepted).toBe(true);
        expect(res.status.isReady).toBe(false);
      }
    }

    for (let i = 0; i < 5; i += 1) {
      const clip = buildSyntheticSpeechBase64({
        syllables: staffSyllables,
        amplitude: 8_000 + i * 1_200,
        leadSilenceMs: 160 + i * 10,
      });

      const res = await engine.executeCommand({
        kind: 'enroll_sample',
        pcm16Base64: clip,
        speakerLabel: 'Staff Cashier',
      });

      expect(res.kind).toBe('enroll_result');

      if (res.kind === 'enroll_result') {
        expect(res.accepted).toBe(true);

        if (res.status.sampleCount >= 8) {
          expect(res.status.isReady).toBe(true);
          expect(res.status.enabled).toBe(true);
        }
      }
    }

    // Matching live utterance from Staff at quieter volume & slightly shifted timing
    const liveMatchClip = buildSyntheticSpeechBase64({
      syllables: [
        { freqHz: 268, durationMs: 265 },
        { freqHz: 418, durationMs: 300 },
        { freqHz: 635, durationMs: 320 },
      ],
      amplitude: 4_500,
      leadSilenceMs: 240,
    });

    const matchRes = await engine.executeCommand({
      kind: 'detect_clip',
      pcm16Base64: liveMatchClip,
    });

    expect(matchRes.kind).toBe('detect_result');

    if (matchRes.kind === 'detect_result') {
      expect(matchRes.matched).toBe(true);
      expect(matchRes.score).toBeGreaterThanOrEqual(matchRes.threshold);
    }

    // Unrelated contour (falling high-to-low frequencies + different rhythm)
    const unrelatedClip = buildSyntheticSpeechBase64({
      syllables: [
        { freqHz: 1_450, durationMs: 420 },
        { freqHz: 130, durationMs: 450 },
      ],
      amplitude: 11_000,
    });

    const rejectRes = await engine.executeCommand({
      kind: 'detect_clip',
      pcm16Base64: unrelatedClip,
    });

    expect(rejectRes.kind).toBe('detect_result');

    if (rejectRes.kind === 'detect_result') {
      expect(rejectRes.matched).toBe(false);
    }
  });
});

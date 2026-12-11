import {
  WAKE_WORD_CLIP_SAMPLES,
  WAKE_WORD_EMBEDDING_DIM,
  WAKE_WORD_EMBEDDING_WINDOWS,
  WAKE_WORD_SAMPLE_RATE,
  type WakeWordSensitivity,
} from '@pos/shared/wakeWord';

const MIN_PEAK_INT16 = 850;
const NOISE_GATE_INT16 = 450;
const MIN_SPEECH_MS = 260;
const TARGET_NORMALIZED_PEAK = 26_000;
const DTW_BAND_RADIUS = 2;

export type PreparedWakeClip =
  | {
      readonly ok: true;
      readonly normalizedFloatPcm: Float32Array;
      readonly activeSpeechMs: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

/**
 * Decodes a Base64-encoded 16 kHz mono Int16 PCM clip, validates speech energy & duration,
 * onset-aligns the clip into a `25,600`-sample (1.60s) buffer, and peak-normalizes to
 * openWakeWord's 16-bit Float32 dynamic range (`-32768..+32767`).
 */
export function prepareWakeWordClipFromBase64(pcm16Base64: string): PreparedWakeClip {
  const rawBytes = Buffer.from(pcm16Base64, 'base64');
  const sampleCount = Math.floor(rawBytes.byteLength / 2);

  if (sampleCount < Math.floor(WAKE_WORD_SAMPLE_RATE * 0.35)) {
    return { ok: false, reason: 'Recording was too short — say "Hey Nami" clearly.' };
  }

  const samples = new Int16Array(sampleCount);
  let peak = 0;
  let activeSamples = 0;
  let firstSpeechIdx = -1;

  for (let i = 0; i < sampleCount; i += 1) {
    const val = rawBytes.readInt16LE(i * 2);
    samples[i] = val;
    const abs = Math.abs(val);

    if (abs > peak) peak = abs;

    if (abs >= NOISE_GATE_INT16) {
      activeSamples += 1;

      if (firstSpeechIdx === -1) {
        firstSpeechIdx = i;
      }
    }
  }

  if (peak < MIN_PEAK_INT16 || firstSpeechIdx === -1) {
    return {
      ok: false,
      reason: 'Too quiet — move a bit closer to the microphone and say "Hey Nami".',
    };
  }

  const activeSpeechMs = Math.round((activeSamples / WAKE_WORD_SAMPLE_RATE) * 1000);

  if (activeSpeechMs < MIN_SPEECH_MS) {
    return {
      ok: false,
      reason: 'Too brief — speak the full two-word phrase "Hey Nami".',
    };
  }

  // Align speech onset at 200ms (3,200 samples) into the 25,600-sample (1.6s) window.
  const leadInSamples = Math.floor(WAKE_WORD_SAMPLE_RATE * 0.2);
  const startIdx = Math.max(0, firstSpeechIdx - leadInSamples);
  const gain = TARGET_NORMALIZED_PEAK / peak;
  const out = new Float32Array(WAKE_WORD_CLIP_SAMPLES);
  const copyLen = Math.min(WAKE_WORD_CLIP_SAMPLES, sampleCount - startIdx);

  for (let i = 0; i < copyLen; i += 1) {
    const raw = samples[startIdx + i] ?? 0;
    const scaled = raw * gain;
    out[i] = Math.max(-32_768, Math.min(32_767, scaled));
  }

  return {
    ok: true,
    normalizedFloatPcm: out,
    activeSpeechMs,
  };
}

/**
 * Subtracts openWakeWord's 96-dim resting silence activation vector from each of the 11
 * temporal windows and L2-normalizes each 96-dim frame so identical phrases score ~0.90–0.99
 * while distinct words drop below ~0.50.
 */
export function normalizeEmbeddingWindows(
  rawFlat: Float32Array,
  silenceBaseline?: Float32Array,
): number[][] {
  const windows: number[][] = [];

  for (let w = 0; w < WAKE_WORD_EMBEDDING_WINDOWS; w += 1) {
    const offset = w * WAKE_WORD_EMBEDDING_DIM;
    const centered: number[] = [];
    let normSq = 0;

    if (silenceBaseline !== undefined && silenceBaseline.length >= WAKE_WORD_EMBEDDING_DIM) {
      for (let d = 0; d < WAKE_WORD_EMBEDDING_DIM; d += 1) {
        const val = (rawFlat[offset + d] ?? 0) - (silenceBaseline[d] ?? 0);
        centered.push(val);
        normSq += val * val;
      }
    } else {
      let sum = 0;

      for (let d = 0; d < WAKE_WORD_EMBEDDING_DIM; d += 1) {
        sum += rawFlat[offset + d] ?? 0;
      }

      const mean = sum / WAKE_WORD_EMBEDDING_DIM;

      for (let d = 0; d < WAKE_WORD_EMBEDDING_DIM; d += 1) {
        const val = (rawFlat[offset + d] ?? 0) - mean;
        centered.push(val);
        normSq += val * val;
      }
    }

    const norm = Math.sqrt(normSq);
    const unit: number[] = [];

    for (let d = 0; d < WAKE_WORD_EMBEDDING_DIM; d += 1) {
      unit.push(norm > 1e-8 ? Math.round(((centered[d] ?? 0) / norm) * 1e6) / 1e6 : 0);
    }

    windows.push(unit);
  }

  return windows;
}

function dotProduct(a: readonly number[], b: readonly number[]): number {
  let acc = 0;
  const len = Math.min(a.length, b.length);

  for (let i = 0; i < len; i += 1) {
    acc += (a[i] ?? 0) * (b[i] ?? 0);
  }

  return acc;
}

/**
 * Symmetric Sakoe-Chiba banded Dynamic Time Warping similarity (`-1..1`) minimizing
 * non-negative cosine distance `dist = 1 - sim` with step weights `(diag=2, up=1, left=1)`.
 * Because every path from `(0,0)` to `(n,m)` has exact total weight `n + m`, scores are
 * strictly invariant to path zig-zagging while tolerating ±2 frames (±160ms) of tempo variation.
 */
export function computeBandedDtwSimilarity(
  candidate: readonly (readonly number[])[],
  template: readonly (readonly number[])[],
): number {
  const n = candidate.length;
  const m = template.length;

  if (n === 0 || m === 0) return 0;

  const posInf = 1e9;
  const warpPenalty = 0.05;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => posInf),
  );

  const row0 = dp[0];

  if (row0 !== undefined) {
    row0[0] = 0;
  }

  for (let i = 1; i <= n; i += 1) {
    const rowCur = dp[i];
    const rowPrev = dp[i - 1];
    const candVec = candidate[i - 1];

    if (rowCur === undefined || rowPrev === undefined || candVec === undefined) continue;

    const jMin = Math.max(1, i - DTW_BAND_RADIUS);
    const jMax = Math.min(m, i + DTW_BAND_RADIUS);

    for (let j = jMin; j <= jMax; j += 1) {
      const tmplVec = template[j - 1];

      if (tmplVec === undefined) continue;
      const sim = Math.max(-1, Math.min(1, dotProduct(candVec, tmplVec)));
      const dist = 1 - sim;
      const diag = rowPrev[j - 1] ?? posInf;
      const up = rowPrev[j] ?? posInf;
      const left = rowCur[j - 1] ?? posInf;

      const bestCost = Math.min(
        diag + 2 * dist,
        up + dist + warpPenalty,
        left + dist + warpPenalty,
      );

      if (bestCost < posInf / 2) {
        rowCur[j] = bestCost;
      }
    }
  }

  const finalCost = dp[n]?.[m] ?? posInf;

  if (finalCost >= posInf / 2) return 0;

  const avgDist = finalCost / (n + m);

  return Math.max(-1, Math.min(1, 1 - avgDist));
}

export function thresholdForSensitivity(sensitivity: WakeWordSensitivity): number {
  switch (sensitivity) {
    case 'strict':
      return 0.78;
    case 'balanced':
      return 0.7;
    case 'sensitive':
      return 0.62;
  }
}

/**
 * Scores a live utterance embedding against all 8–15 enrolled owner & staff templates.
 * Uses a weighted top-2 blend (`0.65 * best + 0.35 * secondBest`) so any enrolled
 * speaker matches their own voice samples while rejecting single-template flukes.
 */
export function scoreCandidateAgainstTemplates(
  candidate: readonly (readonly number[])[],
  templates: readonly (readonly (readonly number[])[])[],
): number {
  if (templates.length === 0) return 0;

  let best = -1;
  let secondBest = -1;

  for (const tmpl of templates) {
    const score = computeBandedDtwSimilarity(candidate, tmpl);

    if (score > best) {
      secondBest = best;
      best = score;
    } else if (score > secondBest) {
      secondBest = score;
    }
  }

  if (templates.length === 1 || secondBest < 0) {
    return Math.max(0, best);
  }

  return Math.max(0, 0.65 * best + 0.35 * secondBest);
}

import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import {
  MAX_WAKE_WORD_SAMPLES,
  WAKE_WORD_CLIP_SAMPLES,
  WAKE_WORD_EMBEDDING_DIM,
  WAKE_WORD_EMBEDDING_WINDOWS,
  type WakeWordCommand,
  type WakeWordCommandResult,
} from '@pos/shared/wakeWord';
import { createCoreLogger, describeCoreError } from '../logger';
import {
  normalizeEmbeddingWindows,
  prepareWakeWordClipFromBase64,
  scoreCandidateAgainstTemplates,
  thresholdForSensitivity,
} from './wakeWordMatcher';
import { WakeWordProfileStore } from './wakeWordStore';

const logger = createCoreLogger('wake-word-engine');

const MEL_BINS = 32;
const EMBED_WINDOW_FRAMES = 76;
const EMBED_WINDOW_STRIDE = 8;

interface LoadedOnnxSessions {
  readonly melSession: ort.InferenceSession;
  readonly embeddingSession: ort.InferenceSession;
  readonly silenceBaseline: Float32Array;
}

export class WakeWordEngine {
  private readonly store: WakeWordProfileStore;
  private readonly modelsDir: string;
  private sessionsPromise: Promise<LoadedOnnxSessions> | null = null;

  public constructor(params: { readonly profilePath: string; readonly modelsDir: string }) {
    this.store = new WakeWordProfileStore(params.profilePath);
    this.modelsDir = params.modelsDir;
  }

  public async executeCommand(command: WakeWordCommand): Promise<WakeWordCommandResult> {
    switch (command.kind) {
      case 'get_status':
        return {
          kind: 'status',
          status: await this.store.getStatus(),
        };

      case 'remove_last_sample':
        return {
          kind: 'status',
          status: await this.store.removeLastSample(),
        };

      case 'clear_samples':
        return {
          kind: 'status',
          status: await this.store.clearSamples(),
        };

      case 'update_settings':
        return {
          kind: 'status',
          status: await this.store.updateSettings({
            enabled: command.enabled,
            sensitivity: command.sensitivity,
          }),
        };

      case 'enroll_sample': {
        const currentStatus = await this.store.getStatus();

        if (currentStatus.sampleCount >= MAX_WAKE_WORD_SAMPLES) {
          return {
            kind: 'enroll_result',
            accepted: false,
            reason: `Maximum of ${String(MAX_WAKE_WORD_SAMPLES)} voice samples reached.`,
            status: currentStatus,
          };
        }

        const prepared = prepareWakeWordClipFromBase64(command.pcm16Base64);

        if (!prepared.ok) {
          return {
            kind: 'enroll_result',
            accepted: false,
            reason: prepared.reason,
            status: currentStatus,
          };
        }

        const embedding = await this.extractEmbeddingWindows(prepared.normalizedFloatPcm);

        const nextStatus = await this.store.appendSample({
          id: crypto.randomUUID(),
          speakerLabel: command.speakerLabel ?? `Sample #${String(currentStatus.sampleCount + 1)}`,
          createdAt: new Date().toISOString(),
          durationMs: prepared.activeSpeechMs,
          embedding,
        });

        return {
          kind: 'enroll_result',
          accepted: true,
          reason: null,
          status: nextStatus,
        };
      }

      case 'detect_clip': {
        const profile = await this.store.load();
        const threshold = thresholdForSensitivity(profile.sensitivity);

        if (!profile.enabled || profile.samples.length === 0) {
          return {
            kind: 'detect_result',
            matched: false,
            score: 0,
            threshold,
          };
        }

        const prepared = prepareWakeWordClipFromBase64(command.pcm16Base64);

        if (!prepared.ok) {
          return {
            kind: 'detect_result',
            matched: false,
            score: 0,
            threshold,
          };
        }

        const candidate = await this.extractEmbeddingWindows(prepared.normalizedFloatPcm);
        const templates = profile.samples.map((s) => s.embedding);
        const score = scoreCandidateAgainstTemplates(candidate, templates);
        const matched = score >= threshold;

        if (matched) {
          logger.info('Local openWakeWord detected "Hey Nami"', {
            score: Math.round(score * 1000) / 1000,
            threshold,
            enrolledSamples: templates.length,
          });
        }

        return {
          kind: 'detect_result',
          matched,
          score,
          threshold,
        };
      }
    }
  }

  private async ensureSessions(): Promise<LoadedOnnxSessions> {
    this.sessionsPromise ??= (async () => {
      try {
        const melPath = join(this.modelsDir, 'melspectrogram.onnx');
        const embPath = join(this.modelsDir, 'embedding_model.onnx');

        const [melSession, embeddingSession] = await Promise.all([
          ort.InferenceSession.create(melPath),
          ort.InferenceSession.create(embPath),
        ]);

        const silenceRaw = await WakeWordEngine.runRawEmbedding(
          melSession,
          embeddingSession,
          new Float32Array(WAKE_WORD_CLIP_SAMPLES),
        );

        const silenceBaseline = new Float32Array(silenceRaw.subarray(0, WAKE_WORD_EMBEDDING_DIM));

        logger.info('Loaded local openWakeWord ONNX sessions', { modelsDir: this.modelsDir });

        return { melSession, embeddingSession, silenceBaseline };
      } catch (err: unknown) {
        this.sessionsPromise = null;
        logger.error('Failed loading openWakeWord ONNX models', describeCoreError(err));
        throw err;
      }
    })();

    return this.sessionsPromise;
  }

  private static async runRawEmbedding(
    melSession: ort.InferenceSession,
    embeddingSession: ort.InferenceSession,
    normalizedFloatPcm: Float32Array,
  ): Promise<Float32Array> {
    const melInput = new ort.Tensor('float32', normalizedFloatPcm, [1, WAKE_WORD_CLIP_SAMPLES]);
    const melResult = await melSession.run({ input: melInput });
    const melTensor = melResult.output;

    if (melTensor === undefined || !(melTensor.data instanceof Float32Array)) {
      throw new Error('melspectrogram.onnx returned unexpected output tensor');
    }

    const melData = melTensor.data;
    const totalMelFrames = Math.floor(melData.length / MEL_BINS);

    const windowsBatch = new Float32Array(
      WAKE_WORD_EMBEDDING_WINDOWS * EMBED_WINDOW_FRAMES * MEL_BINS,
    );

    for (let w = 0; w < WAKE_WORD_EMBEDDING_WINDOWS; w += 1) {
      const frameStart = w * EMBED_WINDOW_STRIDE;

      for (let f = 0; f < EMBED_WINDOW_FRAMES; f += 1) {
        const srcFrame = Math.min(totalMelFrames - 1, frameStart + f);

        for (let b = 0; b < MEL_BINS; b += 1) {
          const rawMel = melData[srcFrame * MEL_BINS + b] ?? 0;
          // Official openWakeWord spectrogram scaling before Google speech_embedding
          windowsBatch[(w * EMBED_WINDOW_FRAMES + f) * MEL_BINS + b] = rawMel / 10 + 2;
        }
      }
    }

    const embInput = new ort.Tensor('float32', windowsBatch, [
      WAKE_WORD_EMBEDDING_WINDOWS,
      EMBED_WINDOW_FRAMES,
      MEL_BINS,
      1,
    ]);

    const embResult = await embeddingSession.run({ input_1: embInput });
    const embTensor = embResult.conv2d_19;

    if (embTensor === undefined || !(embTensor.data instanceof Float32Array)) {
      throw new Error('embedding_model.onnx returned unexpected output tensor');
    }

    if (embTensor.data.length < WAKE_WORD_EMBEDDING_WINDOWS * WAKE_WORD_EMBEDDING_DIM) {
      throw new Error('embedding_model.onnx output shorter than expected [11 x 96]');
    }

    return embTensor.data;
  }

  private async extractEmbeddingWindows(normalizedFloatPcm: Float32Array): Promise<number[][]> {
    const { melSession, embeddingSession, silenceBaseline } = await this.ensureSessions();
    const raw = await WakeWordEngine.runRawEmbedding(melSession, embeddingSession, normalizedFloatPcm);

    return normalizeEmbeddingWindows(raw, silenceBaseline);
  }
}

import { z } from 'zod';

export const MIN_WAKE_WORD_SAMPLES = 8;
export const MAX_WAKE_WORD_SAMPLES = 15;
export const WAKE_WORD_SAMPLE_RATE = 16_000;
export const WAKE_WORD_CLIP_SAMPLES = 25_600; // 1.60s @ 16 kHz
export const WAKE_WORD_EMBEDDING_WINDOWS = 11;
export const WAKE_WORD_EMBEDDING_DIM = 96;

export const WAKE_WORD_SENSITIVITIES = ['strict', 'balanced', 'sensitive'] as const;

export type WakeWordSensitivity = (typeof WAKE_WORD_SENSITIVITIES)[number];

export const wakeWordSensitivitySchema = z.enum(WAKE_WORD_SENSITIVITIES);

export const wakeWordSampleMetaSchema = z.object({
  id: z.string().min(1),
  speakerLabel: z.string().min(1).max(80),
  createdAt: z.string().min(1),
  durationMs: z.number().int().min(1),
});

export type WakeWordSampleMeta = z.infer<typeof wakeWordSampleMetaSchema>;

export const wakeWordStatusSchema = z.object({
  enabled: z.boolean(),
  sensitivity: wakeWordSensitivitySchema,
  sampleCount: z.number().int().min(0).max(MAX_WAKE_WORD_SAMPLES),
  minSamplesRequired: z.number().int().min(1),
  maxSamplesAllowed: z.number().int().min(1),
  isReady: z.boolean(),
  samples: z.array(wakeWordSampleMetaSchema),
});

export type WakeWordStatus = z.infer<typeof wakeWordStatusSchema>;

export const wakeWordCommandSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('get_status'),
  }),
  z.object({
    kind: z.literal('enroll_sample'),
    pcm16Base64: z.string().min(1),
    speakerLabel: z.string().trim().min(1).max(80).optional(),
  }),
  z.object({
    kind: z.literal('remove_last_sample'),
  }),
  z.object({
    kind: z.literal('clear_samples'),
  }),
  z.object({
    kind: z.literal('update_settings'),
    enabled: z.boolean().optional(),
    sensitivity: wakeWordSensitivitySchema.optional(),
  }),
  z.object({
    kind: z.literal('detect_clip'),
    pcm16Base64: z.string().min(1),
  }),
]);

export type WakeWordCommand = z.infer<typeof wakeWordCommandSchema>;

export const wakeWordCommandResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('status'),
    status: wakeWordStatusSchema,
  }),
  z.object({
    kind: z.literal('enroll_result'),
    accepted: z.boolean(),
    reason: z.string().nullable(),
    status: wakeWordStatusSchema,
  }),
  z.object({
    kind: z.literal('detect_result'),
    matched: z.boolean(),
    score: z.number(),
    threshold: z.number(),
  }),
]);

export type WakeWordCommandResult = z.infer<typeof wakeWordCommandResultSchema>;

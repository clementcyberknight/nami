import { z } from 'zod';

/** Error codes that may cross a process boundary. The renderer never sees stack traces. */
export const errorCodeSchema = z.enum([
  'INVALID_INPUT',
  'UNAUTHORIZED_SENDER',
  'CORE_UNAVAILABLE',
  'TIMEOUT',
  'INTERNAL',
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const appErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
});

export type AppError = z.infer<typeof appErrorSchema>;

export type Result<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: AppError };

export function resultSchema<T extends z.ZodType>(dataSchema: T) {
  return z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), data: dataSchema }),
    z.object({ ok: z.literal(false), error: appErrorSchema }),
  ]);
}

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail<T = never>(code: ErrorCode, message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

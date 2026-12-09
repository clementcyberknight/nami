import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { z } from 'zod';
import { describeError, type Logger } from './logger';

export function isNotFoundError(cause: unknown): boolean {
  return cause instanceof Error && 'code' in cause && cause.code === 'ENOENT';
}

/**
 * Reads a JSON file and validates it against `schema`.
 * Returns `null` when missing, malformed, or invalid (logging context when non-ENOENT).
 */
export async function readValidatedJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
  logger: Logger,
  label: string,
): Promise<T | null> {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsedJson: unknown = JSON.parse(raw);
    const result = schema.safeParse(parsedJson);

    if (!result.success) {
      logger.warn(`Stored ${label} failed validation; ignoring`);

      return null;
    }

    return result.data;
  } catch (cause: unknown) {
    if (!isNotFoundError(cause)) {
      logger.error(`Failed to read ${label}`, describeError(cause));
    }

    return null;
  }
}

/** Writes validated JSON atomically via a `.tmp` sibling file + `rename`. */
export async function writeJsonFileAtomic<T>(
  filePath: string,
  schema: z.ZodType<T>,
  data: T,
): Promise<void> {
  const validated = schema.parse(data);
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  await writeFile(tempPath, JSON.stringify(validated, null, 2), 'utf8');
  await rename(tempPath, filePath);
}

export function resolveSecretUpdate(
  current: string | undefined,
  incoming: string | undefined,
  clearRequested: boolean | undefined,
): string | undefined {
  if (clearRequested === true) return undefined;
  const trimmed = incoming?.trim() ?? '';

  return trimmed !== '' ? trimmed : current;
}

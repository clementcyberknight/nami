import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fail, ok, type Result } from '@pos/shared/result';
import { describeError, type Logger } from './logger';

export interface DotenvLoadSummary {
  readonly loadedFiles: readonly string[];
  readonly failedFiles: readonly string[];
  readonly skippedLines: number;
}

/**
 * Synchronous `.env` / `.env.local` loader for Electron main startup.
 * - Never overwrites existing non-empty `process.env` variables.
 * - Never swallows filesystem or syntax errors silently: logs structured context
 *   (file path, line numbers, error codes) without ever logging secret values.
 */
export function loadLocalEnvFiles(cwd: string, logger: Logger): Result<DotenvLoadSummary> {
  const candidates = [
    ...new Set([
      resolve(cwd, '.env.local'),
      resolve(cwd, '.env'),
      resolve(cwd, '..', '.env.local'),
      resolve(cwd, '..', '.env'),
    ]),
  ];

  const loadedFiles: string[] = [];
  const failedFiles: string[] = [];
  let skippedLines = 0;

  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;

    try {
      const content = readFileSync(filePath, 'utf8');
      skippedLines += applyEnvText(content, filePath, logger);
      loadedFiles.push(filePath);
    } catch (err: unknown) {
      failedFiles.push(filePath);
      logger.error('Failed to read local environment file', {
        filePath,
        ...describeError(err),
      });
    }
  }

  if (loadedFiles.length > 0) {
    logger.info('Loaded local environment files', {
      count: loadedFiles.length,
      skippedLines,
    });
  }

  if (failedFiles.length > 0) {
    return fail('INTERNAL', `Failed to read ${String(failedFiles.length)} environment file(s)`);
  }

  return ok({ loadedFiles, failedFiles, skippedLines });
}

function applyEnvText(content: string, filePath: string, logger: Logger): number {
  let skipped = 0;
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed || trimmed.startsWith('#')) continue;

    const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = cleaned.indexOf('=');

    if (eqIndex <= 0) {
      skipped += 1;
      logger.warn('Skipped malformed line in environment file (missing "=")', {
        filePath,
        line: index + 1,
      });
      continue;
    }

    const key = cleaned.slice(0, eqIndex).trim();

    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      skipped += 1;
      logger.warn('Skipped invalid variable name in environment file', {
        filePath,
        line: index + 1,
      });
      continue;
    }

    if (process.env[key] !== undefined && process.env[key] !== '') continue;

    let value = cleaned.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      // Strip trailing inline comments on unquoted values (e.g. `KEY=val # note`).
      const commentIdx = value.indexOf(' #');

      if (commentIdx >= 0) {
        value = value.slice(0, commentIdx).trim();
      }
    }

    process.env[key] = value;
  }

  return skipped;
}

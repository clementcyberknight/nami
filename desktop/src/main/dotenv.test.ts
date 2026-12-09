import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LogContext } from '@pos/shared/json';
import { loadLocalEnvFiles } from './dotenv';
import type { Logger } from './logger';

interface CapturedLog {
  readonly level: 'debug' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly context: LogContext | undefined;
}

interface FakeLoggerHarness {
  readonly logger: Logger;
  readonly entries: CapturedLog[];
}

function createFakeLogger(): FakeLoggerHarness {
  const entries: CapturedLog[] = [];

  const push =
    (level: CapturedLog['level']) =>
    (message: string, context?: LogContext): void => {
      entries.push({ level, message, context });
    };

  return {
    entries,
    logger: {
      debug: push('debug'),
      info: push('info'),
      warn: push('warn'),
      error: push('error'),
    },
  };
}

describe('loadLocalEnvFiles', () => {
  const createdDirs: string[] = [];
  const touchedKeys = ['MAYA_TEST_KEY_A', 'MAYA_TEST_KEY_B', 'MAYA_TEST_EXISTING'];

  afterEach(() => {
    for (const key of touchedKeys) {
      Reflect.deleteProperty(process.env, key);
    }

    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads .env.local before .env without overwriting existing process.env variables and warns on malformed lines', () => {
    const root = mkdtempSync(join(tmpdir(), 'maya-dotenv-'));
    createdDirs.push(root);
    const childDir = join(root, 'desktop');
    mkdirSync(childDir);

    process.env.MAYA_TEST_EXISTING = 'keep_me';
    writeFileSync(
      join(childDir, '.env.local'),
      ['MAYA_TEST_KEY_A="from_local"', 'MALFORMED_LINE_WITHOUT_EQUALS'].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(childDir, '.env'),
      [
        'MAYA_TEST_KEY_A=from_base',
        'export MAYA_TEST_KEY_B=hello_world # inline comment',
        'MAYA_TEST_EXISTING=overwrite_attempt',
      ].join('\n'),
      'utf8',
    );

    const { logger, entries } = createFakeLogger();
    const res = loadLocalEnvFiles(childDir, logger);

    expect(res.ok).toBe(true);

    if (res.ok) {
      expect(res.data.loadedFiles.length).toBe(2);
      expect(res.data.skippedLines).toBe(1);
    }

    expect(process.env.MAYA_TEST_KEY_A).toBe('from_local');
    expect(process.env.MAYA_TEST_KEY_B).toBe('hello_world');
    expect(process.env.MAYA_TEST_EXISTING).toBe('keep_me');
    expect(entries.some((entry) => entry.level === 'warn')).toBe(true);
  });

  it('logs a structured error and returns Result fail() instead of failing silently when an env path is unreadable', () => {
    const root = mkdtempSync(join(tmpdir(), 'maya-dotenv-err-'));
    createdDirs.push(root);
    const childDir = join(root, 'desktop');
    mkdirSync(childDir);
    // Creating a directory named `.env` triggers EISDIR on readFileSync.
    mkdirSync(join(childDir, '.env'));

    const { logger, entries } = createFakeLogger();
    const res = loadLocalEnvFiles(childDir, logger);

    expect(res.ok).toBe(false);

    if (!res.ok) {
      expect(res.error.code).toBe('INTERNAL');
    }

    const errorEntries = entries.filter((entry) => entry.level === 'error');
    expect(errorEntries.length).toBe(1);
    expect(errorEntries[0]?.message).toBe('Failed to read local environment file');
  });
});

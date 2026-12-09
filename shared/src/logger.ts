import type { ErrorDescription, LogContext } from './json.ts';

export type ProcessName = 'core' | 'main' | 'renderer';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type { ErrorDescription, LogContext };

export interface StructuredLogger {
  readonly debug: (message: string, context?: LogContext) => void;
  readonly info: (message: string, context?: LogContext) => void;
  readonly warn: (message: string, context?: LogContext) => void;
  readonly error: (message: string, context?: LogContext) => void;
}

export interface LogSink {
  readonly log: (line: string) => void;
  readonly warn: (line: string) => void;
  readonly error: (line: string) => void;
}

/**
 * Creates a scoped structured JSON logger (`AGENTS.md §8.H`).
 * Never log raw speech transcripts, payment credentials, or guest PII at `info` level.
 */
export function createProcessLogger(
  processName: ProcessName,
  module: string,
  sink: LogSink,
): StructuredLogger {
  const write = (level: LogLevel, message: string, context?: LogContext): void => {
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      process: processName,
      module,
      message,
      ...context,
    });

    if (level === 'error') {
      sink.error(entry);
    } else if (level === 'warn') {
      sink.warn(entry);
    } else {
      sink.log(entry);
    }
  };

  return {
    debug: (message, context) => {
      write('debug', message, context);
    },
    info: (message, context) => {
      write('info', message, context);
    },
    warn: (message, context) => {
      write('warn', message, context);
    },
    error: (message, context) => {
      write('error', message, context);
    },
  };
}

export function describeError(cause: unknown): ErrorDescription {
  if (cause instanceof Error) {
    return { errorName: cause.name, errorMessage: cause.message };
  }

  return { errorMessage: String(cause) };
}

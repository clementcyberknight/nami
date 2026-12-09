type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface CoreLogger {
  readonly debug: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly info: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly warn: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly error: (message: string, context?: Readonly<Record<string, unknown>>) => void;
}

/**
 * Structured logger for the Electron `utilityProcess` core (`AGENTS.md §8.H`).
 */
export function createCoreLogger(module: string): CoreLogger {
  const write = (
    level: LogLevel,
    message: string,
    context?: Readonly<Record<string, unknown>>,
  ): void => {
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      process: 'core',
      module,
      message,
      ...context,
    });
    if (level === 'error') {
      console.error(entry);
    } else if (level === 'warn') {
      console.warn(entry);
    } else {
      console.log(entry);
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

export function describeCoreError(err: unknown): Readonly<Record<string, unknown>> {
  if (err instanceof Error) {
    return { errorName: err.name, errorMessage: err.message };
  }
  return { errorMessage: String(err) };
}

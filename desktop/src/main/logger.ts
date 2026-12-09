type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  readonly debug: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly info: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly warn: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly error: (message: string, context?: Readonly<Record<string, unknown>>) => void;
}

/**
 * Minimal structured logger scoped to `{ process, module }`.
 * Swap the sink for electron-log/pino later without touching call sites.
 */
export function createLogger(module: string): Logger {
  const write = (level: LogLevel, message: string, context?: Readonly<Record<string, unknown>>): void => {
    const entry = JSON.stringify({ ts: new Date().toISOString(), level, process: 'main', module, message, ...context });
    if (level === 'error') {
      console.error(entry);
    } else if (level === 'warn') {
      console.warn(entry);
    } else {
      console.log(entry);
    }
  };
  return {
    debug: (message, context) => { write('debug', message, context); },
    info: (message, context) => { write('info', message, context); },
    warn: (message, context) => { write('warn', message, context); },
    error: (message, context) => { write('error', message, context); },
  };
}

export function describeError(err: unknown): Readonly<Record<string, unknown>> {
  if (err instanceof Error) {
    return { errorName: err.name, errorMessage: err.message };
  }
  return { errorMessage: String(err) };
}

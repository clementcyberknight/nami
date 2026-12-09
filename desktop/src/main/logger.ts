import {
  createProcessLogger,
  describeError,
  type ErrorDescription,
  type LogContext,
  type StructuredLogger,
} from '@pos/shared/logger';

export type { ErrorDescription, LogContext };

export type Logger = StructuredLogger;

export function createLogger(module: string): Logger {
  return createProcessLogger('main', module, console);
}

export { describeError };

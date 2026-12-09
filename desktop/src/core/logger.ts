import {
  createProcessLogger,
  describeError,
  type ErrorDescription,
  type LogContext,
  type StructuredLogger,
} from '@pos/shared/logger';

export type { ErrorDescription, LogContext };

export type CoreLogger = StructuredLogger;

export function createCoreLogger(module: string): CoreLogger {
  return createProcessLogger('core', module, console);
}

export function describeCoreError(cause: unknown): ErrorDescription {
  return describeError(cause);
}

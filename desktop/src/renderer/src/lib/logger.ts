import {
  createProcessLogger,
  describeError,
  type ErrorDescription,
  type LogContext,
  type StructuredLogger,
} from '@pos/shared/logger';

export type { ErrorDescription, LogContext };

export type RendererLogger = StructuredLogger;

export function createRendererLogger(module: string): RendererLogger {
  return createProcessLogger('renderer', module, console);
}

export { describeError };

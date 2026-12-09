import { useCallback, useEffect, useState } from 'react';
import type {
  MemoryBriefing,
  MemoryCommand,
  MemoryCommandResult,
  ProactiveReminderEvent,
} from '@pos/shared/memory';
import type { Result } from '@pos/shared/result';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('relate-memory-api');

export const relateMemoryDesktopClient = {
  execute: (command: MemoryCommand): Promise<Result<MemoryCommandResult>> =>
    window.posDesktop.executeMemoryCommand(command),
  subscribeDueReminders: (listener: (event: ProactiveReminderEvent) => void): (() => void) =>
    window.posDesktop.onReminderDue(listener),
};

export interface UseRelateMemoryResult {
  readonly memoryBriefing: MemoryBriefing | null;
  readonly isMemoryLoading: boolean;
  readonly executeMemoryCommand: (command: MemoryCommand) => Promise<Result<MemoryCommandResult>>;
  readonly refreshMemoryBriefing: () => Promise<void>;
}

export function useRelateMemory(): UseRelateMemoryResult {
  const [memoryBriefing, setMemoryBriefing] = useState<MemoryBriefing | null>(null);
  const [isMemoryLoading, setIsMemoryLoading] = useState(true);

  const executeMemoryCommand = useCallback(
    async (command: MemoryCommand): Promise<Result<MemoryCommandResult>> => {
      const res = await relateMemoryDesktopClient.execute(command);

      if (res.ok) {
        setMemoryBriefing(res.data.briefing);
      } else {
        logger.warn('Relate memory IPC command returned error', {
          kind: command.kind,
          code: res.error.code,
          reason: res.error.message,
        });
      }

      return res;
    },
    [],
  );

  const refreshMemoryBriefing = useCallback(async (): Promise<void> => {
    try {
      const res = await relateMemoryDesktopClient.execute({ kind: 'get_briefing' });

      if (res.ok) {
        setMemoryBriefing(res.data.briefing);
      }
    } catch (err: unknown) {
      logger.error('Failed to refresh Relate memory briefing', describeError(err));
    } finally {
      setIsMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    relateMemoryDesktopClient
      .execute({ kind: 'get_briefing' })
      .then((res) => {
        if (!active) return;

        if (res.ok) {
          setMemoryBriefing(res.data.briefing);
        } else {
          logger.warn('Initial Relate memory briefing load returned error', {
            code: res.error.code,
            reason: res.error.message,
          });
        }

        setIsMemoryLoading(false);
      })
      .catch((cause: unknown) => {
        logger.error('Failed to load initial Relate memory briefing', describeError(cause));

        if (active) setIsMemoryLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return {
    memoryBriefing,
    isMemoryLoading,
    executeMemoryCommand,
    refreshMemoryBriefing,
  };
}

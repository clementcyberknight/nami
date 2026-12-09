import { basename, join, resolve } from 'node:path';
import {
  mainToCoreMessageSchema,
  type CoreToMainMessage,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { ingestConversationTurnMemory } from './ai/memoryManager';
import { runPersonalAgentTurn } from './ai/personalAgent';
import { createCoreLogger, describeCoreError } from './logger';
import { RelateMemoryClient } from './memory/relateClient';

interface ParentPortLike {
  on(event: 'message', listener: (messageEvent: { data: unknown }) => void): void;
  postMessage(message: CoreToMainMessage): void;
}

function resolveDefaultMemoryPath(cwd: string): string {
  const envPath = process.env.RELATE_MEMORY_PATH?.trim() ?? '';
  if (envPath !== '') return envPath;
  const repoRoot = basename(cwd).toLowerCase() === 'desktop' ? resolve(cwd, '..') : resolve(cwd);
  return join(repoRoot, 'data', 'memory.rl');
}

function resolveParentPort(): ParentPortLike | null {
  if (!('parentPort' in process)) return null;
  const candidate: unknown = Reflect.get(process, 'parentPort');
  if (typeof candidate !== 'object' || candidate === null) return null;
  const onFn: unknown = Reflect.get(candidate, 'on');
  const postFn: unknown = Reflect.get(candidate, 'postMessage');
  if (typeof onFn === 'function' && typeof postFn === 'function') {
    return {
      on: (event, listener) => {
        onFn.call(candidate, event, listener);
      },
      postMessage: (msg) => {
        postFn.call(candidate, msg);
      },
    };
  }
  return null;
}

const logger = createCoreLogger('bootstrap');
const memoryPath = resolveDefaultMemoryPath(process.cwd());

// CLI seed mode (`npm run seed`): initializes ./data/memory.rl, prints stats JSON, and exits cleanly.
if (process.argv.includes('--seed')) {
  const client = new RelateMemoryClient(memoryPath);
  const briefing = client.getBriefing();
  client.close();
  process.stdout.write(
    `${JSON.stringify(
      {
        storePath: briefing.stats.storePath,
        mode: briefing.stats.mode,
        nodeCount: briefing.stats.nodeCount,
        relationshipCount: briefing.stats.relationshipCount,
        activeFactCount: briefing.stats.activeFactCount,
        openReminderCount: briefing.stats.openReminderCount,
        guestCount: briefing.stats.guestCount,
        noteCount: briefing.stats.noteCount,
      },
      null,
      2,
    )}\n`,
  );
  process.exit(0);
}

const relateMemory = new RelateMemoryClient(memoryPath);
const activeAborts = new Map<string, AbortController>();
const parentPort = resolveParentPort();
let reminderWatchTimer: ReturnType<typeof setInterval> | null = null;

function sendToMain(message: CoreToMainMessage): void {
  if (parentPort !== null) {
    parentPort.postMessage(message);
  }
}

function pollDueReminders(): void {
  relateMemory
    .claimDueReminders()
    .then((events) => {
      for (const payload of events) {
        sendToMain({ type: 'reminder_due', payload });
      }
    })
    .catch((err: unknown) => {
      logger.warn('Due-reminder watcher poll failed', describeCoreError(err));
    });
}

function handleMainMessage(msg: MainToCoreMessage): void {
  switch (msg.type) {
    case 'run_chat': {
      const controller = new AbortController();
      activeAborts.set(msg.input.requestId, controller);
      runPersonalAgentTurn({
        input: msg.input,
        config: msg.resolvedConfig,
        relateMemory,
        abortSignal: controller.signal,
        emit: (event) => {
          sendToMain({ type: 'stream_event', event });
        },
      })
        .catch((err: unknown) => {
          logger.error('Unhandled error in runPersonalAgentTurn', describeCoreError(err));
          sendToMain({
            type: 'stream_event',
            event: {
              kind: 'turn_error',
              requestId: msg.input.requestId,
              message: err instanceof Error ? err.message : 'Internal core agent failure',
            },
          });
        })
        .finally(() => {
          activeAborts.delete(msg.input.requestId);
        });
      return;
    }

    case 'cancel_chat': {
      const existing = activeAborts.get(msg.requestId);
      if (existing !== undefined) {
        existing.abort();
        activeAborts.delete(msg.requestId);
      }
      return;
    }

    case 'memory_command': {
      const execPromise =
        msg.command.kind === 'ingest_turn'
          ? ingestConversationTurnMemory({
              relateMemory,
              ...(msg.resolvedConfig !== undefined ? { config: msg.resolvedConfig } : {}),
              source: msg.command.source,
              userText: msg.command.userText,
              assistantText: msg.command.assistantText,
              ...(msg.command.ownerName !== undefined ? { ownerName: msg.command.ownerName } : {}),
              ...(msg.command.businessName !== undefined
                ? { businessName: msg.command.businessName }
                : {}),
              ...(msg.command.hadExplicitMemoryToolCall !== undefined
                ? { hadExplicitMemoryToolCall: msg.command.hadExplicitMemoryToolCall }
                : {}),
            })
          : relateMemory.executeCommand(msg.command);

      execPromise
        .then((result) => {
          sendToMain({
            type: 'memory_result',
            requestId: msg.requestId,
            result,
          });
        })
        .catch((err: unknown) => {
          logger.error('Relate memory command failed', describeCoreError(err));
          sendToMain({
            type: 'memory_error',
            requestId: msg.requestId,
            message: err instanceof Error ? err.message : 'Relate graph command failed',
          });
        });
      return;
    }

    case 'shutdown': {
      if (reminderWatchTimer !== null) {
        clearInterval(reminderWatchTimer);
        reminderWatchTimer = null;
      }
      for (const controller of activeAborts.values()) {
        controller.abort();
      }
      activeAborts.clear();
      relateMemory.close();
      sendToMain({ type: 'shutdown_ack' });
      process.exit(0);
    }
  }
}

if (parentPort !== null) {
  parentPort.on('message', (event) => {
    const parsed = mainToCoreMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      logger.warn('Rejected invalid message from main process');
      return;
    }
    handleMainMessage(parsed.data);
  });
  reminderWatchTimer = setInterval(pollDueReminders, 2_000);
  sendToMain({ type: 'ready' });
  logger.info('Core utilityProcess ready', { memoryPath });
}

import { writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  mainToCoreMessageSchema,
  type CoreToMainMessage,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { ingestConversationTurnMemory, type IngestConversationTurnParams } from './ai/memoryManager';
import { runPersonalAgentTurn } from './ai/personalAgent';
import { createCoreLogger, describeCoreError } from './logger';
import { RelateMemoryClient } from './memory/relateClient';
import type { CoreParentPort } from './process';
import { WakeWordEngine } from './voice/wakeWordEngine';

function resolveDefaultMemoryPath(cwd: string): string {
  const envPath = process.env.RELATE_MEMORY_PATH?.trim() ?? '';

  if (envPath !== '') return envPath;
  const repoRoot = basename(cwd).toLowerCase() === 'desktop' ? resolve(cwd, '..') : resolve(cwd);

  return join(repoRoot, 'data', 'memory.rl');
}

function resolveDefaultWakeWordModelsDir(cwd: string): string {
  const envDir = process.env.WAKE_WORD_MODELS_DIR?.trim() ?? '';

  if (envDir !== '') return envDir;
  const repoRoot = basename(cwd).toLowerCase() === 'desktop' ? resolve(cwd, '..') : resolve(cwd);

  return join(repoRoot, 'desktop', 'resources', 'models');
}

const logger = createCoreLogger('bootstrap');
const memoryPath = resolveDefaultMemoryPath(process.cwd());

const wakeWordProfilePath =
  (process.env.WAKE_WORD_PROFILE_PATH?.trim() ?? '') !== ''
    ? (process.env.WAKE_WORD_PROFILE_PATH?.trim() ?? '')
    : join(dirname(memoryPath), 'wake-word-profile.json');

const wakeWordModelsDir = resolveDefaultWakeWordModelsDir(process.cwd());

// CLI seed mode (`npm run seed`): initializes ./data/memory.rl + ./data/seed-state.json, prints stats JSON, and exits cleanly.
if (process.argv.includes('--seed')) {
  const client = new RelateMemoryClient(memoryPath, { seedDemoData: true });
  const briefing = client.getBriefing();
  client.close();
  const seedMarkerPath = join(dirname(memoryPath), 'seed-state.json');
  writeFileSync(
    seedMarkerPath,
    `${JSON.stringify({ seeded: true, seededAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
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

const relateMemory = new RelateMemoryClient(memoryPath, { seedDemoData: false });

const wakeWordEngine = new WakeWordEngine({
  profilePath: wakeWordProfilePath,
  modelsDir: wakeWordModelsDir,
});

const activeAborts = new Map<string, AbortController>();

const candidatePort: CoreParentPort | null | undefined =
  'parentPort' in process ? process.parentPort : null;

const parentPort = candidatePort ?? null;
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
    .catch((cause: unknown) => {
      logger.warn('Due-reminder watcher poll failed', describeCoreError(cause));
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
        .catch((cause: unknown) => {
          logger.error('Unhandled error in runPersonalAgentTurn', describeCoreError(cause));
          sendToMain({
            type: 'stream_event',
            event: {
              kind: 'turn_error',
              requestId: msg.input.requestId,
              message: cause instanceof Error ? cause.message : 'Internal core agent failure',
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
      let execPromise: ReturnType<typeof relateMemory.executeCommand>;

      if (msg.command.kind === 'ingest_turn') {
        const ingestParams: IngestConversationTurnParams = {
          relateMemory,
          source: msg.command.source,
          userText: msg.command.userText,
          assistantText: msg.command.assistantText,
        };

        if (msg.resolvedConfig !== undefined) {
          ingestParams.config = msg.resolvedConfig;
        }

        if (msg.command.ownerName !== undefined) {
          ingestParams.ownerName = msg.command.ownerName;
        }

        if (msg.command.businessName !== undefined) {
          ingestParams.businessName = msg.command.businessName;
        }

        if (msg.command.hadExplicitMemoryToolCall !== undefined) {
          ingestParams.hadExplicitMemoryToolCall = msg.command.hadExplicitMemoryToolCall;
        }

        execPromise = ingestConversationTurnMemory(ingestParams);
      } else {
        execPromise = relateMemory.executeCommand(msg.command);
      }

      execPromise
        .then((result) => {
          sendToMain({
            type: 'memory_result',
            requestId: msg.requestId,
            result,
          });
        })
        .catch((cause: unknown) => {
          logger.error('Relate memory command failed', describeCoreError(cause));
          sendToMain({
            type: 'memory_error',
            requestId: msg.requestId,
            message: cause instanceof Error ? cause.message : 'Relate graph command failed',
          });
        });

      return;
    }

    case 'wake_word_command': {
      wakeWordEngine
        .executeCommand(msg.command)
        .then((result) => {
          sendToMain({
            type: 'wake_word_result',
            requestId: msg.requestId,
            result,
          });
        })
        .catch((cause: unknown) => {
          logger.error('Local wake-word ONNX command failed', describeCoreError(cause));
          sendToMain({
            type: 'wake_word_error',
            requestId: msg.requestId,
            message: cause instanceof Error ? cause.message : 'Wake-word engine failed',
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

import { BrowserWindow, Notification, utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import {
  coreToMainMessageSchema,
  type AgentChatStreamEvent,
  type AgentRunChatInput,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { IPC_PUSH_CHANNELS } from '@pos/shared/ipcChannels';
import type { IpcWirePayload } from '@pos/shared/json';
import type { MemoryCommand, MemoryCommandResult, ProactiveReminderEvent } from '@pos/shared/memory';
import type { AiSettingsStore } from './aiSettingsStore';
import type { Logger } from './logger';

const MEMORY_COMMAND_TIMEOUT_MS = 8_000;
const MEMORY_INGEST_TIMEOUT_MS = 16_000;

interface PendingMemoryCall {
  readonly resolve: (result: MemoryCommandResult) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface CoreSupervisor {
  readonly runChatTurn: (input: AgentRunChatInput) => Promise<boolean>;
  readonly cancelChatTurn: (requestId: string) => boolean;
  readonly executeMemoryCommand: (command: MemoryCommand) => Promise<MemoryCommandResult>;
  readonly shutdown: () => Promise<void>;
}

function broadcastAgentEvent(event: AgentChatStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_PUSH_CHANNELS.agentChatEvent, event);
    }
  }
}

function broadcastDueReminder(payload: ProactiveReminderEvent): void {
  if (Notification.isSupported()) {
    new Notification({ title: 'Maya Reminder', body: payload.reminder.text, silent: true }).show();
  }

  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_PUSH_CHANNELS.memoryReminderDue, payload);
    }
  }
}

/**
 * Spawns & supervises the dedicated Electron `utilityProcess` ("core process")
 * owning `./data/memory.rl` (`@relate/relate`) and Vercel AI SDK (`ai`) (`AGENTS.md §7.B`).
 */
export function createCoreSupervisor(
  aiSettingsStore: AiSettingsStore,
  relateMemoryPath: string,
  logger: Logger,
): CoreSupervisor {
  let child: UtilityProcess | null = null;
  let shuttingDown = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingMemoryCalls = new Map<string, PendingMemoryCall>();

  const failPendingMemoryCalls = (reason: string): void => {
    for (const [reqId, pending] of pendingMemoryCalls.entries()) {
      clearTimeout(pending.timer);
      pendingMemoryCalls.delete(reqId);
      pending.reject(new Error(reason));
    }
  };

  const ensureSpawned = (): UtilityProcess => {
    if (child !== null) return child;

    const coreEntry = join(import.meta.dirname, 'core.js');

    const proc = utilityProcess.fork(coreEntry, [], {
      serviceName: 'Maya Core Agent & Relate Memory',
      stdio: 'pipe',
      env: {
        NODE_ENV: process.env.NODE_ENV ?? 'production',
        RELATE_MEMORY_PATH: relateMemoryPath,
      },
    });

    proc.stdout?.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();

      if (line !== '') logger.debug('core stdout', { outputLength: line.length });
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();

      if (line !== '') logger.warn('core stderr', { outputLength: line.length });
    });

    proc.on('message', (raw: IpcWirePayload) => {
      const parsed = coreToMainMessageSchema.safeParse(raw);

      if (!parsed.success) {
        logger.warn('Dropped malformed message from core utilityProcess');

        return;
      }

      const msg = parsed.data;

      if (msg.type === 'stream_event') {
        broadcastAgentEvent(msg.event);
      } else if (msg.type === 'reminder_due') {
        broadcastDueReminder(msg.payload);
      } else if (msg.type === 'memory_result') {
        const pending = pendingMemoryCalls.get(msg.requestId);

        if (pending !== undefined) {
          clearTimeout(pending.timer);
          pendingMemoryCalls.delete(msg.requestId);
          pending.resolve(msg.result);
        }
      } else if (msg.type === 'memory_error') {
        const pending = pendingMemoryCalls.get(msg.requestId);

        if (pending !== undefined) {
          clearTimeout(pending.timer);
          pendingMemoryCalls.delete(msg.requestId);
          pending.reject(new Error(msg.message));
        }
      }
    });

    proc.on('exit', (code) => {
      child = null;
      failPendingMemoryCalls('Core process exited while executing Relate memory command');

      if (!shuttingDown) {
        logger.warn('Core utilityProcess exited unexpectedly; scheduling restart', { code });
        restartTimer = setTimeout(() => {
          restartTimer = null;

          if (!shuttingDown) ensureSpawned();
        }, 500);
      }
    });

    child = proc;

    return proc;
  };

  const postToCore = (msg: MainToCoreMessage): boolean => {
    const proc = ensureSpawned();
    proc.postMessage(msg);

    return true;
  };

  ensureSpawned();

  return {
    async runChatTurn(input: AgentRunChatInput): Promise<boolean> {
      const resolvedConfig = await aiSettingsStore.resolveRuntimeConfig();

      return postToCore({
        type: 'run_chat',
        input,
        resolvedConfig,
      });
    },

    cancelChatTurn(requestId: string): boolean {
      if (child === null) return false;
      child.postMessage({ type: 'cancel_chat', requestId });

      return true;
    },

    async executeMemoryCommand(command: MemoryCommand): Promise<MemoryCommandResult> {
      const requestId = crypto.randomUUID();

      const resolvedConfig =
        command.kind === 'ingest_turn' ? await aiSettingsStore.resolveRuntimeConfig() : undefined;

      const timeoutMs =
        command.kind === 'ingest_turn' ? MEMORY_INGEST_TIMEOUT_MS : MEMORY_COMMAND_TIMEOUT_MS;

      return new Promise<MemoryCommandResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingMemoryCalls.delete(requestId);
          reject(new Error('Relate memory command timed out'));
        }, timeoutMs);

        pendingMemoryCalls.set(requestId, { resolve, reject, timer });

        const memoryMessage: Extract<MainToCoreMessage, { type: 'memory_command' }> = {
          type: 'memory_command',
          requestId,
          command,
        };

        if (resolvedConfig !== undefined) {
          memoryMessage.resolvedConfig = resolvedConfig;
        }

        postToCore(memoryMessage);
      });
    },

    async shutdown(): Promise<void> {
      shuttingDown = true;
      failPendingMemoryCalls('Application shutting down');

      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }

      if (child === null) return;
      const active = child;
      child = null;

      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          active.kill();
          resolve();
        }, 2_000);

        active.once('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
        active.postMessage({ type: 'shutdown' });
      });
    },
  };
}

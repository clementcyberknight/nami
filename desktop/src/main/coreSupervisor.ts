import { BrowserWindow, Notification, utilityProcess, type UtilityProcess } from 'electron';
import { dirname, join } from 'node:path';
import {
  coreToMainMessageSchema,
  type AgentChatStreamEvent,
  type AgentRunChatInput,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { IPC_PUSH_CHANNELS } from '@pos/shared/ipcChannels';
import type { IpcWirePayload } from '@pos/shared/json';
import type { MemoryCommand, MemoryCommandResult, ProactiveReminderEvent } from '@pos/shared/memory';
import type { WakeWordCommand, WakeWordCommandResult } from '@pos/shared/wakeWord';
import { resolveAiEnvConfig } from './aiEnvConfig';
import type { Logger } from './logger';

const MEMORY_COMMAND_TIMEOUT_MS = 8_000;
const MEMORY_INGEST_TIMEOUT_MS = 16_000;
const WAKE_WORD_COMMAND_TIMEOUT_MS = 10_000;

interface PendingRpcCall<T> {
  readonly resolve: (result: T) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const ALLOWLISTED_OS_ENV_KEYS = [
  'SystemRoot',
  'WINDIR',
  'SystemDrive',
  'COMSPEC',
  'PATHEXT',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
] as const;

function buildCoreProcessEnv(relateMemoryPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  env.NODE_ENV = process.env.NODE_ENV ?? 'production';
  env.RELATE_MEMORY_PATH = relateMemoryPath;
  env.WAKE_WORD_PROFILE_PATH = join(dirname(relateMemoryPath), 'wake-word-profile.json');
  env.WAKE_WORD_MODELS_DIR = join(import.meta.dirname, '../../resources/models');

  for (const key of ALLOWLISTED_OS_ENV_KEYS) {
    const val = process.env[key];

    if (val !== undefined && val !== '') {
      env[key] = val;
    }
  }

  return env;
}

export interface CoreSupervisor {
  readonly runChatTurn: (input: AgentRunChatInput) => boolean;
  readonly cancelChatTurn: (requestId: string) => boolean;
  readonly executeMemoryCommand: (command: MemoryCommand) => Promise<MemoryCommandResult>;
  readonly executeWakeWordCommand: (command: WakeWordCommand) => Promise<WakeWordCommandResult>;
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
    const icon = join(import.meta.dirname, '../../resources/icon.png');
    new Notification({
      title: 'Nami Reminder',
      body: payload.reminder.text,
      icon,
      silent: true,
    }).show();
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
  relateMemoryPath: string,
  logger: Logger,
): CoreSupervisor {
  let child: UtilityProcess | null = null;
  let shuttingDown = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingMemoryCalls = new Map<string, PendingRpcCall<MemoryCommandResult>>();
  const pendingWakeWordCalls = new Map<string, PendingRpcCall<WakeWordCommandResult>>();

  const failPendingMemoryCalls = (reason: string): void => {
    for (const [reqId, pending] of pendingMemoryCalls.entries()) {
      clearTimeout(pending.timer);
      pendingMemoryCalls.delete(reqId);
      pending.reject(new Error(reason));
    }

    for (const [reqId, pending] of pendingWakeWordCalls.entries()) {
      clearTimeout(pending.timer);
      pendingWakeWordCalls.delete(reqId);
      pending.reject(new Error(reason));
    }
  };

  const ensureSpawned = (): UtilityProcess => {
    if (child !== null) return child;

    const coreEntry = join(import.meta.dirname, 'core.js');

    const proc = utilityProcess.fork(coreEntry, [], {
      serviceName: 'Nami Core Agent & Relate Memory',
      stdio: 'pipe',
      env: buildCoreProcessEnv(relateMemoryPath),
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
      } else if (msg.type === 'wake_word_result') {
        const pending = pendingWakeWordCalls.get(msg.requestId);

        if (pending !== undefined) {
          clearTimeout(pending.timer);
          pendingWakeWordCalls.delete(msg.requestId);
          pending.resolve(msg.result);
        }
      } else if (msg.type === 'wake_word_error') {
        const pending = pendingWakeWordCalls.get(msg.requestId);

        if (pending !== undefined) {
          clearTimeout(pending.timer);
          pendingWakeWordCalls.delete(msg.requestId);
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
    runChatTurn(input: AgentRunChatInput): boolean {
      const resolvedConfig = resolveAiEnvConfig();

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
      const resolvedConfig = command.kind === 'ingest_turn' ? resolveAiEnvConfig() : undefined;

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

    async executeWakeWordCommand(command: WakeWordCommand): Promise<WakeWordCommandResult> {
      const requestId = crypto.randomUUID();

      return new Promise<WakeWordCommandResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingWakeWordCalls.delete(requestId);
          reject(new Error('Local wake-word ONNX command timed out'));
        }, WAKE_WORD_COMMAND_TIMEOUT_MS);

        pendingWakeWordCalls.set(requestId, { resolve, reject, timer });

        postToCore({
          type: 'wake_word_command',
          requestId,
          command,
        });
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

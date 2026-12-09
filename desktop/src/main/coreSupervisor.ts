import { BrowserWindow, utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import {
  coreToMainMessageSchema,
  type AgentChatStreamEvent,
  type AgentRunChatInput,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { IPC_PUSH_CHANNELS } from '@pos/shared/ipcChannels';
import type { AiSettingsStore } from './aiSettingsStore';
import type { Logger } from './logger';

export interface CoreSupervisor {
  readonly runChatTurn: (input: AgentRunChatInput) => Promise<boolean>;
  readonly cancelChatTurn: (requestId: string) => boolean;
  readonly shutdown: () => Promise<void>;
}

function broadcastAgentEvent(event: AgentChatStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_PUSH_CHANNELS.agentChatEvent, event);
    }
  }
}

/**
 * Spawns & supervises the dedicated Electron `utilityProcess` ("core process")
 * running Vercel AI SDK (`ai`) tool orchestration off the main thread (`AGENTS.md §7.B`).
 */
export function createCoreSupervisor(
  aiSettingsStore: AiSettingsStore,
  logger: Logger,
): CoreSupervisor {
  let child: UtilityProcess | null = null;
  let shuttingDown = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  const ensureSpawned = (): UtilityProcess => {
    if (child !== null) return child;

    const coreEntry = join(import.meta.dirname, 'core.js');
    const proc = utilityProcess.fork(coreEntry, [], {
      serviceName: 'Maya Core Agent',
      stdio: 'pipe',
      env: {
        NODE_ENV: process.env.NODE_ENV ?? 'production',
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

    proc.on('message', (raw: unknown) => {
      const parsed = coreToMainMessageSchema.safeParse(raw);
      if (!parsed.success) {
        logger.warn('Dropped malformed message from core utilityProcess');
        return;
      }
      if (parsed.data.type === 'stream_event') {
        broadcastAgentEvent(parsed.data.event);
      }
    });

    proc.on('exit', (code) => {
      child = null;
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

  // Pre-warm core process at startup so first chat turn has zero fork latency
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

    async shutdown(): Promise<void> {
      shuttingDown = true;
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
        }, 1_500);
        active.once('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
        active.postMessage({ type: 'shutdown' });
      });
    },
  };
}

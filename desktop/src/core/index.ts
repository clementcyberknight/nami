import {
  mainToCoreMessageSchema,
  type CoreToMainMessage,
  type MainToCoreMessage,
} from '@pos/shared/aiAgent';
import { runPersonalAgentTurn } from './ai/personalAgent';
import { createCoreLogger, describeCoreError } from './logger';

interface ParentPortLike {
  on(event: 'message', listener: (messageEvent: { data: unknown }) => void): void;
  postMessage(message: CoreToMainMessage): void;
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
const activeAborts = new Map<string, AbortController>();
const parentPort = resolveParentPort();

function sendToMain(message: CoreToMainMessage): void {
  if (parentPort !== null) {
    parentPort.postMessage(message);
  }
}

function handleMainMessage(msg: MainToCoreMessage): void {
  switch (msg.type) {
    case 'run_chat': {
      const controller = new AbortController();
      activeAborts.set(msg.input.requestId, controller);
      runPersonalAgentTurn({
        input: msg.input,
        config: msg.resolvedConfig,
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

    case 'shutdown': {
      for (const controller of activeAborts.values()) {
        controller.abort();
      }
      activeAborts.clear();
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
  sendToMain({ type: 'ready' });
  logger.info('Core utilityProcess ready');
}

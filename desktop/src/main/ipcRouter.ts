import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { ipcContract, type IpcInput, type IpcOutput } from '@pos/shared/ipc';
import { IPC_CHANNELS, type IpcChannel } from '@pos/shared/ipcChannels';
import type { IpcWirePayload } from '@pos/shared/json';
import { fail, ok, type Result } from '@pos/shared/result';
import { describeError, type Logger } from './logger';
import { isSameOrigin } from './url';

export type IpcHandler<C extends IpcChannel> = (input: IpcInput<C>) => Promise<IpcOutput<C>> | IpcOutput<C>;

/** Every channel in the contract must have a handler; the compiler enforces exhaustiveness. */
export type IpcHandlerMap = { readonly [C in IpcChannel]: IpcHandler<C> };

/**
 * Registers all IPC handlers. For each call: verify sender origin,
 * validate input, run the handler, validate output, return a `Result`.
 */
export function registerIpcHandlers(handlers: IpcHandlerMap, appOrigin: string, logger: Logger): void {
  for (const channel of Object.values(IPC_CHANNELS)) {
    registerChannel(channel, handlers[channel], appOrigin, logger);
  }
}

function registerChannel<C extends IpcChannel>(
  channel: C,
  handler: IpcHandlerMap[C],
  appOrigin: string,
  logger: Logger,
): void {
  const contract = ipcContract[channel];

  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, rawInput: IpcWirePayload): Promise<Result<IpcOutput<C>>> => {
    if (!isTrustedSender(event, appOrigin)) {
      logger.warn('Rejected IPC from untrusted sender', { channel });

      return fail('UNAUTHORIZED_SENDER', 'Sender is not allowed');
    }

    const input = contract.input.safeParse(rawInput);

    if (!input.success) {
      return fail('INVALID_INPUT', 'Invalid request payload');
    }

    try {
      const output: IpcOutput<C> = contract.output.parse(await handler(input.data));

      return ok(output);
    } catch (err: unknown) {
      logger.error('IPC handler failed', { channel, ...describeError(err) });

      return fail('INTERNAL', 'Request failed');
    }
  });
}

function isTrustedSender(event: IpcMainInvokeEvent, appOrigin: string): boolean {
  const frame = event.senderFrame;

  return frame !== null && isSameOrigin(frame.url, appOrigin);
}

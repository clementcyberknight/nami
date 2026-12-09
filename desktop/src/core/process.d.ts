import type { CoreToMainMessage } from '@pos/shared/aiAgent';
import type { IpcWirePayload } from '@pos/shared/json';

export interface CoreParentPort {
  on(event: 'message', listener: (messageEvent: { readonly data: IpcWirePayload }) => void): void;
  postMessage(message: CoreToMainMessage): void;
}

declare global {
  namespace NodeJS {
    interface Process {
      readonly parentPort?: CoreParentPort;
    }
  }
}

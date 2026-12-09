/// <reference types="vite/client" />
import type { PosDesktopApi } from '@pos/shared/ipc';

declare global {
  interface Window {
    readonly posDesktop: PosDesktopApi;
  }
}

export {};

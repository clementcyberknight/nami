import { app, BrowserWindow } from 'electron';
import type { IpcHandlerMap } from './ipcRouter';
import type { OnboardingStore } from './onboardingStore';

/** Main-process handlers. POS & AI business logic will live in the core utilityProcess. */
export function createIpcHandlers(onboardingStore: OnboardingStore): IpcHandlerMap {
  return {
    'app:getInfo': () => ({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
    }),
    'onboarding:getProfile': () => onboardingStore.load(),
    'onboarding:saveProfile': (input) => onboardingStore.save(input),
    'onboarding:resetProfile': () => onboardingStore.reset(),
  };
}

export function focusExistingWindow(): void {
  const [window] = BrowserWindow.getAllWindows();
  if (window === undefined) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.focus();
}

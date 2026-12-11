import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CoreSupervisor } from './coreSupervisor';
import type { IpcHandlerMap } from './ipcRouter';
import type { Logger } from './logger';
import type { OnboardingStore } from './onboardingStore';
import { printThermalReceiptWindow } from './receiptPrinter';
import type { VoiceAgentBridge } from './voiceAgentBridge';
import type { VoiceSettingsStore } from './voiceSettingsStore';

export interface HandlerDependencies {
  readonly dataDir: string;
  readonly onboardingStore: OnboardingStore;
  readonly coreSupervisor: CoreSupervisor;
  readonly voiceSettingsStore: VoiceSettingsStore;
  readonly voiceBridge: VoiceAgentBridge;
  readonly printLogger: Logger;
}

export function createIpcHandlers(deps: HandlerDependencies): IpcHandlerMap {
  return {
    'app:getInfo': () => ({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      isDemoSeeded: existsSync(join(deps.dataDir, 'seed-state.json')),
    }),
    'onboarding:getProfile': () => deps.onboardingStore.load(),
    'onboarding:saveProfile': async (input) => {
      const saved = await deps.onboardingStore.save(input);
      deps.coreSupervisor
        .executeMemoryCommand({
          kind: 'sync_owner_business',
          businessName: saved.businessName,
          ownerName: saved.ownerName,
          revenueRange: saved.revenueBand,
          teamSize: saved.teamSizeBand,
        })
        .catch((cause: unknown) => {
          deps.printLogger.warn('Failed to sync saved onboarding profile into Relate graph', {
            reason: cause instanceof Error ? cause.message : String(cause),
          });
        });

      return saved;
    },
    'onboarding:resetProfile': () => deps.onboardingStore.reset(),
    'pos:printReceipt': (input) => printThermalReceiptWindow(input, deps.printLogger),
    'agent:runChat': (input) => deps.coreSupervisor.runChatTurn(input),
    'agent:cancelChat': (input) => deps.coreSupervisor.cancelChatTurn(input.requestId),
    'memory:execute': (input) => deps.coreSupervisor.executeMemoryCommand(input),
    'voice:getSettings': () => deps.voiceSettingsStore.getSettings(),
    'voice:saveSettings': (input) => deps.voiceSettingsStore.saveSettings(input),
    'voice:startSession': (input) => deps.voiceBridge.startSession(input),
    'voice:stopSession': (input) => deps.voiceBridge.stopSession(input.sessionId),
    'voice:appendAudio': (input) => deps.voiceBridge.appendAudio(input),
    'voice:sendTextTurn': (input) => deps.voiceBridge.sendTextTurn(input),
    'voice:submitToolOutput': (input) => deps.voiceBridge.submitToolOutput(input),
    'voice:interrupt': (input) => deps.voiceBridge.interrupt(input),
    'voice:updateContext': (input) => deps.voiceBridge.updateContext(input),
    'wakeWord:execute': (input) => deps.coreSupervisor.executeWakeWordCommand(input),
  };
}

export function focusExistingWindow(): void {
  const [window] = BrowserWindow.getAllWindows();

  if (window === undefined) return;

  if (window.isMinimized()) window.restore();
  window.focus();
}

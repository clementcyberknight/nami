import { app, BrowserWindow } from 'electron';
import { mkdir } from 'node:fs/promises';
import { createAiSettingsStore } from './aiSettingsStore';
import { createCoreSupervisor } from './coreSupervisor';
import { resolveAppStoragePaths } from './dataPaths';
import { loadLocalEnvFiles } from './dotenv';
import { createIpcHandlers, focusExistingWindow } from './handlers';
import { registerIpcHandlers } from './ipcRouter';
import { createLogger, describeError } from './logger';
import { createOnboardingStore } from './onboardingStore';
import { handleAppProtocol, registerAppScheme } from './protocol';
import { resolveRendererTarget } from './rendererTarget';
import { buildContentSecurityPolicy, hardenDefaultSession, installNavigationGuards } from './security';
import { createVoiceAgentBridge } from './voiceAgentBridge';
import { createVoiceSettingsStore } from './voiceSettingsStore';
import { createMainWindow } from './window';

const dotenvLogger = createLogger('dotenv');
const envResult = loadLocalEnvFiles(process.cwd(), dotenvLogger);

if (!envResult.ok) {
  dotenvLogger.warn('Continuing startup after environment file read failure', {
    code: envResult.error.code,
    reason: envResult.error.message,
  });
}

const logger = createLogger('lifecycle');

app.enableSandbox();

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

registerAppScheme();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusExistingWindow);
  startApp();
}

function startApp(): void {
  const target = resolveRendererTarget(app.isPackaged, process.env.ELECTRON_RENDERER_URL);
  installNavigationGuards(target.origin, logger);

  app
    .whenReady()
    .then(async () => {
      const csp = buildContentSecurityPolicy(target);
      hardenDefaultSession(target, csp, logger);

      if (!target.isDevServer) {
        handleAppProtocol(target.rendererDir, csp);
      }

      const paths = resolveAppStoragePaths({
        isPackaged: app.isPackaged,
        cwd: process.cwd(),
        userDataDir: app.getPath('userData'),
      });

      await mkdir(paths.dataDir, { recursive: true });

      const onboardingStore = createOnboardingStore(
        paths.onboardingProfilePath,
        createLogger('onboarding-store'),
      );

      const aiSettingsStore = createAiSettingsStore(
        paths.aiSettingsPath,
        createLogger('ai-settings'),
      );

      const coreSupervisor = createCoreSupervisor(
        aiSettingsStore,
        paths.relateMemoryPath,
        createLogger('core-supervisor'),
      );

      // Sync existing onboarding owner & business profile into Relate ./data/memory.rl on boot
      onboardingStore
        .load()
        .then((existing) => {
          if (existing === null) return;

          return coreSupervisor.executeMemoryCommand({
            kind: 'sync_owner_business',
            businessName: existing.businessName,
            ownerName: existing.ownerName,
            revenueRange: existing.revenueBand,
            teamSize: existing.teamSizeBand,
          });
        })
        .catch((cause: unknown) => {
          logger.warn('Initial Relate onboarding profile sync skipped', describeError(cause));
        });

      const voiceSettingsStore = createVoiceSettingsStore(
        paths.voiceSettingsPath,
        createLogger('voice-settings'),
      );

      const voiceBridge = createVoiceAgentBridge(voiceSettingsStore, createLogger('voice-bridge'));

      app.on('before-quit', () => {
        voiceBridge.closeAll();
        void coreSupervisor.shutdown();
      });

      registerIpcHandlers(
        createIpcHandlers({
          onboardingStore,
          aiSettingsStore,
          coreSupervisor,
          voiceSettingsStore,
          voiceBridge,
          printLogger: createLogger('receipt-printer'),
        }),
        target.origin,
        logger,
      );
      createMainWindow({ url: target.url, logger });

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow({ url: target.url, logger });
        }
      });
      logger.info('App ready', { devServer: target.isDevServer, dataDir: paths.dataDir });
    })
    .catch((cause: unknown) => {
      logger.error('Startup failed', describeError(cause));
      app.quit();
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

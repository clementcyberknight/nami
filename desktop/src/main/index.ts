import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { createIpcHandlers, focusExistingWindow } from './handlers';
import { registerIpcHandlers } from './ipcRouter';
import { createLogger, describeError } from './logger';
import { createOnboardingStore } from './onboardingStore';
import { handleAppProtocol, registerAppScheme } from './protocol';
import { resolveRendererTarget } from './rendererTarget';
import { buildContentSecurityPolicy, hardenDefaultSession, installNavigationGuards } from './security';
import { createMainWindow } from './window';

const logger = createLogger('lifecycle');

app.enableSandbox();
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
    .then(() => {
      const csp = buildContentSecurityPolicy(target);
      hardenDefaultSession(target, csp, logger);
      if (!target.isDevServer) {
        handleAppProtocol(target.rendererDir, csp);
      }
      const onboardingStore = createOnboardingStore(
        join(app.getPath('userData'), 'onboarding-profile.json'),
        createLogger('onboarding-store'),
      );
      registerIpcHandlers(createIpcHandlers(onboardingStore), target.origin, logger);
      createMainWindow({ url: target.url, logger });

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow({ url: target.url, logger });
        }
      });
      logger.info('App ready', { devServer: target.isDevServer });
    })
    .catch((err: unknown) => {
      logger.error('Startup failed', describeError(err));
      app.quit();
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

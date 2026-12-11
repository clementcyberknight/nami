import { BrowserWindow, nativeImage } from 'electron';
import { join } from 'node:path';
import { describeError, type Logger } from './logger';

export interface MainWindowOptions {
  readonly url: string;
  readonly logger: Logger;
}

function resolveWindowIconPath(): string {
  const filename = process.platform === 'win32' ? 'icon.ico' : 'icon.png';

  return join(__dirname, '../../resources', filename);
}

/** BrowserWindow factory with the mandatory secure webPreferences (AGENTS.md §7.A). */
export function createMainWindow({ url, logger }: MainWindowOptions): BrowserWindow {
  const iconPath = resolveWindowIconPath();
  const icon = nativeImage.createFromPath(iconPath);

  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Nami',
    icon: icon.isEmpty() ? iconPath : icon,
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  if (!icon.isEmpty()) {
    window.setIcon(icon);
  }

  window.once('ready-to-show', () => {
    window.show();
  });

  window.loadURL(url).catch((cause: unknown) => {
    logger.error('Failed to load renderer', describeError(cause));
  });

  return window;
}

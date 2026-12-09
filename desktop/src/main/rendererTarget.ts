import { join } from 'node:path';
import { originOf } from './url';

export const APP_SCHEME = 'app';
export const APP_HOST = 'pos';
const APP_ENTRY_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;

export interface RendererTarget {
  /** URL loaded into the main window. */
  readonly url: string;
  /** The only origin trusted for IPC, navigation, and permissions. */
  readonly origin: string;
  readonly isDevServer: boolean;
  /** Directory of built renderer files served by the `app://` protocol. */
  readonly rendererDir: string;
}

/**
 * Dev: the electron-vite dev server (HMR). Packaged / preview: the built
 * renderer served from the privileged `app://pos` scheme (never `file://`).
 */
export function resolveRendererTarget(isPackaged: boolean, devServerUrl: string | undefined): RendererTarget {
  const rendererDir = join(__dirname, '../renderer');

  if (!isPackaged && devServerUrl !== undefined) {
    const devOrigin = originOf(devServerUrl);

    if (devOrigin !== null) {
      return { url: devServerUrl, origin: devOrigin, isDevServer: true, rendererDir };
    }
  }

  return { url: APP_ENTRY_URL, origin: `${APP_SCHEME}://${APP_HOST}`, isDevServer: false, rendererDir };
}

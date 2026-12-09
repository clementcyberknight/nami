import { app, session, shell, type Session, type WebContents } from 'electron';
import type { Logger } from './logger';
import type { RendererTarget } from './rendererTarget';
import { isSameOrigin, originOf } from './url';

const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['media', 'notifications']);
const EXTERNAL_URL_ALLOWLIST: ReadonlySet<string> = new Set(['https://relatedb.ai', 'https://www.electronjs.org']);

/** Strict CSP. No `unsafe-eval` ever. Dev only relaxes inline scripts (React Refresh preamble) and HMR websocket. */
export function buildContentSecurityPolicy(target: RendererTarget): string {
  const devScript = target.isDevServer ? " 'unsafe-inline'" : '';
  const devConnect = target.isDevServer ? ` ${target.origin.replace(/^http/, 'ws')}` : '';

  return [
    "default-src 'self'",
    `script-src 'self'${devScript}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${devConnect}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Applies CSP headers (dev server) and the permission allowlist to the default session. */
export function hardenDefaultSession(target: RendererTarget, csp: string, logger: Logger): void {
  const ses = session.defaultSession;

  if (target.isDevServer) {
    applyCspHeader(ses, csp);
  }

  applyPermissionPolicy(ses, target.origin, logger);
}

function applyCspHeader(ses: Session, csp: string): void {
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
  });
}

function applyPermissionPolicy(ses: Session, appOrigin: string, logger: Logger): void {
  ses.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const audioOnly = 'mediaTypes' in details ? (details.mediaTypes ?? []).every((type) => type === 'audio') : true;
    const granted = ALLOWED_PERMISSIONS.has(permission) && audioOnly && isSameOrigin(details.requestingUrl, appOrigin);

    if (!granted) {
      logger.warn('Permission request denied', { permission });
    }

    callback(granted);
  });

  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    const audioOnly = permission !== 'media' || details.mediaType === 'audio';

    return ALLOWED_PERMISSIONS.has(permission) && audioOnly && originOf(requestingOrigin) === appOrigin;
  });
}

/** Blocks navigation away from the app, new windows, and <webview> for every WebContents. */
export function installNavigationGuards(appOrigin: string, logger: Logger): void {
  app.on('web-contents-created', (_event, contents) => {
    guardWebContents(contents, appOrigin, logger);
  });
}

function guardWebContents(contents: WebContents, appOrigin: string, logger: Logger): void {
  contents.on('will-navigate', (event, url) => {
    if (!isSameOrigin(url, appOrigin)) {
      event.preventDefault();
      logger.warn('Blocked navigation', { origin: originOf(url) });
    }
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openExternalIfAllowed(url, logger);

    return { action: 'deny' };
  });
}

function openExternalIfAllowed(url: string, logger: Logger): void {
  const origin = originOf(url);

  if (origin === null || !url.startsWith('https:') || !EXTERNAL_URL_ALLOWLIST.has(origin)) {
    logger.warn('Blocked external link', { origin });

    return;
  }

  shell.openExternal(url).catch((cause: unknown) => {
    logger.error('Failed to open external link', { origin, reason: cause instanceof Error ? cause.message : String(cause) });
  });
}

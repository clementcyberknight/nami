import { net, protocol } from 'electron';
import { relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_HOST, APP_SCHEME } from './rendererTarget';
import { toSafeRelativePath } from './url';

/** Must run before `app.whenReady()`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);
}

/** Serves the built renderer from `app://pos/...` with a strict CSP header. */
export function handleAppProtocol(rendererDir: string, contentSecurityPolicy: string): void {
  const root = resolve(rendererDir);

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);

    if (url.host !== APP_HOST) {
      return new Response('Not found', { status: 404 });
    }

    const safePath = toSafeRelativePath(url.pathname);

    if (safePath === null) {
      return new Response('Forbidden', { status: 403 });
    }

    const filePath = resolve(root, safePath);
    const fromRoot = relative(root, filePath);

    if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      return new Response('Forbidden', { status: 403 });
    }

    const fileResponse = await net.fetch(pathToFileURL(filePath).toString());
    const headers = new Headers(fileResponse.headers);
    headers.set('Content-Security-Policy', contentSecurityPolicy);

    return new Response(fileResponse.body, { status: fileResponse.status, headers });
  });
}

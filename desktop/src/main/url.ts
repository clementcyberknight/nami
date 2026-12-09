/**
 * Pure URL helpers (no Electron imports) so they can be unit tested.
 *
 * Node's WHATWG `URL#origin` returns "null" for non-special schemes such as
 * `app:`, so we derive the origin from the parsed protocol + host instead.
 */
export function originOf(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);

    return `${url.protocol}//${url.host}`;
  } catch (err: unknown) {
    if (err instanceof TypeError) {
      return null;
    }

    throw err;
  }
}

export function isSameOrigin(rawUrl: string, expectedOrigin: string): boolean {
  return originOf(rawUrl) === expectedOrigin;
}

/**
 * Maps an `app://` request pathname to a path relative to the renderer root.
 * Returns null for malformed or traversal attempts (`..`, absolute paths, NUL bytes).
 */
export function toSafeRelativePath(pathname: string): string | null {
  let decoded: string;

  try {
    decoded = decodeURIComponent(pathname);
  } catch (err: unknown) {
    if (err instanceof URIError) {
      return null;
    }

    throw err;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const segments = decoded.split(/[/\\]+/).filter((segment) => segment.length > 0);

  if (segments.some((segment) => segment === '..' || segment.includes(':'))) {
    return null;
  }

  return segments.length === 0 ? 'index.html' : segments.join('/');
}

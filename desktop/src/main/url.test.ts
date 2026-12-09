import { describe, expect, it } from 'vitest';
import { isSameOrigin, originOf, toSafeRelativePath } from './url';

describe('originOf', () => {
  it('derives an origin for the custom app scheme', () => {
    expect(originOf('app://pos/index.html')).toBe('app://pos');
  });

  it('keeps the port for the dev server', () => {
    expect(originOf('http://localhost:5173/src/main.tsx')).toBe('http://localhost:5173');
  });

  it('returns null for unparsable input', () => {
    expect(originOf('not a url')).toBeNull();
  });
});

describe('isSameOrigin', () => {
  it('rejects look-alike hosts that a prefix match would accept', () => {
    expect(isSameOrigin('app://pos.evil.example/', 'app://pos')).toBe(false);
  });
});

describe('toSafeRelativePath', () => {
  it('maps the root to index.html', () => {
    expect(toSafeRelativePath('/')).toBe('index.html');
  });

  it('keeps nested asset paths', () => {
    expect(toSafeRelativePath('/assets/index-abc.js')).toBe('assets/index-abc.js');
  });

  it('rejects encoded traversal', () => {
    expect(toSafeRelativePath('/%2e%2e/%2e%2e/secret.txt')).toBeNull();
  });

  it('rejects backslash traversal', () => {
    expect(toSafeRelativePath('/..\\..\\secret.txt')).toBeNull();
  });

  it('rejects drive letters', () => {
    expect(toSafeRelativePath('/C:/Windows/win.ini')).toBeNull();
  });

  it('rejects malformed escapes', () => {
    expect(toSafeRelativePath('/%E0%A4%A')).toBeNull();
  });
});

import { isValidSongId } from '../domain/text';

/** Bindings and variables from wrangler.toml and the Pages dashboard. Any may be absent in a preview. */
export interface Env {
  DB?: D1Database;
  MEDIA_BUCKET?: R2Bucket;
  PROTECTED_MEDIA_BUCKET?: R2Bucket;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  PLAYBACK_SIGNING_SECRET?: string;
  PLAYBACK_HOSTNAMES?: string;
}

export interface Context {
  request: Request;
  env: Env;
  params: Record<string, string | string[]>;
  next(): Promise<Response>;
  waitUntil(promise: Promise<unknown>): void;
}

export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow'
};

export const PRIVATE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer'
};

/** Responses here are per listener or change on save, so they are not cached unless a caller says otherwise. */
export function json(
  data: unknown,
  status = 200,
  headers: Readonly<Record<string, string>> = { 'Cache-Control': 'no-store' }
): Response {
  return Response.json(data, { status, headers });
}

/** Every value sent for a cookie name; a browser sends one, a forged header may send several. */
export function cookieValues(request: Request, name: string): string[] {
  return (request.headers.get('cookie') || '')
    .split(';')
    .map(pair => pair.trim())
    .filter(pair => pair.startsWith(`${name}=`))
    .map(pair => pair.slice(name.length + 1));
}

export interface SameOriginOptions {
  /** Require an explicit matching `Origin` header (strict CSRF check for session-minting writes). */
  requireOrigin?: boolean;
  /** Reject top-level document navigations (`Sec-Fetch-Mode: navigate`). */
  rejectNavigation?: boolean;
}

/** Unified same-origin request check across admin, protected media, and mutating API routes. */
export function isSameOriginRequest(request: Request, options: SameOriginOptions = {}): boolean {
  const expectedOrigin = new URL(request.url).origin;
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  if (options.rejectNavigation && fetchSite === 'none') return false;

  const suppliedOrigin = request.headers.get('origin');
  if (options.requireOrigin) {
    if (suppliedOrigin !== expectedOrigin) return false;
  } else if (suppliedOrigin && suppliedOrigin !== expectedOrigin) {
    return false;
  }

  if (options.rejectNavigation && request.headers.get('sec-fetch-mode') === 'navigate') {
    return false;
  }
  return true;
}

export const isSongId = isValidSongId;

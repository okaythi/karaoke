import { ACCOUNTS_ORIGIN, LEGACY_SESSION_COOKIE, NIXLABS_SESSION_COOKIE } from '../config/site';
import { isValidKrId } from '../fingerprint/kr-id';
import { cookieValues } from './http';

/** Mirrors RoleFlag in the accounts project (`src/flags.ts`). */
export const RoleFlag = Object.freeze({
  MEMBER: 1 << 0,
  MEMBER_PREMIUM: 1 << 1,
  INTERNAL_TEST: 1 << 2,
  INTERNAL_SUPER_ADMIN: 1 << 3
});

export interface NixlabsSession {
  authenticated: boolean;
  banned: boolean;
  username: string | null;
  roleFlags: number;
}

interface AccountsSessionPayload {
  authenticated?: boolean;
  account?: { banned?: boolean; username?: unknown };
  user?: { username?: unknown; handle?: unknown; id?: unknown; role_flags?: unknown };
}

/** Queries `accounts.nixlabs.tech/api/session` using the `_nixlabs_session` cookie. */
export async function fetchNixlabsSession(request: Request): Promise<NixlabsSession | null> {
  const [token] = cookieValues(request, NIXLABS_SESSION_COOKIE);
  if (!token) return null;

  try {
    const res = await fetch(`${ACCOUNTS_ORIGIN}/api/session`, {
      headers: { Accept: 'application/json', Cookie: `${NIXLABS_SESSION_COOKIE}=${token}` }
    });
    if (!res.ok) {
      return { authenticated: false, banned: true, username: null, roleFlags: 0 };
    }
    const payload = (await res.json()) as AccountsSessionPayload;
    if (!payload?.authenticated) {
      return { authenticated: false, banned: false, username: null, roleFlags: 0 };
    }
    const rawName = payload.user?.username ?? payload.account?.username ?? payload.user?.handle ?? payload.user?.id;
    const username = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : null;
    return {
      authenticated: true,
      banned: Boolean(payload.account?.banned),
      username,
      roleFlags: Number(payload.user?.role_flags) | 0
    };
  } catch (error) {
    console.error('[auth] Nixlabs session lookup failed:', error);
    return { authenticated: false, banned: true, username: null, roleFlags: 0 };
  }
}

function legacyCookieToken(request: Request): string | null {
  const [value] = cookieValues(request, LEGACY_SESSION_COOKIE);
  if (!value) return null;
  try {
    const token = (JSON.parse(decodeURIComponent(value)) as { token?: unknown })?.token;
    return typeof token === 'string' ? token : null;
  } catch {
    return null;
  }
}

export interface VoterIdentity {
  username: string | null;
  krId: string | null;
}

/**
 * Resolves a listener's identity across Nixlabs SSO (`_nixlabs_session`),
 * legacy bearer/cookie tokens (`users` D1 table), and anonymous `kr_id`s.
 */
export async function resolveVoterIdentity(
  request: Request,
  db: D1Database,
  bodyToken: unknown,
  krId: unknown,
  { requireKnownKrId = false } = {}
): Promise<VoterIdentity> {
  const sso = await fetchNixlabsSession(request);
  if (sso?.authenticated && !sso.banned && sso.username) {
    return { username: sso.username, krId: null };
  }

  const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
  const tokens = [bodyToken || bearer, legacyCookieToken(request)].filter(
    (token): token is string => typeof token === 'string' && token !== ''
  );

  for (const token of tokens) {
    try {
      const user = await db.prepare('SELECT username FROM users WHERE id = ?').bind(token).first<{ username: string }>();
      if (user?.username) return { username: user.username, krId: null };
    } catch (error) {
      console.warn('[auth] legacy user lookup failed:', error);
    }
  }

  if (isValidKrId(krId)) {
    if (!requireKnownKrId) return { username: null, krId };
    try {
      if (await db.prepare('SELECT 1 FROM anonymous_users WHERE kr_id = ?').bind(krId).first()) {
        return { username: null, krId };
      }
    } catch (error) {
      console.warn('[auth] kr-ID lookup failed:', error);
    }
  }

  return { username: null, krId: null };
}

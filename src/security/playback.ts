import { getProtectedSong } from './protectedMedia';

const grantExpiryBySong = new Map<string, number>();
const pendingBySong = new Map<string, Promise<void>>();

export function invalidateProtectedGrant(id?: string): void {
  if (id) grantExpiryBySong.delete(id);
  else grantExpiryBySong.clear();
}

export async function prepareProtectedPlayback(id: string): Promise<void> {
  const song = getProtectedSong(id);
  if (!song) return;

  const expiresAt = grantExpiryBySong.get(song.id) ?? 0;
  if (Date.now() < expiresAt - 60_000) return;

  let pending = pendingBySong.get(song.id);
  if (!pending) {
    const query = song.id === 'chopin-fantaisie-impromptu' ? '' : `?song=${encodeURIComponent(song.id)}`;
    const sessionUrl = `${song.sessionPath}${query}`;
    pending = (async () => {
      const config = await fetch(sessionUrl, { credentials: 'same-origin', cache: 'no-store' });
      if (!config.ok) throw new Error('Protected playback is unavailable. Please try again later.');
      const { siteKey } = (await config.json()) as { siteKey: string };
      const { challenge } = await import('./turnstile');
      const token = await challenge(siteKey, song.turnstileAction);
      const response = await fetch(sessionUrl, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, song: song.id })
      });
      if (!response.ok) throw new Error('Protected playback is unavailable. Please try again later.');
      const grant = (await response.json()) as { expiresAt: number };
      grantExpiryBySong.set(song.id, grant.expiresAt);
    })().finally(() => {
      pendingBySong.delete(song.id);
    });
    pendingBySong.set(song.id, pending);
  }
  return pending;
}

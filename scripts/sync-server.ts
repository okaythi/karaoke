import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sortSongs } from '../src/catalog/sorter';
import { LOCAL_SYNC_PORT, isLocalDevHostname } from '../src/config/site';
import { validateSongContract } from '../src/core/contracts';
import { generateShareCode } from '../src/domain/media';
import { mergeSongMetadata, toLyricDocument } from '../src/domain/metadata';
import { isValidSongId } from '../src/domain/text';
import type { SaveLyricsPayload, SongMetadata } from '../src/domain/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const lyricsDir = path.join(projectRoot, 'src', 'data', 'lyrics');
const manifestPath = path.join(projectRoot, 'src', 'data', 'songs-manifest.json');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || LOCAL_SYNC_PORT;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

if (!fs.existsSync(lyricsDir)) {
  fs.mkdirSync(lyricsDir, { recursive: true });
}

function writeAtomicJson(targetPath: string, data: unknown): void {
  const tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, targetPath);
}

function allowedLocalOrigin(originHeader: string | undefined): string | null {
  if (!originHeader) return null;
  try {
    const parsed = new URL(originHeader);
    return isLocalDevHostname(parsed.hostname) ? parsed.origin : null;
  } catch {
    return null;
  }
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Payload exceeds maximum size limit'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const origin = allowedLocalOrigin(req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (req.headers.origin) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Origin not permitted' }));
    return;
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', port: PORT, time: new Date().toISOString() }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/save') {
    try {
      const raw = await readJsonBody(req);
      const validation = validateSongContract(raw);
      if (!validation.valid) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, errors: validation.errors }));
        return;
      }

      const payload = raw as SaveLyricsPayload;
      if (!isValidSongId(payload.id)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, errors: ['Invalid song ID'] }));
        return;
      }

      const songFilePath = path.resolve(lyricsDir, `${payload.id}.json`);
      if (path.dirname(songFilePath) !== lyricsDir) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, errors: ['Invalid song file path'] }));
        return;
      }

      let manifest: SongMetadata[] = [];
      if (fs.existsSync(manifestPath)) {
        try {
          manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SongMetadata[];
        } catch {
          manifest = [];
        }
      }

      const existingIdx = manifest.findIndex(m => m.id === payload.id);
      const existingSong = existingIdx >= 0 ? manifest[existingIdx] : undefined;
      const usedCodes = new Set(manifest.map(m => m.shareCode).filter((c): c is string => Boolean(c)));
      const shareCode = payload.shareCode || existingSong?.shareCode || generateShareCode(usedCodes);

      const document = toLyricDocument({ ...payload, shareCode }, existingSong);
      const meta = mergeSongMetadata(document, existingSong);

      writeAtomicJson(songFilePath, document);

      if (existingIdx >= 0) {
        manifest[existingIdx] = meta;
      } else {
        manifest.push(meta);
      }

      writeAtomicJson(manifestPath, sortSongs(manifest));

      console.log(`[Sync Server] Saved lyrics for "${meta.title}" (${meta.id})`);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          id: meta.id,
          shareCode,
          filePath: `src/data/lyrics/${meta.id}.json`
        })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Sync Server] Error saving lyrics:', msg);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: msg }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found' }));
});

server.listen(PORT, HOST, () => {
  console.log(`\n[Karaoke Sync Daemon] listening on http://${HOST}:${PORT}`);
  console.log(`   Lyrics Directory: ${lyricsDir}`);
  console.log(`   Manifest File:    ${manifestPath}\n`);
});

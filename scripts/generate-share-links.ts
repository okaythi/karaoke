import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateShareCode } from '../src/domain/media';
import type { SongMetadata } from '../src/types/karaoke';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const manifestPath = path.join(projectRoot, 'src', 'data', 'songs-manifest.json');
const lyricsDir = path.join(projectRoot, 'src', 'data', 'lyrics');
const databaseName = process.env.D1_DATABASE_NAME?.trim() || 'nixlabs-outro';
const dryRun = process.argv.includes('--dry-run');

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

async function main(): Promise<void> {
  const manifest: SongMetadata[] = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const usedCodes = new Set<string>();
  for (const song of manifest) {
    if (song.shareCode) usedCodes.add(song.shareCode);
  }

  const d1Inserts: Array<{ code: string; songId: string; fileName: string }> = [];
  let generatedCount = 0;

  for (const song of manifest) {
    if (!song.shareCode) {
      const code = generateShareCode(usedCodes);
      song.shareCode = code;
      usedCodes.add(code);
      generatedCount++;
      console.log(`Generated share code "${code}" for "${song.title}" (${song.id})`);
    }

    d1Inserts.push({
      code: song.shareCode,
      songId: song.id,
      fileName: song.videoFile,
    });

    const lyricFilePath = path.join(lyricsDir, `${song.id}.json`);
    if (fs.existsSync(lyricFilePath)) {
      const lyricJson = JSON.parse(fs.readFileSync(lyricFilePath, 'utf8')) as Record<string, unknown>;
      if (lyricJson.shareCode !== song.shareCode) {
        lyricJson.shareCode = song.shareCode;
        writeJsonAtomic(lyricFilePath, lyricJson);
      }
    }
  }

  if (generatedCount > 0) {
    writeJsonAtomic(manifestPath, manifest);
    console.log(`Updated ${generatedCount} new share code(s) in songs-manifest.json.`);
  } else {
    console.log('All manifest tracks already have share codes.');
  }

  const sqlLines = d1Inserts.map(
    item =>
      `INSERT INTO song_links (code, song_id, file_name) VALUES (${sqlLiteral(item.code)}, ${sqlLiteral(item.songId)}, ${sqlLiteral(item.fileName)}) ON CONFLICT(code) DO UPDATE SET song_id = excluded.song_id, file_name = excluded.file_name;`,
  );

  if (dryRun) {
    console.log(`[dry-run] Prepared ${sqlLines.length} D1 song_links upserts for database "${databaseName}".`);
    return;
  }

  const tmpSqlPath = path.join(os.tmpdir(), `karaoke-share-links-${process.pid}.sql`);
  fs.writeFileSync(tmpSqlPath, `${sqlLines.join('\n')}\n`, 'utf8');
  try {
    console.log(`Upserting ${d1Inserts.length} share codes into D1 database "${databaseName}"...`);
    const output = execFileSync(
      'npx',
      ['wrangler', 'd1', 'execute', databaseName, '--remote', '--file', tmpSqlPath],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    console.log(output);
  } finally {
    fs.rmSync(tmpSqlPath, { force: true });
  }
}

main().catch(err => {
  console.error('Share link sync failed:', err);
  process.exitCode = 1;
});

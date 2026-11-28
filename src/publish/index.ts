// Copies the analyzer's payload into the site:
//   default   encrypted with TEAM_PASSPHRASE → web/public/payload.enc.json   (what CI publishes)
//   --plain   plaintext → web/public/payload.json                            (local dev only)

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { encryptBytes } from '../shared/crypto';
import { dataDirFromArgs, Store } from '../storage/store';

const PUBLIC_DIR = 'web/public';

async function main() {
  const plain = process.argv.includes('--plain');
  const store = new Store(dataDirFromArgs());
  const src = store.path('out', 'payload.json');
  if (!existsSync(src)) throw new Error(`No payload at ${src}; run the analyzer first`);
  const json = await readFile(src);
  await mkdir(PUBLIC_DIR, { recursive: true });
  const plainPath = join(PUBLIC_DIR, 'payload.json');
  const encPath = join(PUBLIC_DIR, 'payload.enc.json');

  if (plain) {
    if (process.env.CI) throw new Error('Refusing to write a plaintext payload in CI: the Pages site is public.');
    await writeFile(plainPath, json);
    await rm(encPath, { force: true });
    console.log(`[publish] wrote plaintext ${plainPath} (${(json.length / 1024).toFixed(0)} KB, local only, gitignored)`);
    return;
  }

  const pass = process.env.TEAM_PASSPHRASE ?? '';
  if (pass.length < 12) {
    throw new Error('TEAM_PASSPHRASE is missing or shorter than 12 characters; set it as a repository secret.');
  }
  const enc = await encryptBytes(new Uint8Array(gzipSync(json, { level: 9 })), pass);
  await writeFile(encPath, JSON.stringify(enc));
  await rm(plainPath, { force: true });
  console.log(`[publish] wrote encrypted ${encPath} (${(JSON.stringify(enc).length / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(String(err instanceof Error ? err.message : err));
  process.exit(1);
});

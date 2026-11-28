import { decryptBytes, type EncryptedPayload } from '../../src/shared/crypto';
import type { Payload } from '../../src/shared/payload';

const REMEMBER_KEY = 'rtf.passphrase';

export type LoadResult = { kind: 'ready'; payload: Payload } | { kind: 'locked'; enc: EncryptedPayload } | { kind: 'missing' };

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/** Local dev serves a plaintext payload.json; the published site only has payload.enc.json. */
export async function loadPayload(): Promise<LoadResult> {
  const bust = `?t=${Date.now()}`;
  try {
    const plain = await fetch(`./payload.json${bust}`);
    if (plain.ok && plain.headers.get('content-type')?.includes('json')) return { kind: 'ready', payload: (await plain.json()) as Payload };
  } catch {
    /* fall through to the encrypted file */
  }
  const res = await fetch(`./payload.enc.json${bust}`);
  if (!res.ok) return { kind: 'missing' };
  return { kind: 'locked', enc: (await res.json()) as EncryptedPayload };
}

export async function unlock(enc: EncryptedPayload, passphrase: string): Promise<Payload> {
  const bytes = await decryptBytes(enc, passphrase);
  return JSON.parse(await gunzip(bytes)) as Payload;
}

export function rememberedPassphrase(): string | null {
  try {
    return localStorage.getItem(REMEMBER_KEY);
  } catch {
    return null;
  }
}

export function rememberPassphrase(pass: string | null) {
  try {
    if (pass) localStorage.setItem(REMEMBER_KEY, pass);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    /* storage unavailable (private mode): the passphrase just isn't remembered */
  }
}

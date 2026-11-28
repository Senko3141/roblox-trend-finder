// Passphrase encryption for the published payload. Uses WebCrypto, so the same code runs in
// Node (collector side) and in the browser (dashboard side).
//
// The Pages site is public even when the repo is private, so the dashboard data is shipped as
// AES-256-GCM ciphertext. The key comes from the team passphrase via PBKDF2-SHA256.

export interface EncryptedPayload {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string; // base64
  iv: string; // base64
  ct: string; // base64 ciphertext of the gzipped JSON
  createdAt: string;
}

const DEFAULT_ITERATIONS = 310_000;

function toB64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(
  plain: Uint8Array,
  passphrase: string,
  iterations = DEFAULT_ITERATIONS,
): Promise<EncryptedPayload> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain as BufferSource));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct), createdAt: new Date().toISOString() };
}

/** Throws (DOMException "OperationError") when the passphrase is wrong. */
export async function decryptBytes(payload: EncryptedPayload, passphrase: string): Promise<Uint8Array> {
  if (payload.v !== 1 || payload.kdf !== 'PBKDF2-SHA256') throw new Error('Unsupported payload format');
  const key = await deriveKey(passphrase, fromB64(payload.salt), payload.iter);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(payload.iv) as BufferSource },
    key,
    fromB64(payload.ct) as BufferSource,
  );
  return new Uint8Array(plain);
}

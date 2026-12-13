/** AES-256-GCM encryption for OAuth tokens at rest. Key comes from Edge Function secrets. */
function b64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

let cached: CryptoKey | null = null;
async function key(rawB64: string): Promise<CryptoKey> {
  if (cached) return cached;
  const raw = b64ToBytes(rawB64);
  if (raw.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes (base64)');
  cached = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return cached;
}

/** Returns iv(12) || ciphertext as bytes (stored in a bytea column). */
export async function encrypt(plaintext: string, rawKeyB64: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(rawKeyB64), new TextEncoder().encode(plaintext)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return out;
}

export async function decrypt(blob: Uint8Array, rawKeyB64: string): Promise<string> {
  const iv = blob.slice(0, 12);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(rawKeyB64), blob.slice(12));
  return new TextDecoder().decode(pt);
}

/** bytea <-> hex for PostgREST ("\\x..." format). */
export const toPgBytea = (b: Uint8Array) => '\\x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromPgBytea = (s: string) => Uint8Array.from((s.startsWith('\\x') ? s.slice(2) : s).match(/../g) ?? [], (h) => parseInt(h, 16));

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

export function randomToken(bytes = 32): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
}

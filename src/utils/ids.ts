import * as Crypto from 'expo-crypto';

/**
 * IDs are generated on the device so records created offline already have their final ID. The same
 * ID is used in SQLite and as the Firestore document ID, which makes sync writes idempotent.
 */
export function newId(): string {
  try {
    const id = Crypto.randomUUID();
    if (typeof id === 'string' && id.length >= 32) return id;
  } catch {
    // fall through
  }
  return globalThis.crypto.randomUUID();
}

// No ambiguous characters (0/O, 1/I/L).
export const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function randomBytes(n: number): Uint8Array {
  try {
    const b = Crypto.getRandomBytes(n);
    if (b instanceof Uint8Array && b.length === n) return b;
  } catch {
    // fall through
  }
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return a;
}

/** 10 chars from a 31-symbol alphabet ≈ 49 bits. Rejection sampling avoids modulo bias. */
export function newInviteCode(length = 10): string {
  let out = '';
  const limit = 256 - (256 % INVITE_ALPHABET.length);
  while (out.length < length) {
    for (const b of randomBytes(32)) {
      if (b < limit && out.length < length) out += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
    }
  }
  return out;
}

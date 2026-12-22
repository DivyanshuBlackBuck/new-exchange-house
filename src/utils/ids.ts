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

/** Unambiguous characters (no 0/O, 1/I/L) for short human-readable codes, e.g. the device code in invoice numbers. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

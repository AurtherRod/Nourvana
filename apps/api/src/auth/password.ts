import { randomBytes } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';

/** Salted argon2id hash (Requirement 1.3). */
export function hashPassword(password: string): Promise<string> {
  // WASM implementation (no native addon, so it runs on hosts with an old glibc). Same parameters as node-argon2's defaults.
  return argon2id({
    password,
    salt: randomBytes(16),
    parallelism: 4,
    iterations: 3,
    memorySize: 65536,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifies against a throwaway hash so that unknown emails cost the same as wrong passwords,
 * keeping login timing from revealing whether an email exists (Requirement 1.5).
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword('fitbro-timing-equalizer');
  await verifyPassword(await dummyHash, password);
}

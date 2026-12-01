import argon2 from 'argon2';

/** Salted argon2id hash (Requirement 1.3). */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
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

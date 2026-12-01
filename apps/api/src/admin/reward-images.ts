import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AppError } from '../errors.js';

export const REWARD_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;
export type ImageMime = keyof typeof IMAGE_TYPES;

const MIME_BY_EXT: Record<string, ImageMime> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** Storage for reward images. Swap the implementation (e.g. object storage) without touching routes. */
export interface ImageStorage {
  /** Persists `bytes` and returns the public URL. */
  save(bytes: Buffer, mime: ImageMime): Promise<{ name: string; url: string }>;
  /** Returns a stored image, or null when absent or the name is not one this storage produced. */
  read(name: string): Promise<{ bytes: Buffer; mime: ImageMime } | null>;
}

const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/;

export class LocalDiskImageStorage implements ImageStorage {
  constructor(
    private readonly dir: string,
    private readonly publicBaseUrl: string,
  ) {}

  async save(bytes: Buffer, mime: ImageMime) {
    const name = `${randomUUID()}.${IMAGE_TYPES[mime]}`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, name), bytes, { flag: 'wx' });
    return { name, url: `${this.publicBaseUrl.replace(/\/+$/, '')}/${name}` };
  }

  async read(name: string) {
    const m = STORED_NAME.exec(name);
    if (!m) return null;
    try {
      return { bytes: await readFile(join(this.dir, name)), mime: MIME_BY_EXT[m[1]!]! };
    } catch {
      return null;
    }
  }
}

/** REWARD_IMAGE_DIR (default ./uploads/rewards) and REWARD_IMAGE_BASE_URL (default <local API>/uploads/rewards). */
export function localStorageFromEnv(env: NodeJS.ProcessEnv = process.env): ImageStorage {
  const dir = resolve(env.REWARD_IMAGE_DIR || './uploads/rewards');
  const base = env.REWARD_IMAGE_BASE_URL || `http://localhost:${env.API_PORT ?? 3000}/uploads/rewards`;
  return new LocalDiskImageStorage(dir, base);
}

/** True when the leading bytes match the declared image type. */
export function matchesMagicBytes(b: Buffer, mime: ImageMime): boolean {
  switch (mime) {
    case 'image/png':
      return b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/webp':
      return b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
  }
}

/** Decodes a base64 payload and enforces size and magic-bytes checks (20.7). */
export function decodeImage(data: string, mime: ImageMime): Buffer {
  const bad = (msg: string, status = 400) => new AppError(status, 'INVALID_IMAGE', msg);
  const clean = data.replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw bad('Image data must be valid base64.');
  }
  // Check the encoded length first so an oversize payload is never decoded.
  if (Math.floor((clean.length / 4) * 3) - 2 > REWARD_IMAGE_MAX_BYTES) throw bad('Image must be 2 MB or smaller.', 413);
  const bytes = Buffer.from(clean, 'base64');
  if (bytes.length > REWARD_IMAGE_MAX_BYTES) throw bad('Image must be 2 MB or smaller.', 413);
  if (!matchesMagicBytes(bytes, mime)) throw bad('File content does not match the declared image type.');
  return bytes;
}

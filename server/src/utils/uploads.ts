import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Photos attached to reports are stored as files in server/uploads (the
 * folder is git-ignored) and served at /uploads/<name>. Names are random,
 * so nobody can guess another photo's address.
 */
export const UPLOADS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');

/** Allowed photo types and the file extension used for each. */
export const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export const randomFileName = (extension: string) => `${randomBytes(16).toString('hex')}${extension}`;

/** Saves a downloaded photo (e.g. from Telegram) and returns its public address. */
export async function saveUpload(data: Buffer, extension: string): Promise<string> {
  await mkdir(UPLOADS_DIR, { recursive: true });
  const name = randomFileName(extension);
  await writeFile(path.join(UPLOADS_DIR, name), data);
  return `/uploads/${name}`;
}

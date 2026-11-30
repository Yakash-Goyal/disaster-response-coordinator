import { Router } from 'express';
import multer from 'multer';
import { env } from '../../config/env';
import { requireRole } from '../../middleware/auth';
import { badRequest } from '../../utils/httpError';
import { IMAGE_TYPES, saveUpload } from '../../utils/uploads';

/**
 * PHOTO UPLOAD (SRS 4.1: a report may carry an image)
 *
 * The "Log a report" form first uploads the photo here and gets back its
 * address (/uploads/<random name>.jpg); it then sends that address with the
 * report. Keeping the two steps apart means the report itself stays plain JSON.
 */
export const uploadsRouter = Router();

// The photo is kept in memory (at most UPLOAD_MAX_MB) so we can check what
// it really is before anything is written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_MB * 1024 * 1024, files: 1 },
});

/**
 * The browser's "type" for a file is only a claim, so we also look at the
 * first bytes of the file, which every JPG, PNG and WebP starts with.
 */
function looksLikeImage(data: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mimeType === 'image/png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === 'image/webp') return data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

/** POST /api/uploads  multipart form, field "image"  -> 201 { url } */
uploadsRouter.post('/', requireRole('commander', 'admin'), upload.single('image'), async (req, res) => {
  const file = req.file;
  if (!file) throw badRequest('Please choose a photo (JPG, PNG or WebP).');

  const extension = IMAGE_TYPES[file.mimetype];
  if (!extension || !looksLikeImage(file.buffer, file.mimetype)) {
    throw badRequest('Please choose a photo (JPG, PNG or WebP).');
  }

  res.status(201).json({ url: await saveUpload(file.buffer, extension) });
});

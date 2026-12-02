import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getDatabasePath } from '../config/environment';
import type { SupportAttachment } from '../../src/types/supportDesk';

export interface SupportUpload {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export const supportAttachmentDirectory = () => join(dirname(getDatabasePath()), 'support-attachments');

function imageMime(bytes: Buffer): SupportAttachment['mime'] | undefined {
  if (bytes.length < 12) return;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
}

export function supportImage(file: SupportUpload) {
  const mime = imageMime(file.buffer);
  if (!mime || mime !== file.mimetype) return null;
  const name = basename(file.originalname.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
  return { id: randomUUID(), name: name || 'Ekran görüntüsü', mime, size: file.size };
}

export function withSupportImages<T>(files: SupportUpload[], metadata: SupportAttachment[], commit: () => T): T {
  if (!files.length) return commit();
  const directory = supportAttachmentDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const written: string[] = [];
  try {
    metadata.forEach((image, index) => {
      const file = join(directory, image.id);
      const descriptor = openSync(file, 'wx', 0o600);
      written.push(file);
      try { writeFileSync(descriptor, files[index].buffer); }
      finally { closeSync(descriptor); }
    });
    return commit();
  } catch (error) {
    for (const file of written) {
      try { rmSync(file, { force: true }); } catch { /* Preserve the original write error. */ }
    }
    throw error;
  }
}

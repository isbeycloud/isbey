import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDatabasePath } from '../config/environment';
import { replaceFileWithRetry } from '../db/atomicWrite';
import { kilidiAlSenkron } from './kilit/fileLock.ts';
import type { WhatsAppMessage } from '../../src/types/whatsapp';

export interface WhatsAppRecord extends WhatsAppMessage {
  tenantId: string; phoneId: string; phone: string; customerId?: string; userId?: string;
  requestId?: string; fingerprint?: string; providerId?: string;
}
interface WhatsAppData {
  version: 1; records: WhatsAppRecord[];
  connections: Array<{ binding: string; checkedAt: number; displayPhone: string }>;
  receipts: Array<{ tenantId: string; phoneId: string; id: string; delivery: NonNullable<WhatsAppRecord['delivery']>; timestamp: number }>;
}
export function readWhatsAppStore(): WhatsAppData {
  const file = `${getDatabasePath()}.whatsapp.json`;
  if (!fs.existsSync(file)) return { version: 1, records: [], connections: [], receipts: [] };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.records) || !Array.isArray(data.connections)) throw Error('Invalid WhatsApp store');
  if (data.receipts === undefined) data.receipts = [];
  if (!Array.isArray(data.receipts)) throw Error('Invalid WhatsApp receipts');
  return data;
}
/**
 * ⚠️ 2026-12-02 — ESKİ KİLİT KALICI KİLİTLENME ÜRETİYORDU (ÖLÇÜLDÜ).
 * Önceki sürüm `mkdirSync(lock)` + `finally { rmdirSync(lock) }` kullanıyordu.
 * Bu ortamda `rmdir` EPERM veriyor: kilit dizini KALIYOR ve sonraki HER yazma
 * `EEXIST` alıyordu. Belirti: `whatsappTest` 503 (WHATSAPP_UNAVAILABLE) —
 * test 409 bekliyordu. Aynı hata sınıfı: "bırakma = silme" varsayımı.
 *
 * DÜZELTME: `server/services/kilit/fileLock.ts` (link/rename tabanlı, silme
 * gerektirmeyen) kullanılır. Bekleme senkron ve SINIRLIDIR; süre aşımında
 * açık hata verilir, sessizce veri kaybedilmez.
 */
export function updateWhatsAppStore<T>(operation: (data: WhatsAppData) => T): T {
  const file = `${getDatabasePath()}.whatsapp.json`, temp = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const kilit = kilidiAlSenkron(`${file}.lock`);
  if (!kilit) throw new Error('WhatsApp deposu meşgul; işlem tamamlanamadı.');
  try {
    const data = readWhatsAppStore();
    data.records = data.records.filter(row => row.timestamp >= Date.now() - 30 * 86400000);
    data.receipts = data.receipts.filter(row => row.timestamp >= Date.now() - 86400000).slice(-5000);
    const result = operation(data);
    if (data.records.length > 20000) throw Error('WhatsApp store capacity reached');
    const fd = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    replaceFileWithRetry(temp, file);
    return result;
  } finally {
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch { /* EPERM: artık dosya */ } finally { kilit.birak(); }
  }
}

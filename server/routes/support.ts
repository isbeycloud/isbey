import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { storage } from '../db/storage';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import type { SupportTicket, SupportTicketResponse } from '../db/schema';
import { supportAttachmentDirectory, supportImage, withSupportImages } from '../services/supportAttachments';
import type { SupportUpload } from '../services/supportAttachments';

export const supportRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 3, fileSize: 5 * 1024 * 1024, fields: 4, fieldSize: 24000 } }).array('images', 3);
const categories = ['FATURA', 'EDONUSUM', 'MUHASEBE', 'ENTEGRASYON', 'ODEME', 'DIGER'];
const priorities = ['DUSUK', 'NORMAL', 'YUKSEK', 'ACIL'];
const statuses = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
const staff = (req: Request) => req.userRole === 'platform_admin';
const mayRead = (ticket: SupportTicket, req: Request) =>
  staff(req) || (ticket.tenantId ? ticket.tenantId === req.tenantId : ticket.userId === req.user.id);
const findTicket = (req: Request) => (storage.getState().supportTickets || [])
  .find(ticket => ticket.id === req.params.id && mayRead(ticket, req));
const invalid = (res: Response, message: string, status = 400) => res.status(status).json({ success: false, message });
const notFound = (res: Response) => invalid(res, 'Destek talebi bulunamadı.', 404);
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const parseImages = (req: Request) => {
  const files = (req as Request & { files?: SupportUpload[] }).files || [];
  const attachments = files.map(supportImage);
  if (attachments.some(image => !image)) return;
  return { files, attachments: attachments.filter(image => image !== null) };
};

function readImages(req: Request, res: Response, next: NextFunction) {
  upload(req, res, error => {
    if (error) {
      invalid(res, 'Her biri en çok 5 MB olan 3 ekran görüntüsü yükleyebilirsiniz.', error.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      return;
    }
    next();
  });
}

supportRouter.use(requireAuth, resolveTenant, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

supportRouter.get('/tickets', (req, res) => {
  const tickets = (storage.getState().supportTickets || []).filter(ticket => mayRead(ticket, req));
  tickets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ success: true, tickets });
});

supportRouter.post('/tickets', readImages, (req, res) => {
  const subject = text(req.body?.subject);
  const message = text(req.body?.message);
  const category = req.body?.category || 'DIGER';
  const priority = req.body?.priority || 'NORMAL';
  if (!subject || subject.length > 160 || !message || message.length > 6000 || !categories.includes(category) || !priorities.includes(priority)) {
    return invalid(res, 'Konu, mesaj, kategori ve öncelik alanlarını kontrol edin.');
  }
  const images = parseImages(req);
  if (!images) return invalid(res, 'PNG, JPEG veya WebP biçiminde ekran görüntüsü seçin.');
  const now = new Date().toISOString();
  let ticket: SupportTicket | undefined;
  try {
    withSupportImages(images.files, images.attachments, () => storage.update(db => {
      const tickets = db.supportTickets ??= [];
      const year = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Istanbul', year: 'numeric' }).format(new Date());
      const prefix = `DEST-${year}-`;
      const last = tickets.reduce((highest, item) => {
        const number = item.ticketNo?.startsWith(prefix) ? Number(item.ticketNo.slice(prefix.length)) : 0;
        return Number.isSafeInteger(number) ? Math.max(highest, number) : highest;
      }, 0);
      const ticketNo = `${prefix}${String(last + 1).padStart(4, '0')}`;
      ticket = {
        id: randomUUID(), ticketNo, tenantId: req.tenantId, companyName: req.user.companyName,
        userId: req.user.id, userName: req.user.fullName, userEmail: req.user.email,
        category, priority, subject, message, status: 'OPEN', createdAt: now, updatedAt: now,
        responses: [], attachments: images.attachments,
      };
      tickets.unshift(ticket);
      db.auditLogs.unshift({ id: randomUUID(), userId: req.user.id, tenantId: req.tenantId, action: 'CREATE', module: 'SUPPORT',
        documentNo: ticketNo, ipAddress: req.ip || '', details: 'Destek talebi oluşturuldu.', timestamp: now });
    }));
    res.status(201).json({ success: true, message: 'Destek talebi açıldı.', ticket });
  } catch {
    invalid(res, 'Destek talebi kaydedilemedi. Tekrar deneyin.', 503);
  }
});

supportRouter.get('/tickets/:id', (req, res) => {
  const ticket = findTicket(req);
  if (!ticket) return notFound(res);
  res.json({ success: true, ticket });
});

supportRouter.get('/tickets/:id/attachments/:attachmentId', (req, res) => {
  const ticket = findTicket(req);
  if (!ticket || !/^[0-9a-f-]{36}$/i.test(req.params.attachmentId)) return notFound(res);
  const attachment = [...(ticket.attachments || []), ...(ticket.responses || []).flatMap(reply => reply.attachments || [])]
    .find(image => image.id === req.params.attachmentId);
  if (!attachment) return invalid(res, 'Ekran görüntüsü bulunamadı.', 404);
  res.setHeader('Content-Type', attachment.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(attachment.id, { root: supportAttachmentDirectory(), cacheControl: false }, error => {
    if (error && !res.headersSent) invalid(res, 'Ekran görüntüsü bulunamadı.', 404);
  });
});

supportRouter.post('/tickets/:id/responses', (req, res, next) => {
  const ticket = findTicket(req);
  if (!ticket) return notFound(res);
  if (ticket.status === 'CLOSED') return invalid(res, 'Bu talep kapatılmış.', 409);
  next();
}, readImages, (req, res) => {
  const existing = findTicket(req);
  if (!existing) return notFound(res);
  if (existing.status === 'CLOSED') return invalid(res, 'Bu talep kapatılmış.', 409);
  const message = text(req.body?.message);
  const images = parseImages(req);
  if (!images) return invalid(res, 'PNG, JPEG veya WebP biçiminde ekran görüntüsü seçin.');
  if ((!message && !images.attachments.length) || message.length > 6000) return invalid(res, 'Mesaj yazın veya ekran görüntüsü ekleyin.');
  const now = new Date().toISOString();
  const isAdmin = staff(req);
  const reply: SupportTicketResponse = {
    id: randomUUID(), userId: req.user.id, userName: req.user.fullName, isAdmin,
    message, createdAt: now, attachments: images.attachments,
  };
  let ticket: SupportTicket | undefined;
  try {
    withSupportImages(images.files, images.attachments, () => storage.update(db => {
      ticket = db.supportTickets!.find(item => item.id === existing.id)!;
      (ticket.responses ??= []).push(reply);
      ticket.updatedAt = now;
      if (isAdmin) ticket.status = 'IN_PROGRESS';
      else if (ticket.status === 'RESOLVED') ticket.status = 'OPEN';
    }));
    res.json({ success: true, message: 'Yanıt gönderildi.', ticket });
  } catch {
    invalid(res, 'Yanıt kaydedilemedi. Tekrar deneyin.', 503);
  }
});

supportRouter.patch('/tickets/:id/status', (req, res) => {
  if (!staff(req)) return invalid(res, 'Talep durumunu teknik ekip değiştirebilir.', 403);
  const existing = findTicket(req);
  if (!existing) return notFound(res);
  const status = req.body?.status;
  if (!statuses.includes(status)) return invalid(res, 'Geçerli bir talep durumu seçin.');
  let ticket: SupportTicket | undefined;
  try {
    storage.update(db => {
      ticket = db.supportTickets!.find(item => item.id === existing.id)!;
      ticket.status = status;
      ticket.updatedAt = new Date().toISOString();
    });
    res.json({ success: true, message: 'Talep durumu güncellendi.', ticket });
  } catch {
    invalid(res, 'Talep durumu güncellenemedi. Tekrar deneyin.', 503);
  }
});

export default supportRouter;

import { Router } from 'express';
import { storage } from '../db/storage';
import type { DatabaseState, PlatformAnnouncement, Tenant } from '../db/schema';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import type { NotificationInbox, PlatformNotice } from '../../src/types/platformNotices';
import { dueAlertAccess, getDueAlerts } from '../services/dueAlerts';
import { DebtTrackingStore } from '../services/debtTracking';
import { visibleSystemNotifications } from '../services/systemNotifications';
import { autoTransferBellSummary } from '../services/autoTransferService';
import { menuAllowsView } from '../../src/data/erpMenus';
import { serviceAllowsView } from '../../src/data/serviceAccess';

export const platformNoticesRouter = Router();
platformNoticesRouter.use(requireAuth, resolveTenant, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

export function noticeRecipient(tenant: Tenant): boolean {
  return !tenant.isArchived && tenant.status !== 'SUSPENDED' && tenant.status !== 'INACTIVE';
}

function canReadNotice(notice: PlatformAnnouncement, tenantId: string): boolean {
  return notice.isActive && (notice.delivery === 'WELCOME' || notice.delivery === 'ANNOUNCEMENT')
    && notice.targetTenantIds?.includes(tenantId) === true;
}

const debtTracking = new DebtTrackingStore();
const key = (...parts: string[]) => JSON.stringify(parts);
const unreadFirst = <T extends { read: boolean }>(rows: T[], limit: number) =>
  [...rows.filter(row => !row.read), ...rows.filter(row => row.read)].slice(0, limit);

function getInbox(db: DatabaseState, tenantId: string, user: Parameters<typeof dueAlertAccess>[2]): {
  inbox: NotificationInbox;
  keys: string[];
} {
  const reader = key(tenantId, user.id);
  const seen = new Set(db.notificationReceipts?.find(row => row.tenantId === tenantId && row.userId === user.id)?.keys);
  const keys: string[] = [];
  let systemAndOperationalUnread = 0;
  const receipt = (item: string, alreadyRead = false) => {
    keys.push(item);
    const read = alreadyRead || seen.has(item);
    if (!read) systemAndOperationalUnread++;
    return read;
  };
  const notices: PlatformNotice[] = (db.platformAnnouncements || [])
    .filter(notice => canReadNotice(notice, tenantId))
    .map(notice => ({
      id: notice.id, kind: notice.delivery!, title: notice.title, content: notice.content,
      createdAt: notice.createdAt, read: notice.readBy?.includes(reader) ?? false,
    }));
  const unread = notices.filter(notice => !notice.read);
  const systemNotices = visibleSystemNotifications(db, tenantId, user).map(notice => ({
    id: notice.id, title: notice.id.startsWith('notif-welcome-') ? notice.title.replace(/^🎉\s*/, '') : notice.title,
    message: notice.message, severity: notice.severity,
    read: receipt(key('system', notice.id, notice.createdAt), notice.isRead),
  }));
  const access = dueAlertAccess(db, tenantId, user);
  const dueCounts = access ? getDueAlerts(db, tenantId, access, {
    offset: 0, limit: 0,
    onAlert: row => receipt(key('due', row.kind, row.id, row.direction, row.dueDate)),
  }).counts : null;

  let debtCounts: NotificationInbox['debtCounts'] = null;
  let debtError = false;
  if (menuAllowsView(user.allowedMenuIds, 'borc-takibi') && serviceAllowsView(user.serviceMenuIds, 'borc-takibi')
    && user.effectiveRoles.some(role => ['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'].includes(role))
    && ['customers.view', 'customers.*', '*'].some(code => user.permissionCodes.includes(code))) {
    try {
      const debt = debtTracking.list(tenantId);
      debtCounts = debt.counts;
      for (const row of debt.rows) {
        if (row.dueState === 'OVERDUE' || row.dueState === 'TODAY' || row.reminderDue || row.promiseOverdue) {
          receipt(key('debt', row.customerId, row.direction, row.trackingRevision));
        }
      }
    } catch { debtError = true; }
  }

  // 2026-12-30: Otomatik aktarım son durumu — yalnız e-Dönüşüm menü kapsamı
  // olan kullanıcıya bilgi verilir; sayım durum alanlarından (XML açmadan).
  const autoTransferEnabledView = menuAllowsView(user.allowedMenuIds, 'edonusum') && serviceAllowsView(user.serviceMenuIds, 'edonusum');
  const autoTransfer = autoTransferEnabledView ? autoTransferBellSummary(db, tenantId) : null;

  return { keys, inbox: { success: true, unread: unread.length, totalUnread: unread.length + systemAndOperationalUnread,
    welcome: unread.find(notice => notice.kind === 'WELCOME') ?? null, notices: unreadFirst(notices, 20),
    systemNotices: unreadFirst(systemNotices, 5), dueCounts, debtCounts, debtError, autoTransfer } };
}

platformNoticesRouter.get('/', (req, res) => {
  res.json(getInbox(storage.getState(), req.tenantId!, req.user).inbox);
});

platformNoticesRouter.post('/read-all', (req, res) => {
  const tenantId = req.tenantId!, userId = req.user.id;
  if (req.body?.tenantId !== undefined && req.body.tenantId !== tenantId) {
    return res.status(409).json({ success: false, message: 'Aktif firma değişti. Bildirim panelini tekrar açın.' });
  }
  const { inbox, keys } = getInbox(storage.getState(), tenantId, req.user);
  if (inbox.debtError) return res.status(503).json({ success: false, message: 'Takip uyarıları alınamadı. Tekrar deneyin.' });
  if (!inbox.totalUnread) return res.json(inbox);
  const reader = key(tenantId, userId);
  try {
    storage.update(db => {
      const records = db.notificationReceipts ??= [];
      const record = records.find(row => row.tenantId === tenantId && row.userId === userId);
      const activeKeys = [...new Set(keys)];
      if (record) record.keys = activeKeys;
      else records.push({ tenantId, userId, keys: activeKeys });
      for (const notice of db.platformAnnouncements || []) {
        if (canReadNotice(notice, tenantId) && !notice.readBy?.includes(reader)) (notice.readBy ??= []).push(reader);
      }
    }, true);
    res.json({ ...inbox, unread: 0, totalUnread: 0, welcome: null,
      notices: inbox.notices.map(notice => ({ ...notice, read: true })),
      systemNotices: inbox.systemNotices.map(notice => ({ ...notice, read: true })) });
  } catch {
    res.status(503).json({ success: false, message: 'Okundu bilgisi kaydedilemedi. Tekrar deneyin.' });
  }
});

platformNoticesRouter.post('/:id/read', (req, res) => {
  const reader = JSON.stringify([req.tenantId, req.user.id]);
  const find = (notices: PlatformAnnouncement[] = []) =>
    notices.find(notice => notice.id === req.params.id && canReadNotice(notice, req.tenantId!));
  const notice = find(storage.getState().platformAnnouncements);
  if (!notice) return res.status(404).json({ success: false, message: 'Bildirim bulunamadı.' });
  if (notice.readBy?.includes(reader)) return res.json({ success: true });
  try {
    storage.update(db => {
      const record = find(db.platformAnnouncements)!;
      (record.readBy ??= []).push(reader);
    }, true);
    res.json({ success: true });
  } catch {
    res.status(503).json({ success: false, message: 'Okundu bilgisi kaydedilemedi. Tekrar deneyin.' });
  }
});

import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const dir = mkdtempSync(join(tmpdir(), 'isbey-inbox-test-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = join(dir, 'database.json');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { defaultDeny } = await import('../middleware/securityGate');
const { platformNoticesRouter } = await import('../routes/platformNotices');
const { default: adminRouter } = await import('../routes/v1/platform-admin');
const { supportRouter } = await import('../routes/support');
storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b', 'inactive'].map(id => ({ ...template, id, status: id === 'inactive' ? 'INACTIVE' : 'ACTIVE',
    isArchived: false, erpSubscription: { startDate: '2020-01-01', endDate: '2020-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '2020-01-01' } }));
  db.users = ['admin', 'customer', 'colleague', 'other'].map(id => ({
    ...db.users[0], id, username: id, fullName: id, active: true, role: id === 'admin' ? 'SUPER_ADMIN' : 'COMPANY_ADMIN',
    companyId: id === 'other' ? 'b' : 'a', allowedCompanyIds: [id === 'other' ? 'b' : 'a'],
  }));
  db.tenantUsers = [];
  migrateMemberships(db);
  db.supportTickets = [];
});
const tokens = Object.fromEntries(storage.getState().users.map(user => [user.id, generateToken(user, user.companyId)]));
const app = express();
app.use(express.json());
app.use('/api', defaultDeny);
app.use('/api/platform-notices', platformNoticesRouter);
app.use('/api/v1/platform-admin', adminRouter);
app.use('/api/support', supportRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
async function call(path: string, user: string, expected: number, body?: object, method = body ? 'POST' : 'GET') {
  const headers = new Headers(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : undefined);
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(origin + path, { method, headers, body: body instanceof FormData ? body : body && JSON.stringify(body) });
  assert.equal(response.status, expected, await response.clone().text());
  return response;
}
async function json(...args: Parameters<typeof call>) { return (await call(...args)).json(); }
const pixels = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mMAAQAABQABoIJXOQAAAABJRU5ErkJggg==', 'base64');
const picture = () => new Blob([pixels], { type: 'image/png' });
try {
  const platform = '/v1/platform-admin';
  const notice = { requestId: randomUUID(), kind: 'WELCOME', title: 'Hoş geldiniz', content: 'Kurulum tamamlandı.', tenantIds: ['a'] };
  assert.deepEqual((await json(`${platform}/announcement-recipients`, 'admin', 200)).tenants.map((tenant: any) => tenant.id).sort(), ['a', 'b']);
  await call(`${platform}/announcements`, 'customer', 403, notice);
  await call(`${platform}/announcements`, 'admin', 409, { ...notice, tenantIds: ['a', 'inactive'] });
  const sent = await json(`${platform}/announcements`, 'admin', 201, notice);
  assert.equal((await json(`${platform}/announcements`, 'admin', 200, notice)).id, sent.id);
  await call(`${platform}/announcements`, 'admin', 409, { ...notice, title: 'Değişiklik' });
  const announcement = await json(`${platform}/announcements`, 'admin', 201, { ...notice, requestId: randomUUID(), kind: 'ANNOUNCEMENT', tenantIds: ['a', 'b'] });
  assert.equal(announcement.recipientCount, 2);
  const inbox = '/platform-notices';
  assert.equal((await json(inbox, 'customer', 200)).welcome.id, sent.id);
  assert.equal((await json(inbox, 'customer', 200)).unread, 2);
  assert.equal((await json(inbox, 'other', 200)).welcome, null);
  await call(`${inbox}/${sent.id}/read`, 'other', 404, {});
  await call(`${inbox}/${sent.id}/read`, 'customer', 200, {});
  await call(`${inbox}/${sent.id}/read`, 'customer', 200, {});
  assert.equal((await json(inbox, 'customer', 200)).welcome, null);
  assert.equal((await json(inbox, 'colleague', 200)).welcome.id, sent.id);

  storage.update(db => {
    const sample = db.invoices[0];
    db.invoices.push(...Array.from({ length: 790 }, (_, index) => ({
      ...sample, id: `notice-due-${index}`, invoiceNo: `NOTICE-DUE-${index}`, tenantId: 'a',
      type: 'PURCHASE' as const, maturityDate: '2020-01-01', status: 'ACTIVE' as const,
      isDeleted: false, grandTotal: 120, paidAmount: 0, paymentStatus: 'UNPAID' as const,
    })));
    const wave = db.platformAnnouncements!.find(item => item.id === announcement.id)!;
    db.platformAnnouncements!.push(...Array.from({ length: 25 }, (_, index) => ({
      ...wave, id: `notice-wave-${index}`, targetTenantIds: ['a'], readBy: [],
    })));
    db.notifications.push({ id: 'notif-welcome-b', type: 'SYSTEM_INFO', severity: 'SUCCESS', title: 'B firmasına özel',
      message: 'Kurulum bilgisi', isRead: false, createdAt: '2020-01-01T12:00:00Z' });
  }, true);
  const beforeReadAll = await json(inbox, 'customer', 200);
  assert.equal(beforeReadAll.dueCounts.overdue, 790);
  assert.equal(beforeReadAll.unread, 26);
  assert.equal(beforeReadAll.notices.length, 20);
  assert.ok(!beforeReadAll.systemNotices.some((notice: any) => notice.id === 'notif-welcome-b'));
  const otherBefore = await json(inbox, 'other', 200);
  await call(`${inbox}/read-all`, 'customer', 409, { tenantId: 'b' });
  const readAll = await json(`${inbox}/read-all`, 'customer', 200, { tenantId: 'a' });
  assert.equal(readAll.totalUnread, 0);
  assert.equal(readAll.dueCounts.overdue, 790);
  assert.equal((await json(inbox, 'customer', 200)).totalUnread, 0);
  assert.equal((await json(inbox, 'colleague', 200)).unread, 27);
  assert.equal((await json(inbox, 'other', 200)).totalUnread, otherBefore.totalUnread);
  assert.equal(storage.getState().invoices.find(invoice => invoice.id === 'notice-due-0')?.paidAmount, 0);
  storage.update(db => {
    const prior = db.invoices.find(invoice => invoice.id === 'notice-due-0')!;
    db.invoices.push({ ...prior, id: 'notice-due-new', invoiceNo: 'NOTICE-DUE-NEW' });
  }, true);
  assert.equal((await json(inbox, 'customer', 200)).totalUnread, 1);

  const upload = new FormData();
  upload.append('subject', 'Ekran hatası');
  upload.append('message', 'Ekran görüntüsü ektedir.');
  upload.append('images', picture(), 'ekran.png');
  const tickets = '/support/tickets';
  const { ticket } = await json(tickets, 'customer', 201, upload);
  const path = `${tickets}/${ticket.id}`;
  const imageUrl = `${path}/attachments/${ticket.attachments[0].id}`;
  await call(imageUrl, 'anonymous', 401);
  await call(path, 'other', 404);
  await call(imageUrl, 'other', 404);
  await call(`${path}/responses`, 'other', 404, { message: 'Yetkisiz' });
  await call(`${path}/status`, 'customer', 403, { status: 'CLOSED' }, 'PATCH');
  const image = await call(imageUrl, 'admin', 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), pixels);
  const bad = new FormData();
  bad.append('images', new Blob(['plain text here'], { type: 'image/png' }), 'fake.png');
  await call(`${path}/responses`, 'admin', 400, bad);
  const reply = new FormData();
  reply.append('images', picture(), 'cozum.png');
  const answered = (await json(`${path}/responses`, 'admin', 200, reply)).ticket;
  assert.equal(answered.status, 'IN_PROGRESS');
  assert.equal(answered.responses[0].isAdmin, true);
  const copy = (await json(path, 'customer', 200)).ticket;
  await call(`${path}/attachments/${copy.responses[0].attachments[0].id}`, 'customer', 200);
  await call(`${path}/status`, 'admin', 200, { status: 'CLOSED' }, 'PATCH');
  await call(`${path}/responses`, 'customer', 409, { message: 'Başka bir talep' });
  console.log('Notices and support: bulk read across 790 dues, per-user receipts, new dues, tenant isolation and private screenshot workflow passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  rmSync(dir, { recursive: true, force: true });
}

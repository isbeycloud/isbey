import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import express from 'express';

const dir = mkdtempSync(join(tmpdir(), 'isbey-transfer-test-'));
process.env.DATABASE_PATH = join(dir, 'db.json');
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
const { TransferQueue, getTransferQueue, claimItem } = await import('../services/transferQueue');
const { startTransferWorker } = await import('../services/transferQueueWorker');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { transferJobsRouter } = await import('../routes/transferJobs');
const { default: auditRouter } = await import('../routes/v1/activity-logs');
const { defaultDeny } = await import('../middleware/securityGate');
const { auditBusinessRequests } = await import('../middleware/auditBusinessRequests');

const file = join(dir, 'restart.sqlite');
const queue = new TransferQueue(file);
const peer = new TransferQueue(file);
const date = 1000000;
const items = [{ id: 'one', revision: 'a'.repeat(64) }, { id: 'two', revision: 'b'.repeat(64) }];
const input = { direction: 'incoming' as const, requestId: randomUUID(), items };
assert.equal(queue.enqueue('a', 'owner', 'Owner', input, date).total, 2);
assert.equal(peer.enqueue('a', 'owner', 'Owner', input, date).id, input.requestId);
assert.throws(() => peer.enqueue('b', 'other', 'Other', input, date), { status: 409 });
assert.equal(peer.list('a', 'other').length, 0);
assert.equal(peer.list('b').length, 0);
assert.equal(peer.find('a', 'other', input.requestId), null);
const first = queue.claim(date)!;
assert.equal(claimItem(first).id, 'one');
assert.equal(peer.claim(date + 1), undefined);
queue.close();
const restarted = new TransferQueue(file);
const recovered = restarted.claim(date + 121000)!;
assert.equal(claimItem(recovered).id, 'one');
restarted.finish(recovered, { id: 'one', outcome: 'done', message: 'Previously committed' }, false, date + 121100);
const second = peer.claim(date + 121100)!;
assert.equal(claimItem(second).id, 'two');
peer.finish(second, { id: 'two', outcome: 'review', message: 'Temporary failure' }, true, date + 121100);
assert.equal(peer.list('a', 'owner', date + 121101)[0].status, 'waiting');
assert.equal(peer.claim(date + 124000), undefined);
const retry = restarted.claim(date + 126200)!;
assert.equal(claimItem(retry).id, 'two');
restarted.finish(retry, { id: 'two', outcome: 'review', message: 'Inspect' }, false, date + 126201);
assert.deepEqual(peer.list('a', 'owner', date + 126210).map(row => [row.status, row.processed, row.needsReview]), [['completed', 2, 1]]);
peer.close();
restarted.close();

storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b'].map(id => ({ ...template, id, status: 'ACTIVE', erpSubscription: undefined, selectedServicePlanIds: undefined }));
  db.users = ['admin', 'other', 'employee'].map(id => ({ ...db.users[0], id, username: id, fullName: id, active: true,
    role: id === 'employee' ? 'PERSONEL' : 'SUPER_ADMIN', companyId: id === 'other' ? 'b' : 'a',
    allowedCompanyIds: [id === 'other' ? 'b' : 'a'] }));
  db.tenantUsers = [];
  migrateMemberships(db);
  db.auditLogs = [{ id: 'legacy-a', userId: 'admin', companyId: 'a', module: 'AUTH', action: 'LOGIN', details: 'Giriş yapıldı', ipAddress: '', timestamp: '2026-11-14T21:00:00.000Z' },
    { id: 'legacy-b', userId: 'other', companyId: 'b', module: 'AUTH', action: 'LOGIN', details: 'Private', ipAddress: '', timestamp: '2026-11-14T21:00:00.000Z' }];
});
const tokens = Object.fromEntries(storage.getState().users.map(user => [user.id, generateToken(user, user.companyId)]));
const app = express();
app.use(express.json());
app.use('/api', defaultDeny, auditBusinessRequests);
app.post('/api/cash/manual-check', (_req, res) => res.json({ success: true }));
app.post('/api/cash/already-tracked', (req, res) => {
  storage.addAuditLog({ userId: req.user.id, action: 'CREATE', module: 'CASH', details: 'Ayrıntılı kayıt', ipAddress: '' });
  res.json({ success: true });
});
app.post('/api/cash/rejected', (_req, res) => res.json({ success: false }));
app.use('/api/transfer-jobs', transferJobsRouter);
app.use('/api/v1/activity-logs', auditRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
async function call(path: string, user: string, status: number, data?: object) {
  const response = await fetch(url + path, { headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' },
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data) });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
try {
  const api = '/transfer-jobs';
  const { job } = await call(api, 'admin', 202, { ...input, requestId: randomUUID(), tenantId: 'a' });
  assert.equal(job.status, 'queued');
  assert.equal((await call(`${api}?requestId=${job.id}`, 'admin', 200)).job.id, job.id);
  assert.equal((await call(`${api}?requestId=${job.id}`, 'other', 200)).job, null);
  await call(`${api}?requestId=invalid`, 'admin', 400);
  assert.equal((await call(api, 'other', 200)).jobs.length, 0);
  await call(api, 'admin', 409, { ...input, tenantId: 'b' });
  startTransferWorker();
  let checked;
  for (let index = 0; index < 15; index++) {
    await pause(400);
    checked = (await call(api, 'admin', 200)).jobs[0];
    if (checked.status === 'completed') break;
  }
  assert.equal(checked.status, 'completed');
  assert.equal(checked.needsReview, 2);
  assert.equal(checked.results[0].message, 'Belge bulunamadı.');
  const audit = '/v1/activity-logs';
  await call(audit, 'employee', 403);
  const records = await call(`${audit}?user=admin&module=TRANSFER_QUEUE`, 'admin', 200);
  assert.deepEqual(records.rows.map(row => row.action), ['COMPLETED', 'QUEUED']);
  assert.equal((await call(`${audit}?from=2026-11-15&to=2026-11-15&action=LOGIN`, 'admin', 200)).rows[0].id, 'legacy-a');
  assert.equal((await call(`${audit}?module=TRANSFER_QUEUE`, 'other', 200)).rows.length, 0);
  await call('/cash/manual-check', 'admin', 200, { privateValue: 'kayda yazılmamalı' });
  await call('/cash/already-tracked', 'admin', 200, {});
  await call('/cash/rejected', 'admin', 200, {});
  const cash = await call(`${audit}?module=CASH&user=admin`, 'admin', 200);
  assert.equal(cash.count, 2);
  assert.ok(cash.rows.some(row => row.summary.includes('manual-check')));
  assert.ok(cash.rows.some(row => row.summary === 'Ayrıntılı kayıt'));
  assert.ok(!JSON.stringify(cash).includes('kayda yazılmamalı'));
  console.log('Transfer queue: persistence, exclusive claims, retry, worker outcomes, tenant isolation and audit filters passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  getTransferQueue().close();
  rmSync(dir, { recursive: true, force: true });
}

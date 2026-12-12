import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-bank-availability-')), 'database.json');
process.env.ISBEY_DATA_DIR = path.dirname(process.env.DATABASE_PATH);
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { defaultDeny } = await import('../middleware/securityGate');
const { default: router } = await import('../routes/v1/marketplace');
const { GenericMockConnector } = await import('../services/faz9/integrationFramework');
const { MarketplaceService } = await import('../services/faz9/marketplaceService');

storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: 'bank-test-company', isArchived: false, status: 'ACTIVE' }];
  db.users = [{ id: 'bank-test-admin', username: 'bank-test-admin', fullName: 'Test Admin', email: 'bank-admin@example.test',
    passwordHash: '', active: true, role: 'SUPER_ADMIN', companyId: 'bank-test-company', allowedCompanyIds: ['bank-test-company'], createdAt: new Date().toISOString() }];
  db.tenantUsers = [];
  migrateMemberships(db);
  db.integrationConnections = [{ id: 'legacy-garanti-placeholder', tenantId: 'bank-test-company', appSlug: 'garanti-bbva',
    appName: 'Garanti BBVA', category: 'BANKA', isConnected: true, lastHealthStatus: 'HEALTHY', connectedAt: new Date().toISOString() }];
});
const token = generateToken(storage.getState().users[0], 'bank-test-company');
const app = express();
app.use(express.json());
app.use(defaultDeny);
app.use('/api/v1/marketplace', router);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api/v1/marketplace`;
try {
  const before = fs.readFileSync(process.env.DATABASE_PATH, 'utf8');
  const connector = new GenericMockConnector('garanti-bbva', 'bank-test-company');
  assert.equal((await connector.testConnection()).healthy, false);
  assert.equal(await connector.healthCheck(), 'ERROR');
  await assert.rejects(connector.connect({ secret: 'fixture-not-stored' }), /henüz yapılandırılmadı/);
  await assert.rejects(connector.sync('INCOMING'), /henüz yapılandırılmadı/);
  await assert.rejects(MarketplaceService.connectApp({ tenantId: 'bank-test-company', appSlug: 'garanti-bbva',
    credentials: { secret: 'fixture-not-stored' } }), /henüz yapılandırılmadı/);
  assert.deepEqual(MarketplaceService.getTenantConnections('bank-test-company'), []);
  assert.equal((await fetch(base + '/connections')).status, 401);
  for (const action of ['connect', 'test-connection']) {
    const response = await fetch(base + '/' + action, { method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'garanti-bbva', credentials: { secret: 'fixture-not-stored' } }) });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'GARANTI_BANKING_NOT_CONFIGURED');
    assert.doesNotMatch(JSON.stringify(body), /fixture-not-stored/);
  }
  assert.equal(fs.readFileSync(process.env.DATABASE_PATH, 'utf8'), before, 'No fake connections, credentials or sync jobs may be written.');
  console.info('Garanti bank availability: real auth boundary, no fake success, no secret persistence or synthetic sync records PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

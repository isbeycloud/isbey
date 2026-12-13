import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-surface-security-'));
process.env.DATABASE_PATH = path.join(directory, 'database.json');
process.env.ISBEY_DATA_DIR = directory;
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { defaultDeny } = await import('../middleware/securityGate');
const { hizliBilisimRouter } = await import('../routes/hizli-bilisim');
const { default: efaturaRouter } = await import('../routes/efatura');

storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: 'surface-company', isArchived: false, status: 'ACTIVE' }];
  db.users = ['admin', 'owner'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`,
    passwordHash: '', active: true, role: id === 'admin' ? 'SUPER_ADMIN' : 'COMPANY_ADMIN',
    companyId: 'surface-company', allowedCompanyIds: ['surface-company'], createdAt: new Date().toISOString() }));
  db.tenantUsers = []; migrateMemberships(db);
});
const tokens = Object.fromEntries(storage.getState().users.map(user => [user.id, generateToken(user, 'surface-company')]));
fs.mkdirSync(path.join(directory, 'templates'));
fs.writeFileSync(path.join(directory, 'templates/hizli_e_fatura_general.xslt'), '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>');
fs.writeFileSync(path.join(directory, 'private.xslt'), 'PRIVATE_FILE_MUST_NOT_BE_READ');
const app = express(); app.use(express.json()); app.use(defaultDeny);
app.use('/api/admin/hizli-bilisim', hizliBilisimRouter);
app.use('/api/efatura', efaturaRouter);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
async function call(url: string, user = 'admin', method = 'GET', body?: unknown) {
  return fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
}
try {
  const settingsPath = '/api/admin/hizli-bilisim/settings';
  const secrets = { apiKey: 'fixture-platform-secret-key', apiSecret: 'fixture-platform-secret-secret', wsPassword: 'fixture-platform-secret-password' };
  const saved = await call(settingsPath, 'admin', 'PUT', secrets);
  assert.equal(saved.status, 200);
  const result = await saved.json();
  for (const [key, value] of Object.entries(secrets)) {
    assert.equal(result.settings[key], '****');
    assert.equal((storage.getState().hizliBilisimSettings as unknown as Record<string, string>)[key], value);
    assert.ok(!JSON.stringify(result).includes(value));
  }
  const repeated = await call(settingsPath, 'admin', 'PUT', result.settings);
  assert.equal(repeated.status, 200);
  for (const [key, value] of Object.entries(secrets)) assert.equal((storage.getState().hizliBilisimSettings as unknown as Record<string, string>)[key], value);
  assert.equal((await call(settingsPath, 'owner', 'PUT', secrets)).status, 403);
  assert.equal((await call(settingsPath, '', 'PUT', secrets)).status, 401);

  const templatePath = '/api/efatura/templates/content';
  const normal = await call(templatePath + '?type=EFATURA&code=general');
  assert.equal(normal.status, 200); assert.match(await normal.text(), /xsl:stylesheet/);
  assert.equal(normal.headers.get('cache-control'), 'no-store');
  assert.equal((await call(templatePath, '')).status, 401);
  for (const query of ['code=..%2F..%2Fprivate', 'code=..%2F..%2F..%2Fprivate', 'code=..%5Cprivate', 'code=general&code=other', 'type=EFATURA&type=EARSIV', 'type=UNKNOWN', 'code=' + 'a'.repeat(81)]) {
    const response = await call(templatePath + '?' + query);
    assert.equal(response.status, 400, query);
    assert.ok(!(await response.text()).includes('PRIVATE_FILE_MUST_NOT_BE_READ'));
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(directory, 'private.xslt'), path.join(directory, 'templates/hizli_e_fatura_link.xslt'));
    const response = await call(templatePath + '?code=link');
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes('PRIVATE_FILE_MUST_NOT_BE_READ'));
  }
  console.info('Surface security: settings secrets masked and preserved, auth boundaries, template traversal/type/length and symlink escape rejection PASS.');
} finally { await new Promise<void>(resolve => server.close(() => resolve())); }

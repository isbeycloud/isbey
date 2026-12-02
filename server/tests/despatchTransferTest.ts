import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import express from 'express';
import { irsaliyeXml } from './fixtures/ublFixtureBuilder';

const dir = mkdtempSync(join(tmpdir(), 'isbey-despatch-transfer-'));
const companyId = '1234567890';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_PATH: join(dir, 'db.json'), ISBEY_DATA_DIR: dir, JWT_SECRET: randomBytes(48).toString('hex'),
  HIZLI_BILISIM_TENANT_ID: 'despatch-a', HIZLI_BILISIM_VKN: companyId, HIZLI_BILISIM_ALLOW_PROD: 'true',
  HIZLI_BILISIM_IS_TEST_MODE: 'false', HIZLI_BILISIM_API_KEY: 'fixture', HIZLI_BILISIM_SECRET_KEY: 'fixture',
  HIZLI_BILISIM_WS_USERNAME: 'fixture', HIZLI_BILISIM_WS_PASSWORD: 'fixture',
});

const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { defaultDeny } = await import('../middleware/securityGate');
const { v1EDocumentsRouter } = await import('../routes/v1/e-documents');
const { transferJobsRouter } = await import('../routes/transferJobs');
const { default: waybillsRouter } = await import('../routes/waybills');
const { v1WaybillsRouter } = await import('../routes/v1/waybills');
const { HizliConnectService: H } = await import('../services/hizliConnectService');
const { getTransferQueue } = await import('../services/transferQueue');
const { startTransferWorker } = await import('../services/transferQueueWorker');

const supplier = '1234567892';
const incoming = randomUUID(), outgoing = randomUUID(), foreign = randomUUID();
const documentNumber = (id: string) => id === incoming ? 'GEL2026000000001' : id === outgoing ? 'GDN2026000000001' : 'DIG2026000000001';
const xslt = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html><body>Özgün irsaliye şablonu</body></html></xsl:template></xsl:stylesheet>';
const xml = (id: string) => irsaliyeXml({
  uuid: id, belgeNo: documentNumber(id), tarih: '2026-11-20',
  saticiVkn: id === outgoing ? companyId : supplier, saticiUnvan: id === outgoing ? 'Aktif firma' : 'İrsaliye tedarikçisi',
  aliciVkn: id === incoming ? companyId : '1234567894', aliciUnvan: id === incoming ? 'Aktif firma' : 'İrsaliye alıcısı',
  satirlar: [{ no: '1', ad: 'Özgün malzeme', kod: 'M1', miktar: 2.5, birim: 'KGM' }],
}).replace('<cac:DespatchSupplierParty>', `<cac:AdditionalDocumentReference><cbc:ID>xslt</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject filename="irsaliye.xslt" mimeCode="application/xml">${Buffer.from(xslt).toString('base64')}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference><cac:DespatchSupplierParty>`);
const row = (uuid: string, appType: number) => ({ UUID: uuid.toUpperCase(), DocumentId: documentNumber(uuid),
  AppType: appType, IssueDate: '2026-11-20', ProfileId: 'TEMELIRSALIYE', EnvelopeStatus: 1300, StatusExp: 'Teslim Edildi' });
let calls = 0;
H.utilEncrypt = async () => ({ success: true, hashedUsername: 'fixture', hashedPassword: 'fixture' });
H.login = async () => ({ success: true, token: 'fixture', vkn: companyId, message: '' });
H.getDocumentReceiverAllList = async (filters) => {
  assert.equal(filters.dateType, 'CreateDate');
  return { success: true, documents: [row(incoming, 3), row(foreign, 3), row(outgoing, 4)] } as any;
};
H.getDocumentList = async filters => {
  assert.equal(filters.appType, 4);
  return { success: true, documents: [row(outgoing, 4), row(incoming, 3)] };
};
H.getDocumentFile = async (appType, uuid, format, isDraft, token, test) => {
  assert.deepEqual([appType, format, isDraft, token, test], [uuid === outgoing ? 4 : 3, 'XML', false, 'fixture', false]);
  calls++;
  return { success: true, format, content: xml(uuid) };
};

storage.update(db => {
  const tenant = db.tenants[0], user = db.users[0];
  db.tenants = ['despatch-a', 'despatch-b'].map((id, i) => ({ ...tenant, id, status: 'ACTIVE', isArchived: false,
    taxNumber: i ? '1234567893' : companyId, selectedServicePlanIds: undefined }));
  db.users = ['operator', 'other', 'employee'].map((id, i) => ({ ...user, id, username: id, active: true,
    companyId: i === 1 ? 'despatch-b' : 'despatch-a', allowedCompanyIds: [i === 1 ? 'despatch-b' : 'despatch-a'], role: i === 2 ? 'PERSONEL' : 'SUPER_ADMIN' }));
  db.tenantUsers = [];
  migrateMemberships(db);
  db.tenantEinvoiceSettings = [];
  db.incomingDespatches = [{ id: 'unreadable', tenantId: 'despatch-a', uuid: incoming, documentKind: 'DESPATCH',
    status: 'UNREADABLE', despatchNo: documentNumber(incoming), supplierTaxNumber: supplier, supplierTitle: 'Tedarikçi', issueDate: '2026-11-20',
    parseErrors: ['Dosya alınamadı'], items: [], receivedAt: '2026-11-20', createdAt: '2026-11-20', updatedAt: '2026-11-20' }];
  db.waybills = [];
  db.electronicDocuments = [];
  db.customers = [{ ...db.customers[0], id: 'supplier-a', tenantId: 'despatch-a', companyId: 'despatch-a', taxNumber: supplier, active: true }];
  db.warehouses = [{ ...db.warehouses[0], id: 'archive-test-wh', tenantId: 'despatch-a', companyId: 'despatch-a', status: 'ACTIVE' }];
  db.stockMovements = []; db.currentTransactions = []; db.cashTransactions = []; db.bankTransactions = []; db.invoices = [];
});
const tokens = Object.fromEntries(storage.getState().users.map(user => [user.id, generateToken(user, user.companyId)]));
const app = express();
app.use(express.json());
app.use('/api', defaultDeny);
app.use('/api/transfer-jobs', transferJobsRouter);
app.use('/api/v1/e-documents', v1EDocumentsRouter);
app.use('/api/waybills', waybillsRouter);
app.use('/api/v1/waybills', v1WaybillsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const dates = { startDate: '2026-11-01', endDate: '2026-11-30' };
const query = '?' + new URLSearchParams(dates);
const api = '/v1/e-documents';
async function call(path: string, status = 200, body?: object, actor = 'operator') {
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: {
    Authorization: `Bearer ${tokens[actor]}`, 'Content-Type': 'application/json',
  }, body: body && JSON.stringify(body) });
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json));
  return json;
}
const jobs = '/transfer-jobs';
async function waitJob(id: string) {
  for (let attempt = 0; attempt < 32; attempt++) {
    const job = (await call(jobs)).jobs.find((entry: any) => entry.id === id);
    if (job?.status === 'completed') return job;
    await pause(300);
  }
  throw new Error('İrsaliye kuyruğu zamanında tamamlanmadı.');
}
const submit = (direction: string, selected: string[]) => ({
  requestId: randomUUID(), tenantId: 'despatch-a', direction, items: selected.map(id => ({ id, ...dates })),
});
try {
  const incomingList = await call(`${api}/provider-list/incoming-despatch${query}`);
  assert.equal(incomingList.transferEnabled, true);
  assert.equal(incomingList.documents.length, 2);
  const outgoingList = await call(`${api}/provider-list/outgoing-despatch${query}`);
  assert.equal(outgoingList.transferEnabled, true);
  assert.equal(outgoingList.documents.length, 1);
  for (const [direction, id] of [['incoming-despatch', incoming], ['outgoing-despatch', outgoing]]) {
    const visual = await call(`${api}/provider-list/${direction}/${id}/visual`);
    assert.equal(visual.templateSource, 'embedded');
    assert.equal(visual.xml, xml(id));
    assert.equal(visual.xslt, xslt);
    assert.match(visual.standardXslt, /xsl:stylesheet/);
    assert.equal(visual.fallbackHtml, undefined);
    assert.equal(visual.document.documentNo, documentNumber(id));
    assert.equal(visual.document.lines[0].name, 'Özgün malzeme');
    assert.equal(visual.document.lines[0].quantity, 2.5);
  }
  await call(`${api}/provider-list/incoming-despatch/${foreign}/visual`, 404);
  const inputs = submit('incoming-despatch', [incoming, foreign]);
  await call(jobs, 403, inputs, 'employee');
  await call(jobs, 409, { ...inputs, tenantId: 'despatch-b' });
  const queued = await call(jobs, 202, inputs);
  const sent = await call(jobs, 202, submit('outgoing-despatch', [outgoing]));
  assert.equal((await call(jobs, 200, undefined, 'other')).jobs.length, 0);
  startTransferWorker();
  assert.deepEqual((await waitJob(queued.job.id)).results.map((r: any) => r.outcome), ['imported', 'review']);
  assert.equal((await waitJob(sent.job.id)).results[0].outcome, 'imported');
  const records = storage.getState().waybills;
  assert.equal(records.length, 2);
  assert.equal(records.find(w => w.providerDespatch?.uuid === incoming)?.type, 'PURCHASE_DESPATCH');
  assert.equal(records.find(w => w.providerDespatch?.uuid === outgoing)?.type, 'SALES_DESPATCH');
  assert.equal(storage.getState().incomingDespatches?.[0].uuid, incoming);
  assert.equal(storage.getState().incomingDespatches?.[0].status, 'RECEIVED');
  assert.equal(storage.getState().incomingDespatches?.[0].id, 'unreadable');
  const after = calls;
  for (const w of records) {
    assert.ok(w.providerDespatch?.archiveOnly);
    const visual = await call(`${api}/erp-waybills/${w.id}/visual`);
    assert.equal(visual.xmlSource, 'archive');
    assert.equal(visual.templateSource, 'embedded');
    assert.equal(visual.xml, xml(w.providerDespatch!.uuid));
    await call(`${api}/erp-waybills/${w.id}/visual`, 404, undefined, 'other');
    await call(`/waybills/${w.id}/convert-to-invoice`, 400, {});
    await call(`/v1/waybills/${w.id}/convert-to-invoice`, 400, {});
    await call(`${api}/send-waybill`, 400, { waybillId: w.id });
  }
  await call('/waybills/bulk-invoice', 400, { waybillIds: records.map(w => w.id) });
  const repeated = await call(jobs, 202, submit('incoming-despatch', [incoming]));
  assert.equal((await waitJob(repeated.job.id)).results[0].outcome, 'done');
  assert.equal(calls, after, 'Arşiv açma ve mükerrer aktarım özgün dosyayı yeniden indirmemeli.');
  const done = await call(`${api}/provider-list/incoming-despatch${query}`);
  assert.ok(done.documents.find((d: any) => d.uuid === incoming).transfer.waybillId);
  for (const index of ['stockMovements', 'currentTransactions', 'cashTransactions', 'bankTransactions', 'invoices'] as const) {
    assert.equal(storage.getState()[index].length, 0, index);
  }
  await call(`${api}/incoming-despatches/unreadable/approve`, 201, { warehouseId: 'archive-test-wh' });
  assert.equal(storage.getState().stockMovements[0].quantity, 2.5);
  assert.equal(storage.getState().currentTransactions.length, 0);
  assert.equal(storage.getState().waybills.length, 2);
  console.log('Despatch transfer: both directions, original XML/XSLT, firm identity, stock neutrality and archive locks PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  getTransferQueue().close();
  rmSync(dir, { recursive: true, force: true });
}

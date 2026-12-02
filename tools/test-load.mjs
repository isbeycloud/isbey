import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const self = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const tenantId = 'tnt-isbey';
const address = '127.0.0.1';
const customerCount = 1000;
const money = value => Math.round(value * 100) / 100;
const dateAt = days => new Date(Date.UTC(2025, 10, 15 + days)).toISOString().slice(0, 10);
const name = 'Yük Testi ';

if (process.argv[2] === '--worker') {
  assert.equal(process.env.HOST, address);
  assert.ok(path.basename(process.env.ISBEY_DATA_DIR).startsWith('isbey-load-'));
  assert.equal(path.dirname(process.env.DATABASE_PATH), process.env.ISBEY_DATA_DIR);
  process.on('disconnect', () => process.exit(1));
  const socketPath = process.env.ISBEY_LOAD_SOCKET_PATH;
  if (socketPath) {
    assert.equal(path.dirname(socketPath), process.env.ISBEY_DATA_DIR);
    const originalListen = net.Server.prototype.listen;
    net.Server.prototype.listen = function listen(port, host, callback) {
      if (port === Number(process.env.PORT) && host === address) {
        net.Server.prototype.listen = originalListen;
        return originalListen.call(this, socketPath, callback);
      }
      return originalListen.apply(this, arguments);
    };
  }
  await import('../server/index.ts');
  process.on('message', key => process.send({
    key, cpu: process.cpuUsage(), rss: process.memoryUsage().rss,
  }));
} else {
  await main();
}

async function localPort() {
  const socket = net.createServer();
  socket.listen(0, address);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

function startServer(directory, port) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(systemroot|windir|temp|tmp|path|comspec|pathext)$/i.test(key)));
  const child = fork(self, ['--worker'], {
    cwd: root,
    execArgv: ['--import', 'tsx'],
    env: {
      ...env, NODE_ENV: 'test', HOST: address, PORT: String(port),
      ISBEY_DATA_DIR: directory, DATABASE_PATH: path.join(directory, 'database.json'),
      DOTENV_CONFIG_PATH: path.join(directory, 'no-env'),
      JWT_SECRET: randomBytes(48).toString('hex'), WEBHOOK_SECRET: randomBytes(32).toString('hex'),
      SERVE_STATIC: 'false', INTEGRATION_JOBS_ENABLED: 'false', TRUST_PROXY: '',
      HIZLI_BILISIM_ALLOW_PROD: 'false', HIZLI_BILISIM_IS_TEST_MODE: 'true',
      ...(typeof port === 'string' && { ISBEY_LOAD_SOCKET_PATH: port, PORT: '4317' }),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let tail = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', data => { tail = (tail + data).slice(-3500); });
  }
  return { child, logs: () => tail };
}

async function stopServer(server) {
  if (!server || server.child.exitCode !== null || server.child.signalCode !== null) return;
  const exited = once(server.child, 'exit');
  server.child.kill();
  await exited;
}

function send(port, agent, spec, token, readBody = false) {
  return new Promise(resolve => {
    const started = performance.now();
    const payload = spec.body ? JSON.stringify(spec.body) : undefined;
    const finish = (status, response) => resolve({
      label: spec.label, status, ok: status >= 200 && status < 300 && response?.success !== false,
      ms: performance.now() - started, write: Boolean(payload), response,
    });
    const req = http.request({
      ...(typeof port === 'string' ? { socketPath: port } : { host: address, port }),
      agent, path: spec.url, method: payload ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(payload && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
      },
    }, res => {
      const chunks = [];
      if (readBody || res.statusCode >= 400) res.on('data', chunk => chunks.push(chunk));
      else res.resume();
      res.on('error', error => finish('TRANSPORT', { message: error.code || error.message }));
      res.on('end', () => {
        let response;
        if (chunks.length) {
          try { response = JSON.parse(Buffer.concat(chunks)); }
          catch { finish('INVALID_JSON', { message: 'API returned invalid JSON' }); return; }
        }
        finish(res.statusCode, response);
      });
    });
    const timeout = setTimeout(() => req.destroy(new Error('TIMEOUT')), 20000);
    req.on('close', () => clearTimeout(timeout));
    req.on('error', error => finish(error.message === 'TIMEOUT' ? 'TIMEOUT' : 'TRANSPORT',
      { message: error.code || error.message }));
    req.end(payload);
  });
}

async function login(server, port, agent) {
  const loginSpec = { label: 'login', url: '/api/auth/login', body: { username: 'admin', password: 'admin123' } };
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await send(port, agent, loginSpec, undefined, true);
    if (result.ok && result.response?.token) return result.response.token;
    if (result.status !== 'TRANSPORT' || server.child.exitCode !== null) {
      throw new Error(`Test oturumu açılamadı (${result.status}): ${result.response?.message}\n${server.logs()}`);
    }
    await delay(250);
  }
  throw new Error(`Yük testi sunucusu hazır olmadı.\n${server.logs()}`);
}

function randomGenerator() {
  let seed = 20261114;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function seedHistory(db, customers) {
  const random = randomGenerator();
  const product = db.products.find(row => row.id === 'prd-1');
  const snapshot = Object.fromEntries(['quotes', 'orders', 'waybills', 'expenses', 'stockMovements']
    .map(key => [key, db[key][0]]));
  const startCounts = counts(db);
  const shared = { tenantId, companyId: tenantId, userId: 'usr-admin' };
  const warehouseId = 'wh-1';
  db.stockMovements.push({
    ...snapshot.stockMovements, ...shared, id: 'load-opening-stock', date: dateAt(0),
    createdAt: `${dateAt(0)}T00:00:00Z`, documentNo: 'LOAD-OPENING', quantity: 100000, unitPrice: 100,
    totalAmount: 10000000, direction: 'IN', warehouseId,
  });
  for (const [index, customer] of customers.entries()) {
    const party = { customerId: customer.id, customerCode: customer.code, customerTitle: customer.title };
    let debitSum = 0;
    let creditSum = 0;
    const company = { ...shared, ...party };
    for (let month = 0; month < 12; month++) {
      const serial = `${index + 1}-${month + 1}`;
      const date = dateAt(Math.floor((month + random()) * 365 / 12));
      const maturityDate = dateAt(Math.floor(month * 365 / 12) + 30);
      const createdAt = `${date}T09:00:00Z`;
      const item = {
        id: `load-item-${serial}`, productId: product.id, productCode: product.code,
        productName: product.name, quantity: 1 + Math.floor(random() * 3), unit: 'Adet',
        unitPrice: 50 + Math.floor(random() * 450), vatRate: 20, discount1: 0, discount2: 0, discountAmount: 0,
      };
      const subTotal = item.quantity * item.unitPrice;
      const totalVat = money(subTotal * .2);
      const grandTotal = money(subTotal + totalVat);
      Object.assign(item, { vatAmount: totalVat, lineTotal: subTotal, lineGrandTotal: grandTotal });
      const invoiceId = `load-inv-${serial}`;
      const invoiceNo = `LOAD-F-${serial}`;
      const isPurchase = (index + month) % 4 === 0;
      const type = isPurchase ? 'PURCHASE' : (index + month) % 5 === 0 ? 'RETAIL_POS' : 'SALES';
      const isPaid = (index + month) % 3 !== 0;
      const cash = (index + month) % 2 === 0;
      const time = { date, createdAt, updatedAt: createdAt };
      const totals = { subTotal, totalDiscount: 0, totalVat, grandTotal };
      db.invoices.push({
        ...company, ...time, ...totals, id: invoiceId, invoiceNo, type, maturityDate,
        paidAmount: isPaid ? grandTotal : 0, paymentStatus: isPaid ? 'PAID' : 'UNPAID',
        paymentType: isPaid ? (cash ? 'CASH' : 'BANK_TRANSFER') : 'OPEN_ACCOUNT',
        warehouseId, currency: 'TRY', exchangeRate: 1, eInvoiceStatus: 'DRAFT',
        items: [{ ...item, invoiceId }], isDeleted: false,
      });
      const debit = isPurchase ? 0 : grandTotal;
      const credit = isPurchase ? grandTotal : 0;
      debitSum += debit;
      creditSum += credit;
      const link = { relatedInvoiceId: invoiceId, documentNo: invoiceNo };
      db.currentTransactions.push({
        ...company, ...time, ...link, id: `load-cari-${serial}`, maturityDate, debit, credit,
        documentType: isPurchase ? 'PURCHASE_INVOICE' : 'SALES_INVOICE', balance: money(debitSum - creditSum),
      });
      db.stockMovements.push({
        ...shared, ...time, ...link, id: `load-stock-${serial}`, warehouseId,
        productId: product.id, productCode: product.code, productName: product.name,
        direction: isPurchase ? 'IN' : 'OUT', movementType: isPurchase ? 'PURCHASE' : 'SALE',
        documentType: 'INVOICE', quantity: item.quantity, unitPrice: item.unitPrice, totalAmount: subTotal,
      });
      if (isPaid) {
        debitSum += credit;
        creditSum += debit;
        const payment = { ...company, ...time, ...link, id: `load-payment-${serial}`,
          createdAt: `${date}T10:00:00Z`, direction: isPurchase ? 'OUT' : 'IN', amount: grandTotal };
        db.currentTransactions.push({
          ...payment, debit: credit, credit: debit, balance: money(debitSum - creditSum),
          documentType: isPurchase ? 'PAYMENT' : 'COLLECTION',
        });
        if (cash) {
          db.cashTransactions.push({ ...payment, cashRegisterId: 'cash-1',
            type: isPurchase ? 'PAYMENT' : 'COLLECTION' });
        } else {
          db.bankTransactions.push({ ...payment, bankAccountId: 'bnk-1',
            type: isPurchase ? 'HAVALE_EFT_OUT' : 'HAVALE_EFT_IN' });
        }
      }
      if (month === index % 12) {
        db.quotes.push({ ...snapshot.quotes, ...company, ...time, ...totals, id: `load-quote-${serial}`,
          quoteNo: `LOAD-T-${serial}`, validUntil: maturityDate, status: 'DRAFT', items: [item] });
        db.orders.push({ ...snapshot.orders, ...company, ...time, ...totals, id: `load-order-${serial}`,
          orderNo: `LOAD-S-${serial}`, deliveryDate: maturityDate, status: 'CONFIRMED', items: [item] });
        db.waybills.push({ ...snapshot.waybills, ...company, ...time, id: `load-waybill-${serial}`,
          waybillNo: `LOAD-I-${serial}`, shipmentDate: date, status: 'PENDING', items: [item] });
        db.expenses.push({ ...shared, ...time, id: `load-expense-${serial}`, documentNo: `LOAD-G-${serial}`,
          expenseCategoryId: snapshot.expenses.expenseCategoryId, expenseCategoryName: snapshot.expenses.expenseCategoryName,
          title: `${name}gider ${serial}`, amount: subTotal, vatRate: 20, vatAmount: totalVat,
          totalAmount: grandTotal, paymentMethod: 'OTHER' });
      }
    }
    Object.assign(customer, { totalDebit: money(debitSum), totalCredit: money(creditSum),
      balance: money(debitSum - creditSum) });
  }
  const ending = counts(db);
  return Object.fromEntries(Object.entries(ending).map(([key, count]) => [key, count - startCounts[key]]));
}

function counts(db) {
  const keys = ['invoices', 'currentTransactions', 'stockMovements', 'cashTransactions',
    'bankTransactions', 'quotes', 'orders', 'waybills', 'expenses', 'workspaceTasks'];
  return Object.fromEntries(keys.map(key => [key, db[key]?.length || 0]));
}

function scenario(customers) {
  const reads = [
    ['Cari liste', '/api/v1/customers?limit=25'],
    ['Cari ekstre', customer => `/api/customers/${customer.id}/statement`],
    ['Fatura liste', '/api/v1/invoices?limit=25'],
    ['Panel özeti', '/api/dashboard/summary'],
    ['Stok liste', '/api/products'],
    ['Kasa hareketleri', '/api/cash/transactions?cashRegisterId=cash-1'],
    ['Banka hareketleri', '/api/banks/transactions?bankAccountId=bnk-1'],
    ['Teklif liste', '/api/v1/quotes?limit=25'],
    ['Sipariş liste', '/api/v1/orders?limit=25'],
    ['İrsaliye liste', '/api/v1/waybills?limit=25'],
    ['Gider liste', '/api/expenses'],
    ['Alacak yaşlandırma', '/api/v1/reports/customer-aging'],
    ['Stok değerleme', '/api/v1/reports/stock-valuation'],
    ['Gelen e-Fatura liste', '/api/v1/e-documents/incoming/list?limit=25'],
    ['POS hareketleri', '/api/v1/pos/transactions'],
  ];
  const write = (label, url, collection, makeBody) => ({ label, url, collection, makeBody });
  const line = amount => [{ productId: 'prd-1', quantity: 1, unitPrice: amount, vatRate: 20 }];
  const invoice = type => (customerId, amount, tag) => ({
    type, customerId, items: line(amount), warehouseId: 'wh-1', paymentType: 'OPEN_ACCOUNT', notes: tag,
  });
  const writes = [
    write('Alış faturası', '/api/invoices', 'invoices', invoice('PURCHASE')),
    write('Perakende satış', '/api/invoices', 'invoices', invoice('RETAIL_POS')),
    write('Kasa tahsilatı', '/api/cash/transaction', 'cashTransactions', (customerId, amount, description) =>
      ({ cashRegisterId: 'cash-1', type: 'COLLECTION', customerId, amount, description })),
    write('Banka tahsilatı', '/api/banks/transaction', 'bankTransactions', (customerId, amount, description) =>
      ({ bankAccountId: 'bnk-1', type: 'HAVALE_EFT_IN', customerId, amount, description })),
    write('Gider kaydı', '/api/expenses', 'expenses', (_customerId, amount, title) =>
      ({ expenseCategoryId: 'expcat-1', title, amount, vatRate: 20, paymentMethod: 'OTHER' })),
    write('Teklif kaydı', '/api/v1/quotes', 'quotes', (customerId, amount, notes) =>
      ({ customerId, items: line(amount), notes })),
    write('Sipariş kaydı', '/api/v1/orders', 'orders', (customerId, amount, notes) =>
      ({ customerId, items: line(amount), notes, warehouseId: 'wh-1' })),
    write('Alış irsaliyesi', '/api/v1/waybills', 'waybills', (customerId, amount, notes) =>
      ({ customerId, items: line(amount), notes, type: 'PURCHASE_DESPATCH', warehouseId: 'wh-1' })),
    write('Görev kaydı', '/api/v1/tasks', 'workspaceTasks', (_customerId, _amount, title) =>
      ({ title, assignedToUserId: 'usr-admin' })),
  ];
  let writeCount = 0;
  const readSpec = index => {
    const [label, url] = reads[index % reads.length];
    return { label, url: typeof url === 'function' ? url(customers[index % customers.length]) : url };
  };
  const writeSpec = index => {
    const operation = writes[index % writes.length];
    const tag = `${name}işlem ${++writeCount}`;
    const body = operation.makeBody(customers[(index * 29) % customers.length].id, 5 + index % 100, tag);
    return { ...operation, body, tag };
  };
  return { reads, writes, readSpec, writeSpec };
}

function summarize(results, elapsed) {
  const percentile = (values, fraction) => values.length ? Math.round(values[Math.ceil(values.length * fraction) - 1].ms) : null;
  const sorted = [...results].sort((a, b) => a.ms - b.ms);
  const writes = sorted.filter(row => row.write);
  const byOperation = {};
  for (const result of results) {
    const operation = byOperation[result.label] ??= { passed: 0, failed: 0 };
    if (result.ok) operation.passed++;
    else operation.failed++;
  }
  return {
    requests: results.length, writes: writes.length, failures: results.filter(row => !row.ok).length,
    seconds: +(elapsed / 1000).toFixed(2), requestsPerSecond: +(results.length * 1000 / elapsed).toFixed(1),
    successfulRequestsPerSecond: +(results.filter(row => row.ok).length * 1000 / elapsed).toFixed(1),
    p50Ms: percentile(sorted, .5), p95Ms: percentile(sorted, .95), p99Ms: percentile(sorted, .99),
    readP95Ms: percentile(sorted.filter(row => !row.write), .95), writeP95Ms: percentile(writes, .95),
    byOperation,
    errors: [...new Set(results.filter(row => !row.ok).map(row =>
      `${row.label} [${row.status}] ${row.response?.message || ''}`.trim()))],
  };
}

async function metrics(child) {
  assert.ok(child.connected, 'Test sunucusuyla bağlantı kesildi.');
  const reply = once(child, 'message', { signal: AbortSignal.timeout(300000) });
  child.send('metrics');
  return (await reply)[0];
}

async function benchmark(server, port, token, concurrency, specs) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
  const before = await metrics(server.child);
  const results = [];
  let next = 0;
  const started = performance.now();
  try {
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next < specs.length) {
        const spec = specs[next++];
        const result = await send(port, agent, spec, token, true);
        results.push({ ...result, collection: spec.collection, tag: spec.tag,
          response: result.ok ? undefined : result.response });
      }
    }));
    const elapsed = performance.now() - started;
    const after = await metrics(server.child);
    return {
      results,
      summary: { concurrency, ...summarize(results, elapsed),
        cpuCorePercent: Math.round(((after.cpu.user + after.cpu.system) - (before.cpu.user + before.cpu.system)) / elapsed / 10),
        rssEndMiB: Math.round(after.rss / 1048576) },
    };
  } finally {
    agent.destroy();
  }
}

function integrity(db, writes) {
  const duplicateIds = {};
  for (const key of Object.keys(counts(db))) {
    const ids = (db[key] || []).filter(row => row.tenantId === tenantId).map(row => row.id);
    duplicateIds[key] = ids.length - new Set(ids).size;
  }
  const writesByTag = new Map();
  for (const key of Object.keys(counts(db))) {
    for (const row of db[key] || []) {
      for (const tag of new Set([row.notes, row.description, row.title])) {
        if (typeof tag !== 'string' || !tag.startsWith(`${name}işlem `)) continue;
        const id = `${key}:${tag}`;
        writesByTag.set(id, (writesByTag.get(id) || 0) + 1);
      }
    }
  }
  const customerIds = new Set(db.customers.filter(row => row.title.startsWith(name)).map(row => row.id));
  const mismatchedBalance = db.customers.filter(row => {
    if (!customerIds.has(row.id)) return false;
    const balance = db.currentTransactions.filter(tx => tx.customerId === row.id)
      .reduce((sum, tx) => sum + (tx.debit || 0) - (tx.credit || 0), 0);
    return money(balance) !== row.balance;
  }).length;
  const amount = (rows, key, id) => money(rows.filter(row => row[key] === id)
    .reduce((sum, row) => sum + (row.direction === 'IN' ? 1 : -1) * row.amount, 0));
  const invoiceIds = new Set(db.invoices.map(row => row.id));
  const invoiceNumbers = db.invoices.filter(row => row.tenantId === tenantId).map(row => row.invoiceNo);
  const sales = db.invoices.filter(row => customerIds.has(row.customerId));
  const ledgerCount = new Map();
  for (const row of db.currentTransactions) {
    if (!['SALES_INVOICE', 'PURCHASE_INVOICE'].includes(row.documentType)) continue;
    ledgerCount.set(row.relatedInvoiceId, (ledgerCount.get(row.relatedInvoiceId) || 0) + 1);
  }
  return {
    syntheticCustomers: customerIds.size, syntheticInvoices: sales.length, duplicateIds,
    duplicateInvoiceNumbers: invoiceNumbers.length - new Set(invoiceNumbers).size,
    acknowledgedWrites: writes.filter(row => row.ok).length,
    acknowledgedMissingOrRepeated: writes.filter(row => row.ok && writesByTag.get(`${row.collection}:${row.tag}`) !== 1)
      .map(row => ({ label: row.label, count: writesByTag.get(`${row.collection}:${row.tag}`) || 0 })),
    failedButStored: writes.filter(row => !row.ok && writesByTag.has(`${row.collection}:${row.tag}`)).length,
    mismatchedCustomerBalances: mismatchedBalance,
    cashBalanceMatches: db.cashRegisters.find(row => row.id === 'cash-1').balance === amount(db.cashTransactions, 'cashRegisterId', 'cash-1'),
    bankBalanceMatches: db.bankAccounts.find(row => row.id === 'bnk-1').balance === amount(db.bankTransactions, 'bankAccountId', 'bnk-1'),
    stockBalanceMatches: db.products.find(row => row.id === 'prd-1').currentStock ===
      db.stockMovements.filter(row => row.productId === 'prd-1')
        .reduce((sum, row) => sum + (row.direction === 'IN' ? 1 : -1) * row.quantity, 0),
    invoicesWithoutExactlyOneLedgerEntry: sales.filter(row => ledgerCount.get(row.id) !== 1).length,
    danglingSyntheticInvoiceLinks: db.currentTransactions.filter(row => customerIds.has(row.customerId)
      && row.relatedInvoiceId && !invoiceIds.has(row.relatedInvoiceId)).length,
  };
}

async function main() {
  const workspaceFile = path.join(root, 'data', 'database.json');
  const fingerprint = async () => {
    try {
      return createHash('sha256').update(await fs.readFile(workspaceFile)).digest('hex');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const workspaceBefore = await fingerprint();
  const tempRoot = await fs.realpath(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(tempRoot, 'isbey-load-'));
  const database = path.join(directory, 'database.json');
  const marker = path.join(directory, 'owner');
  const owner = randomBytes(16).toString('hex');
  await fs.writeFile(marker, owner);
  const readDatabase = async () => JSON.parse(await fs.readFile(database, 'utf8'));
  const report = {
    runAt: new Date().toISOString(),
    host: { platform: os.platform(), cpu: os.cpus()[0].model, logicalCpus: os.cpus().length,
      ramGiB: +(os.totalmem() / 1073741824).toFixed(1) },
    historyPeriod: [dateAt(0), dateAt(364)], stages: [],
    workload: { tenantCount: 1, authenticatedIdentities: 1, requestTimeoutSeconds: 20,
      mixedWriteShare: 0.1, host: address },
  };
  let server;
  const setupAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const { initialDatabaseState } = await import('../server/db/seed.ts');
    const { adminStoredHash } = await import('../server/tests/fixtures/e2eCredentials.ts');
    const { migrateMemberships } = await import('../server/security/memberships.ts');
    const seed = structuredClone(initialDatabaseState);
    seed.users.find(row => row.username === 'admin').passwordHash = adminStoredHash;
    migrateMemberships(seed);
    await fs.writeFile(database, JSON.stringify(seed));
    const port = process.argv.includes('--unix-socket') ? path.join(directory, 'api.sock') : await localPort();
    report.workload.transport = typeof port === 'string' ? 'unix-socket' : 'loopback-tcp';
    server = startServer(directory, port);
    const token = await login(server, port, setupAgent);
    const started = performance.now();
    const registrations = [];
    for (let index = 1; index <= customerCount; index++) {
      const result = await send(port, setupAgent, { label: 'Cari kart kaydı', url: '/api/customers', body: {
        title: `${name}${String(index).padStart(4, '0')}`, phone: '0000000000', type: 'CUSTOMER',
        email: `customer-${index}@example.invalid`, currency: 'TRY',
      } }, token, true);
      assert.ok(result.ok && result.response?.customer?.id, `Registration ${index}: ${result.status} ${result.response?.message}`);
      registrations.push({ ...result, response: undefined });
      if (index % 250 === 0) console.log(`Cari kart: ${index}/${customerCount}`);
    }
    report.registrations = summarize(registrations, performance.now() - started);
    await stopServer(server);
    if (typeof port === 'string') await fs.rm(port, { force: true });
    const fixture = await readDatabase();
    const customers = fixture.customers.filter(row => row.title.startsWith(name));
    assert.equal(customers.length, customerCount);
    assert.equal(new Set(customers.map(row => row.id)).size, customerCount);
    report.history = seedHistory(fixture, customers);
    await fs.writeFile(database, JSON.stringify(fixture, null, 2));
    report.databaseMiB = +((await fs.stat(database)).size / 1048576).toFixed(1);
    console.log(`Geçmiş hazır: ${report.history.invoices} fatura, ${report.databaseMiB} MiB`);

    server = startServer(directory, port);
    const activeToken = await login(server, port, setupAgent);
    const workload = scenario(customers);
    const attemptedWrites = [];
    async function run(mode, concurrency, specs) {
      const { results, summary } = await benchmark(server, port, activeToken, concurrency, specs);
      attemptedWrites.push(...results.filter(row => row.write));
      report.stages.push({ mode, ...summary });
      console.log(JSON.stringify({ mode, ...summary, byOperation: undefined }));
    }
    await run('smoke', 1, [
      ...workload.reads.map((_, index) => workload.readSpec(index)),
      ...workload.writes.map((_, index) => workload.writeSpec(index)),
    ]);
    for (const concurrency of [1, 5, 10, 25, 50, 100]) {
      const specs = Array.from({ length: Math.max(90, concurrency * 2) }, (_, index) =>
        index % 10 === 0 ? workload.writeSpec(index / 10) : workload.readSpec(index + concurrency));
      await run('mixed', concurrency, specs);
    }
    for (const concurrency of [5, 10, 25]) {
      await run('write burst', concurrency, Array.from({ length: concurrency }, (_, index) => workload.writeSpec(index)));
    }
    for (const concurrency of [100, 250, 500, 1000]) {
      await run('read burst', concurrency, Array.from({ length: concurrency }, (_, index) => workload.readSpec(index)));
    }
    await stopServer(server);
    report.integrity = integrity(await readDatabase(), attemptedWrites);
    console.log(JSON.stringify(report.integrity));
  } finally {
    setupAgent.destroy();
    await stopServer(server);
    assert.equal(path.dirname(await fs.realpath(directory)), tempRoot);
    assert.equal(await fs.readFile(marker, 'utf8'), owner);
    await fs.rm(directory, { recursive: true, maxRetries: 5, retryDelay: 100 });
    report.testDirectoryRemoved = await fs.stat(directory).then(() => false, error => {
      if (error.code === 'ENOENT') return true;
      throw error;
    });
    const workspaceAfter = await fingerprint();
    report.workspaceDatabaseUnchanged = workspaceBefore === null && workspaceAfter === null
      ? null : workspaceBefore === workspaceAfter;
    const output = path.join(root, '.verify-tmp', 'load-test-results.json');
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ output, testDirectoryRemoved: report.testDirectoryRemoved,
      workspaceDatabaseUnchanged: report.workspaceDatabaseUnchanged }));
  }
}

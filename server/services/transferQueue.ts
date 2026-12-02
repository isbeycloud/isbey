import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getDatabasePath } from '../config/environment';
import type { TransferItem, TransferJob, TransferJobInput } from '../../src/types/transferJob';
import type { IncomingTransferResult } from '../../src/types/invoiceTransfer';
import type { AuditStreamEntry } from '../../src/types/auditStream';

type Job = { id: string; tenant: string; actor: string; name: string; direction: TransferJob['direction']; payload: string; created: number; updated: number };
type Claim = Job & { item: string; position: number; failures: number };
const leaseMs = 120000;
const delays = [5000, 20000];
export class TransferQueueError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class TransferQueue {
  private readonly db: DatabaseSync;
  private readonly owner = randomUUID();
  constructor(file = getDatabasePath() + '.transfer-jobs.sqlite') {
    if (file !== ':memory:') {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      closeSync(openSync(file, 'a', 0o600));
    }
    this.db = new DatabaseSync(file);
    this.db.function('fold_tr', { deterministic: true }, value => String(value).toLocaleLowerCase('tr'));
    this.db.exec(`
      PRAGMA busy_timeout=250; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, name TEXT NOT NULL,
        direction TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS jobs_scope ON jobs (tenant, actor, created);
      CREATE TABLE IF NOT EXISTS items (
        job TEXT NOT NULL REFERENCES jobs(id), position INTEGER NOT NULL, item TEXT NOT NULL,
        available INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0,
        result TEXT, holder TEXT, until INTEGER,
        PRIMARY KEY (job, position)
      );
      CREATE INDEX IF NOT EXISTS items_pending ON items (available, until) WHERE result IS NULL;
      CREATE TABLE IF NOT EXISTS operations (
        tenant TEXT NOT NULL, id TEXT PRIMARY KEY, actor TEXT NOT NULL, name TEXT NOT NULL,
        action TEXT NOT NULL, module TEXT NOT NULL, summary TEXT NOT NULL, time TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS operation_scope ON operations (tenant, time);
      CREATE INDEX IF NOT EXISTS operation_kinds ON operations (tenant, action, module);
    `);
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  enqueue(tenant: string, actor: string, name: string, input: TransferJobInput, now = Date.now()) {
    return this.transaction(() => {
      const payload = JSON.stringify(input.items);
      const existing = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(input.requestId) as Job | undefined;
      if (existing) {
        if (existing.tenant !== tenant || existing.actor !== actor || existing.direction !== input.direction || existing.payload !== payload) {
          throw new TransferQueueError(409, 'Bu işlem kimliği kullanılmış. Seçimi yeniden onaylayın.');
        }
        return this.snapshot(existing, now);
      }
      const pending = this.db.prepare('SELECT count(*) AS n FROM items WHERE result IS NULL').get().n as number;
      const scoped = this.db.prepare('SELECT count(*) AS n FROM items i JOIN jobs j ON j.id=i.job WHERE i.result IS NULL AND j.tenant=?').get(tenant).n as number;
      if (pending + input.items.length > 1000 || scoped + input.items.length > 120) {
        throw new TransferQueueError(429, 'İş kuyruğu dolu. Mevcut işlemler tamamlanınca yeniden deneyin.');
      }
      this.db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)').run(input.requestId, tenant, actor, name, input.direction, payload, now, now);
      const item = this.db.prepare('INSERT INTO items (job,position,item,available) VALUES (?,?,?,?)');
      input.items.forEach((value, index) => item.run(input.requestId, index, JSON.stringify(value), now));
      return this.snapshot({ id: input.requestId, tenant, actor, name, direction: input.direction, payload, created: now, updated: now }, now);
    });
  }

  list(tenant: string, actor?: string, now = Date.now(), limit = 30) {
    const rows = (actor
      ? this.db.prepare(`SELECT * FROM jobs WHERE tenant=? AND actor=? ORDER BY created DESC LIMIT ?`).all(tenant, actor, limit)
      : this.db.prepare(`SELECT * FROM jobs WHERE tenant=? ORDER BY created DESC LIMIT ?`).all(tenant, limit)) as unknown as Job[];
    return rows.map(row => this.snapshot(row, now));
  }

  find(tenant: string, actor: string, id: string, now = Date.now()) {
    const job = this.db.prepare('SELECT * FROM jobs WHERE tenant=? AND actor=? AND id=?').get(tenant, actor, id) as Job | undefined;
    return job ? this.snapshot(job, now) : null;
  }

  audit(tenant: string) {
    return this.db.prepare(`
      SELECT j.id, j.actor, j.name, j.direction, j.created, j.updated,
        count(*) AS total, count(i.result) AS processed,
        sum(CASE WHEN json_extract(i.result, '$.outcome')='review' THEN 1 ELSE 0 END) AS review
      FROM jobs j JOIN items i ON i.job=j.id
      WHERE j.tenant=? GROUP BY j.id ORDER BY j.created DESC
    `).all(tenant) as unknown as (Pick<Job, 'id' | 'actor' | 'name' | 'direction' | 'created' | 'updated'>
      & { total: number; processed: number; review: number })[];
  }

  recordOperation(tenant: string, entry: AuditStreamEntry) {
    this.db.prepare('INSERT INTO operations VALUES (?,?,?,?,?,?,?,?)')
      .run(tenant, entry.id, entry.userId, entry.userName, entry.action, entry.module, entry.summary, entry.time);
  }

  operations(tenant: string, filters: { user: string; action: string; module: string; from?: string; to?: string }, offset: number, limit: number) {
    const conditions = ['tenant=?', 'time>=?', 'time<?'];
    const values = [tenant, filters.from || '', filters.to || '\uFFFF'];
    if (filters.user) { conditions.push("instr(fold_tr(actor || ' ' || name), ?) > 0"); values.push(filters.user); }
    if (filters.action) { conditions.push('action=?'); values.push(filters.action); }
    if (filters.module) { conditions.push('module=?'); values.push(filters.module); }
    const where = conditions.join(' AND ');
    const count = Number(this.db.prepare(`SELECT count(*) AS count FROM operations WHERE ${where}`).get(...values).count);
    const rows = this.db.prepare(`SELECT id, actor AS userId, name AS userName, action, module, summary, time
      FROM operations WHERE ${where} ORDER BY time DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...values, limit, offset) as unknown as AuditStreamEntry[];
    return { count, rows };
  }

  operationKinds(tenant: string) {
    return this.db.prepare('SELECT DISTINCT action,module FROM operations WHERE tenant=?').all(tenant) as { action: string; module: string }[];
  }

  private snapshot(job: Job, now: number): TransferJob {
    const rows = this.db.prepare('SELECT result, holder, until, available FROM items WHERE job=? ORDER BY position').all(job.id);
    const results = rows.flatMap(row => row.result ? [JSON.parse(String(row.result)) as IncomingTransferResult] : []);
    const status = rows.length === results.length ? 'completed'
      : rows.some(row => !row.result && row.holder && Number(row.until) > now) ? 'running'
      : rows.some(row => !row.result && Number(row.available) <= now) ? 'queued' : 'waiting';
    return { id: job.id, direction: job.direction, actorId: job.actor, actorName: job.name, status,
      createdAt: new Date(job.created).toISOString(), updatedAt: new Date(job.updated).toISOString(),
      total: rows.length, processed: results.length, needsReview: results.filter(row => row.outcome === 'review').length, results };
  }

  claim(now = Date.now()): Claim | undefined {
    return this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM items WHERE result IS NULL AND until>? LIMIT 1').get(now)) return;
      const row = this.db.prepare(`
        SELECT j.*, i.item, i.position, i.failures FROM items i JOIN jobs j ON j.id=i.job
        WHERE i.result IS NULL AND i.available<=? ORDER BY j.created, j.id, i.position LIMIT 1
      `).get(now) as Claim | undefined;
      if (!row) return;
      this.db.prepare('UPDATE items SET holder=?, until=? WHERE job=? AND position=?').run(this.owner, now + leaseMs, row.id, row.position);
      return row;
    });
  }

  heartbeat(claim: Claim, now = Date.now()) {
    return this.db.prepare('UPDATE items SET until=? WHERE job=? AND position=? AND holder=? AND until>?')
      .run(now + leaseMs, claim.id, claim.position, this.owner, now).changes === 1;
  }

  finish(claim: Claim, result: IncomingTransferResult, retry = false, now = Date.now()) {
    return this.transaction(() => {
      const delay = retry ? delays[claim.failures] : undefined;
      const changed = this.db.prepare(`
        UPDATE items SET result=?, available=?, failures=?, holder=NULL, until=NULL
        WHERE job=? AND position=? AND holder=?
      `).run(delay ? null : JSON.stringify(result), now + (delay || 0), claim.failures + Number(retry), claim.id, claim.position, this.owner);
      if (changed.changes) this.db.prepare('UPDATE jobs SET updated=? WHERE id=?').run(now, claim.id);
    });
  }
  close() { this.db.close(); }
}

let queue: TransferQueue | undefined;
export const getTransferQueue = () => queue ??= new TransferQueue();
export const claimItem = (claim: Claim) => JSON.parse(claim.item) as TransferItem;

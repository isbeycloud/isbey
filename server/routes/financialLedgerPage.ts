import type { Request, Response } from 'express';
import type { BankTransaction, CashTransaction } from '../db/schema';

const sortable = new Set(['date', 'documentNo', 'cashRegisterName', 'bankAccountName', 'type', 'customerTitle', 'description', 'amount']);

export function respondWithLedger<T extends BankTransaction | CashTransaction>(req: Request, res: Response, list: T[]) {
  const { page, limit, search, sort, order } = req.query;
  if (page === undefined && limit === undefined && sort === undefined && search === undefined) {
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return res.json({ success: true, transactions: list });
  }
  const pageNumber = Number(page ?? '1');
  const size = Number(limit ?? '25');
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 1000000
    || !Number.isInteger(size) || size < 1 || size > 100
    || (search !== undefined && (typeof search !== 'string' || search.length > 120))
    || (sort !== undefined && (typeof sort !== 'string' || !sortable.has(sort)))
    || (order !== undefined && order !== 'asc' && order !== 'desc')) {
    return res.status(400).json({ success: false, message: 'Geçerli hareket filtreleri ve sayfa numarası seçin.' });
  }
  const query = String(search || '').trim().toLocaleLowerCase('tr');
  if (query) list = list.filter(row =>
    Object.values(row).some(value => value != null && String(value).toLocaleLowerCase('tr').includes(query)));
  const column = String(sort || 'date') as keyof T;
  const direction = order === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const left = a[column], right = b[column];
    if (left == null) return right == null ? a.id.localeCompare(b.id) : 1;
    if (right == null) return -1;
    const diff = typeof left === 'number' && typeof right === 'number' ? left - right
      : column === 'date' ? String(left).localeCompare(String(right)) : String(left).localeCompare(String(right), 'tr');
    return direction * diff || a.id.localeCompare(b.id);
  });
  const offset = (pageNumber - 1) * size;
  if (req.query.export === '1') return res.json({ success: true, transactions: list });
  return res.json({ success: true, transactions: list.slice(offset, offset + size),
    pagination: { page: pageNumber, limit: size, total: list.length, totalPages: Math.max(1, Math.ceil(list.length / size)) },
    totals: { amount: list.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) } });
}

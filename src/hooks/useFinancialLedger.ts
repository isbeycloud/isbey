import { useEffect, useState } from 'react';
import type { GridQuery } from '../components/common/DataGrid';
import type { LedgerPageInfo } from '../services/api';

type Page<T> = { transactions: T[] } & LedgerPageInfo;
type Loader<T> = (filters: Record<string, string | number | undefined>) => Promise<Page<T>>;
export const financePageSize = 25;
export type LedgerMovement = 'COLLECTION' | 'PAYMENT';

export function useFinancialLedger<T>(load: Loader<T>, accountField: string, account: string, refreshKey: number, movement?: LedgerMovement) {
  const [query, setQuery] = useState<GridQuery>({ page: 1, search: '', sort: 'date', order: 'desc' });
  const [dates, setDates] = useState({ startDate: '', endDate: '' });
  const [result, setResult] = useState<Page<T>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { page, search, sort, order } = query;
  const { startDate, endDate } = dates;
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    if (startDate && endDate && startDate > endDate) {
      setResult(undefined); setError('Başlangıç tarihi bitiş tarihinden ileri olamaz.'); setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      load({ [accountField]: account, movement, page, limit: financePageSize, search, sort, order, startDate, endDate })
        .then(value => {
          if (!active) return;
          const last = value.pagination?.totalPages ?? 1;
          if (page > last) setQuery(previous => ({ ...previous, page: last }));
          else setResult(value);
        }).catch(error => {
          if (active) { setError(error.message || 'Hareketler alınamadı.'); setResult(undefined); }
        }).finally(() => { if (active) setLoading(false); });
    }, search ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [load, accountField, account, movement, page, search, sort, order, startDate, endDate, refreshKey, retry]);
  return {
    rows: result?.transactions || [], error, loading, dates,
    retry: () => setRetry(value => value + 1),
    firstPage: () => setQuery(value => ({ ...value, page: 1 })),
    setDate: (name: keyof typeof dates, value: string) => {
      setDates(previous => ({ ...previous, [name]: value }));
      setQuery(previous => ({ ...previous, page: 1 }));
    },
    remote: {
      query, onChange: setQuery,
      total: result?.pagination?.total ?? result?.transactions.length ?? 0,
      totals: result?.totals,
      exportRows: async () => (await load({ [accountField]: account, movement, page: 1, search, sort, order, startDate, endDate, export: '1' })).transactions,
    },
  };
}

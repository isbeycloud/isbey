import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError } from '../../services/api';
import {
  forgetInterruptedFinancialWrite, hasActiveFinancialWrite, readInterruptedFinancialWrites, subscribeFinancialNavigation,
  type FinancialAction, type InterruptedFinancialWrite,
} from '../../utils/financialNavigation';
import { workspaceKey } from '../../utils/workspaceMemory';

const labels: Record<FinancialAction, string> = {
  invoice: 'Fatura',
  retail: 'Hızlı satış',
  collection: 'Tahsilat',
  payment: 'Ödeme',
  cash: 'Kasa hareketi',
  bank: 'Banka hareketi',
  'customer-voucher': 'Cari fiş',
};
type Notice = { record: InterruptedFinancialWrite; status: 'checking' | 'confirmed' | 'unverified'; text: string };

export function FinancialNavigationNotice() {
  const { user, activeTenant } = useAuth();
  const scope = workspaceKey(user?.id, activeTenant?.id);
  const active = useSyncExternalStore(subscribeFinancialNavigation, hasActiveFinancialWrite, () => false);
  return <>
    {active && <p className="financial-navigation-notice" role="status">Fatura veya ödeme işlemi sürüyor. Lütfen sekmeyi açık tutun.</p>}
    {scope && <InterruptedFinancialWrites key={scope} scope={scope} />}
  </>;
}

function InterruptedFinancialWrites({ scope }: { scope: string }) {
  const { triggerRefresh } = useApp();
  const refresh = useRef(triggerRefresh);
  refresh.current = triggerRefresh;
  const [entries, setEntries] = useState<Notice[]>(() => readInterruptedFinancialWrites(scope).map(record =>
    ({ record, status: 'checking', text: 'Yenileme öncesindeki kayıt kontrol ediliyor…' })));
  const controller = useRef<AbortController | undefined>(undefined);

  const update = (record: InterruptedFinancialWrite, status: Notice['status'], text: string) =>
    setEntries(entries => entries.map(entry => entry.record.key === record.key ? { ...entry, status, text } : entry));

  const check = async (record: InterruptedFinancialWrite, signal: AbortSignal, attempts: number) => {
    update(record, 'checking', 'Kayıt durumu kontrol ediliyor…');
    for (let attempt = 0; attempt < attempts && !signal.aborted; attempt++) {
      try {
        const resource = await api.checkInterruptedFinancialOperation(scope, record, signal);
        if (signal.aborted) return;
        const number = resource && 'invoiceNo' in resource ? resource.invoiceNo : '';
        update(record, 'confirmed', number ? `${number} numaralı kayıt doğrulandı.` : 'Kayıt tamamlandı.');
        refresh.current();
        return;
      } catch (error) {
        if (signal.aborted) return;
        const missing = error instanceof ApiError && error.status === 404;
        if (missing && attempt + 1 < attempts) {
          await new Promise(resolve => setTimeout(resolve, 900));
          continue;
        }
        update(record, 'unverified', missing ? 'Sunucuda henüz doğrulanmış kayıt bulunamadı.' : 'Kayıt durumu alınamadı. Yeniden kontrol edebilirsiniz.');
        return;
      }
    }
  };

  useEffect(() => {
    const pending = new AbortController();
    controller.current = pending;
    for (const record of readInterruptedFinancialWrites(scope)) void check(record, pending.signal, 3);
    return () => pending.abort();
  }, [scope]);

  if (!entries.length) return null;
  return (
    <section className="financial-navigation-notice" aria-label="Yenileme öncesindeki işlemler">
      {entries.map(({ record, status, text }) => <div className="financial-navigation-row" key={record.key}>
        <p role="status"><strong>{labels[record.action]}</strong> · {text}</p>
        {status === 'unverified' && <button type="button" className="btn btn-secondary btn-sm"
          onClick={() => { if (controller.current) void check(record, controller.current.signal, 1); }}>Yeniden kontrol et</button>}
        {status !== 'checking' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
          forgetInterruptedFinancialWrite(scope, record.key);
          setEntries(entries => entries.filter(entry => entry.record.key !== record.key));
        }}>{status === 'confirmed' ? 'Kapat' : 'İzlemeyi kapat'}</button>}
      </div>)}
    </section>
  );
}

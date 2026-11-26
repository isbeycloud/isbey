import { useState } from 'react';
import { ApiError, FinancialStatusUncertainError } from '../../services/api';
import type { FinancialResource } from '../../services/api';

export function FinancialRecoveryButton({ pending, confirmed }: { pending: FinancialStatusUncertainError; confirmed: (row: FinancialResource) => void }) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  return <div>
    <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={async () => {
      setLoading(true); setMessage('');
      try { confirmed(await pending.check()); }
      catch (error) {
        setMessage(error instanceof ApiError && error.status === 404
          ? 'Henüz kayıt bulunamadı. Aynı formu yeniden gönderebilirsiniz.'
          : error instanceof Error ? error.message : 'Kayıt durumu alınamadı.');
      } finally { setLoading(false); }
    }}>{loading ? 'Kontrol ediliyor…' : 'Kayıt durumunu kontrol et'}</button>
    {message && <p role="status">{message}</p>}
  </div>;
}

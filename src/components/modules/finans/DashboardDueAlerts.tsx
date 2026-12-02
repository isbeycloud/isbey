import { useEffect, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { api, ApiError } from '../../../services/api';
import type { DueAlertFilters, DueAlertGroup, DueAlertTotals } from '../../../types/dueAlerts';
import { DueAlertsDialog } from './DueAlertsDialog';
import './DueAlertsDialog.css';

const cards: { id: DueAlertGroup; label: string; filters: DueAlertFilters }[] = [
  { id: 'overdueCollections', label: 'Geciken alacaklar', filters: { state: 'overdue', direction: 'collection', kind: 'invoice' } },
  { id: 'upcomingPayments', label: 'Önümüzdeki 7 günde ödenecekler', filters: { state: 'soon', direction: 'payment' } },
  { id: 'upcomingInstruments', label: 'Yaklaşan çek ve senetler', filters: { state: 'soon', kind: 'instrument' } },
];

export function DashboardDueAlerts() {
  const { activeTenantId, refreshKey } = useApp();
  const { user, canAccessModule } = useAuth();
  const allowed = ['ceksenet', 'faturalar', 'alis', 'satis'].some(canAccessModule);
  const identity = JSON.stringify([activeTenantId, user?.id]);
  const [result, setResult] = useState<{ identity: string; groups?: DueAlertTotals; error?: boolean }>();
  const [selected, setSelected] = useState<{ identity: string; id: DueAlertGroup }>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!activeTenantId || !allowed) return;
    const controller = new AbortController();
    api.getDueAlerts({ summary: 1 }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ identity, groups: data.groups }); })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ identity, error: !(error instanceof ApiError && error.status === 403) });
      });
    return () => controller.abort();
  }, [activeTenantId, allowed, identity, refreshKey, retry]);

  if (!allowed || result?.identity !== identity) return null;
  if (result.error) return <p role="status">Vade özeti alınamadı. <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetry(value => value + 1)}>Tekrar dene</button></p>;
  const groups = result.groups;
  if (!groups) return null;
  const current = selected?.identity === identity ? cards.find(card => card.id === selected.id) : undefined;

  return <section aria-label="Ödeme ve tahsilat vadeleri" className="dashboard-due-alerts">
    {cards.map(({ id, label }) => <button className="dashboard-due-card" type="button" key={id} onClick={() => setSelected({ identity, id })}>
      <span>{label}</span>
      <strong>{groups[id].count} belge</strong>
      {Object.entries(groups[id].amounts).sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) =>
        <span key={currency}>{amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currency}</span>)}
    </button>)}
    {current && <DueAlertsDialog key={`${identity}-${current.id}`} close={() => setSelected(undefined)} refreshKey={refreshKey} initialFilters={current.filters} />}
  </section>;
}

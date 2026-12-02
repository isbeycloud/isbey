import { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';
import type { CompanyHizliIntegration } from '../../../types';
import { HizliWsConnectionForm } from '../hizlibilisim/HizliWsConnectionForm';

export function HizliTenantConnectionSettings({ onSaved }: { onSaved?: () => void }) {
  const { activeTenant, user } = useAuth();
  const canUpdate = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' ||
    !!user?.permissionCodes?.some(code => ['*', 'company.*', 'company.update'].includes(code));
  const [integration, setIntegration] = useState<CompanyHizliIntegration>();
  const [error, setError] = useState('');
  const tenantId = activeTenant?.id;

  useEffect(() => {
    if (!canUpdate || !tenantId) return;
    const controller = new AbortController();
    api.getTenantHizliConnection(controller.signal)
      .then(result => { if (!controller.signal.aborted) { setIntegration(result.hizliIntegration); setError(''); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [canUpdate, tenantId]);

  if (!canUpdate || !tenantId) return null;
  if (error) return <p role="alert">{error}</p>;
  if (!integration || integration.companyId !== tenantId) return <p role="status">Hızlı Bilişim ayarları yükleniyor…</p>;
  if (!integration.poolMatched && !integration.environment) {
    return <p>Portal bilgilerini kaydetmek için yöneticinizden firmanızın Hızlı Bilişim havuz eşleşmesini yapmasını isteyin.</p>;
  }
  return <HizliWsConnectionForm key={tenantId} integration={integration} taxNumber={activeTenant?.taxNumber}
    onSaved={next => { setIntegration(next); onSaved?.(); }} />;
}

import { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';
import type { CompanyHizliIntegration } from '../../../types';
import { HIZLI_CONNECTION_SAVED } from '../../../utils/hizliConnectionEvents';
import { Modal } from '../../common/Modal';
import { HizliWsConnectionForm } from './HizliWsConnectionForm';

/** Imported company settings are ready; only the customer's missing secret is requested. */
export function HizliConnectionReminder() {
  const { activeTenant, user } = useAuth();
  const tenantId = activeTenant?.id;
  const canUpdate = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' ||
    !!user?.permissionCodes?.some(code => ['*', 'company.*', 'company.update'].includes(code));
  const [integration, setIntegration] = useState<CompanyHizliIntegration>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setIntegration(undefined);
    setOpen(false);
    if (!tenantId || !canUpdate) return;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      api.getTenantHizliConnection(controller.signal).then(result => {
        if (!controller.signal.aborted && result.hizliIntegration.companyId === tenantId) {
          setIntegration(result.hizliIntegration);
        }
      }).catch(() => {
        // Connection errors are shown by the settings screen. Never infer a missing password.
      });
    };
    const saved = (event: Event) => {
      if ((event as CustomEvent<{ companyId: string }>).detail?.companyId === tenantId) load();
    };
    load();
    window.addEventListener(HIZLI_CONNECTION_SAVED, saved);
    return () => {
      request?.abort();
      window.removeEventListener(HIZLI_CONNECTION_SAVED, saved);
    };
  }, [tenantId, canUpdate]);

  if (!canUpdate || !integration || integration.companyId !== tenantId ||
      !integration.poolMatched || integration.webServiceConfigured) return null;

  return <>
    <section aria-label="Hızlı Bilişim bağlantısını tamamlayın" role="region"
      style={{ padding: '10px 16px', borderBottom: '1px solid var(--border-color)', flexShrink: 0 }}>
      <strong>Hızlı Bilişim portal giriş bilgilerinizi girin.</strong>
      <p style={{ margin: '4px 0 8px' }}>
        Firma bilgileriniz aktarıldı. Fatura ve irsaliye bağlantısı için portal kullanıcı adınız ve şifreniz gerekli.
      </p>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Portal Bilgilerini Gir</button>
    </section>
    <Modal isOpen={open} onClose={() => setOpen(false)} title="Hızlı Bilişim Bağlantısını Tamamla">
      {open && <HizliWsConnectionForm key={tenantId} integration={integration} taxNumber={activeTenant?.taxNumber}
        onSaved={next => { setIntegration(next); setOpen(false); }} />}
    </Modal>
  </>;
}

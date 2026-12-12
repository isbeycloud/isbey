import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../../../services/api';
import type { CompanyHizliIntegration, HizliWsConnectionInput } from '../../../types';
import { notifyHizliConnectionSaved } from '../../../utils/hizliConnectionEvents';

interface Props {
  integration: CompanyHizliIntegration;
  taxNumber?: string;
  management?: boolean;
  onSaved?: (integration: CompanyHizliIntegration) => void;
}

export function HizliWsConnectionForm({ integration, taxNumber, management, onSaved }: Props) {
  const [username, setUsername] = useState(integration.webServiceUsername || taxNumber || '');
  const [password, setPassword] = useState('');
  const [environment, setEnvironment] = useState<HizliWsConnectionInput['environment']>(integration.environment || 'TEST');
  const [state, setState] = useState<{ pending?: boolean; error?: string; success?: string }>({});
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ pending: true });
    try {
      const input = { username, password, environment };
      const result = management
        ? await api.saveCompanyHizliConnection(integration.companyId, input, controller.signal)
        : await api.saveTenantHizliConnection(input, controller.signal);
      if (controller.signal.aborted) return;
      setPassword('');
      setUsername(result.hizliIntegration.webServiceUsername || username);
      setState({ success: result.message });
      notifyHizliConnectionSaved(result.hizliIntegration.companyId);
      onSaved?.(result.hizliIntegration);
    } catch (error) {
      if (!controller.signal.aborted) setState({ error: error instanceof Error ? error.message : 'Bağlantı doğrulanamadı.' });
    } finally {
      request.current = null;
    }
  };

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Hızlı Bilişim Portal Bağlantısı">
      <fieldset className="card-panel" disabled={state.pending}
        style={{ display: 'grid', gap: 10, padding: 14, margin: 0, minWidth: 0 }}>
        <legend style={{ fontWeight: 700 }}>Hızlı Bilişim Portal Bağlantısı</legend>
        <p className="text-muted" style={{ margin: 0 }}>
          Firmanın Hızlı Bilişim portalında kullandığı hesap bilgilerini girin. Aynı bilgiler fatura ve irsaliye web servisinde kullanılır.
        </p>
        {integration.secretKeyConfigured === false && <p role="note" style={{ margin: 0 }}>
          Sunucu entegrasyon anahtarı eksik. Bağlantıyı doğrulamak için platform yöneticisinin anahtarı tanımlaması gerekir.
        </p>}
        <label>Bağlantı ortamı
          <select className="form-input" value={environment}
            onChange={event => setEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'TEST')}>
            <option value="TEST">Test</option>
            <option value="PRODUCTION" disabled={integration.productionAllowed === false}>Canlı</option>
          </select>
        </label>
        <label>Hızlı Bilişim portal kullanıcı adı
          <input className="form-input" autoComplete="off" spellCheck={false} required maxLength={128}
            value={username} onChange={event => setUsername(event.target.value)} />
        </label>
        <label>Hızlı Bilişim portal şifresi
          <input className="form-input" type="password" autoComplete="new-password" required maxLength={512}
            placeholder={integration.webServiceConfigured ? 'Yeni veya güncel portal şifresi' : undefined}
            value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        {state.error && <p role="alert" style={{ margin: 0, color: 'var(--danger-text)' }}>{state.error}</p>}
        {state.success && <p role="status" style={{ margin: 0 }}>{state.success}</p>}
        <div><button className="btn btn-primary" type="submit" disabled={state.pending || !username.trim() || !password.trim()}>
          {state.pending ? 'Bağlantı doğrulanıyor…' : 'Bağlantıyı Doğrula ve Kaydet'}
        </button></div>
      </fieldset>
    </form>
  );
}

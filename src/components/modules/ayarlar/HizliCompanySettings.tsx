import { useEffect, useState } from 'react';
import { HizliTenantConnectionSettings } from './HizliTenantConnectionSettings';
import { api } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';

const emptyForm = {
  environment: 'TEST' as 'TEST' | 'PRODUCTION',
  apiKey: '', senderAliasGB: '', senderAliasPK: '',
};
const fields = [
  { name: 'apiKey', label: 'API anahtarı', saved: 'apiKeyEncrypted' },
  { name: 'senderAliasGB', label: 'Gönderici birim etiketi (GB)' },
  { name: 'senderAliasPK', label: 'Gelen posta kutusu etiketi (PK)' },
] as const;

export function HizliCompanySettings() {
  const { user, activeTenant } = useAuth();
  const canUpdate = user?.role === 'SUPER_ADMIN' ||
    !!user?.permissionCodes?.some(code => ['*', 'company.*', 'company.update'].includes(code));
  const [form, setForm] = useState(emptyForm);
  const [connectionRefresh, setConnectionRefresh] = useState(0);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof api.getTenantHizliSettings>>>();
  const [busy, setBusy] = useState<'save' | 'sync'>();
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    api.getTenantHizliSettings(controller.signal).then(response => {
      if (controller.signal.aborted) return;
      setSaved(response);
      const { environment, senderAliasGB, senderAliasPK } = response.settings;
      setForm({ ...emptyForm, environment, senderAliasGB: senderAliasGB || '', senderAliasPK: senderAliasPK || '' });
    }).catch(error => {
      if (!controller.signal.aborted) setMessage({ text: error.message, error: true });
    });
    return () => controller.abort();
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !saved || !canUpdate) return;
    setBusy('save');
    setMessage(undefined);
    try {
      const result = await api.saveTenantHizliSettings({
        ...form,
        ...(saved.configured ? {} : { senderIdentifier: activeTenant?.taxNumber, senderTitle: activeTenant?.name }),
      });
      setMessage({ text: result.message });
      setForm(current => ({ ...current, apiKey: '' }));
      setSaved(await api.getTenantHizliSettings());
      setConnectionRefresh(current => current + 1);
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setBusy(undefined);
    }
  };

  const sync = async () => {
    if (busy || !saved || !canUpdate) return;
    setBusy('sync');
    setMessage(undefined);
    try {
      const result = await api.syncTenantHizliPortfolio();
      const latest = await api.getTenantHizliSettings();
      setForm(current => ({ ...current,
        senderAliasGB: current.senderAliasGB === (saved.settings.senderAliasGB || '') ? latest.settings.senderAliasGB || '' : current.senderAliasGB,
        senderAliasPK: current.senderAliasPK === (saved.settings.senderAliasPK || '') ? latest.settings.senderAliasPK || '' : current.senderAliasPK,
      }));
      setSaved(latest);
      setConnectionRefresh(current => current + 1);
      setMessage({ text: result.message });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally { setBusy(undefined); }
  };

  return (
    <section className="card-panel" style={{ padding: 20 }}>
      <h2>Hızlı Bilişim Firma Ayarları</h2>
      {saved && <p>{activeTenant?.name} · {saved.configured ? `Kayıtlı entegratör: ${saved.settings.providerId}` : 'Bağlantı ayarları henüz kaydedilmedi.'}</p>}
      {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      {!saved && !message && <p role="status">Ayarlar yükleniyor…</p>}
      {saved && <HizliTenantConnectionSettings key={connectionRefresh} onSaved={() => {
        api.getTenantHizliSettings().then(latest => {
          setSaved(latest);
          const { environment, senderAliasGB, senderAliasPK } = latest.settings;
          setForm(current => ({ ...current, environment, senderAliasGB: senderAliasGB || '', senderAliasPK: senderAliasPK || '' }));
        }).catch(error => setMessage({ text: error.message, error: true }));
      }} />}
      {saved && (
        <form onSubmit={save} autoComplete="off">
          <fieldset disabled={!!busy || !canUpdate} style={{ display: 'grid', gap: 12, maxWidth: 520, border: 0, padding: 0 }}>
            <label>Bağlantı ortamı
              <select className="form-input" value={form.environment}
                onChange={event => setForm({ ...form, environment: event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'TEST' })}>
                <option value="TEST">Test</option>
                <option value="PRODUCTION">Canlı</option>
              </select>
            </label>
            {fields.map(field => (
              <label key={field.name}>{field.label}
                <input className="form-input" type={'saved' in field ? 'password' : 'text'}
                  autoComplete={'saved' in field ? 'new-password' : 'off'}
                  placeholder={'saved' in field && saved.settings[field.saved] ? 'Kayıtlı'
                    : field.name === 'apiKey' && saved.hizliConnection?.apiKeySource === 'server' ? 'Sunucu anahtarı kullanılıyor' : undefined}
                  value={form[field.name]} onChange={event => setForm({ ...form, [field.name]: event.target.value })} />
              </label>
            ))}
            {saved.hizliConnection && <div>
              <div>API gizli anahtarı · {saved.hizliConnection.secretKeyConfigured ? 'Sunucuda tanımlı' : 'Sunucuda eksik'}</div>
              <div>Web servis kimliği · {saved.hizliConnection.webServiceConfigured ? 'Firma hesabı kayıtlı' : 'Firma kullanıcı adı ve şifresi gerekli'}</div>
            </div>}
            {canUpdate && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button className="btn btn-primary" type="submit">{busy === 'save' ? 'Kaydediliyor…' : 'Hızlı Bilişim Ayarlarını Kaydet'}</button>
              {saved.hizliConnection?.poolMatched && <button className="btn btn-secondary" type="button" onClick={sync}>
                {busy === 'sync' ? 'Hızlı Bilişim bilgileri eşitleniyor…' : 'Hızlı Bilişim Bilgilerini Eşitle'}
              </button>}
            </div>}
          </fieldset>
        </form>
      )}
    </section>
  );
}

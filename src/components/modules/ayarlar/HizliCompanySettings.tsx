import { useEffect, useState } from 'react';
import { api } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';

const emptyForm = {
  environment: 'TEST' as 'TEST' | 'PRODUCTION',
  username: '', password: '', apiKey: '', apiSecret: '', senderAliasGB: '', senderAliasPK: '',
};
const fields = [
  { name: 'username', label: 'Web servis kullanıcı adı' },
  { name: 'password', label: 'Web servis şifresi', saved: 'encryptedPassword' },
  { name: 'apiKey', label: 'API anahtarı', saved: 'apiKeyEncrypted' },
  { name: 'apiSecret', label: 'API gizli anahtarı', saved: 'apiSecretEncrypted' },
  { name: 'senderAliasPK', label: 'Gönderici posta kutusu etiketi' },
  { name: 'senderAliasGB', label: 'Gelen kutusu etiketi' },
] as const;

export function HizliCompanySettings() {
  const { user, activeTenant } = useAuth();
  const canUpdate = user?.role === 'SUPER_ADMIN' ||
    !!user?.permissionCodes?.some(code => ['*', 'company.*', 'company.update'].includes(code));
  const [form, setForm] = useState(emptyForm);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof api.getTenantHizliSettings>>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    api.getTenantHizliSettings(controller.signal).then(response => {
      if (controller.signal.aborted) return;
      setSaved(response);
      const { environment, username, senderAliasGB, senderAliasPK } = response.settings;
      setForm({ ...emptyForm, environment, username: username || '', senderAliasGB: senderAliasGB || '', senderAliasPK: senderAliasPK || '' });
    }).catch(error => {
      if (!controller.signal.aborted) setMessage({ text: error.message, error: true });
    });
    return () => controller.abort();
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !saved || !canUpdate) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await api.saveTenantHizliSettings({
        ...form,
        ...(saved.configured ? {} : { senderIdentifier: activeTenant?.taxNumber, senderTitle: activeTenant?.name }),
      });
      setMessage({ text: result.message });
      setForm(current => ({ ...current, password: '', apiKey: '', apiSecret: '' }));
      setSaved(await api.getTenantHizliSettings());
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card-panel" style={{ padding: 20 }}>
      <h2>Hızlı Bilişim Firma Ayarları</h2>
      {saved && <p>{activeTenant?.name} · {saved.configured ? `Kayıtlı entegratör: ${saved.settings.providerId}` : 'Bağlantı ayarları henüz kaydedilmedi.'}</p>}
      {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      {!saved && !message && <p role="status">Ayarlar yükleniyor…</p>}
      {saved && (
        <form onSubmit={save} autoComplete="off">
          <fieldset disabled={busy || !canUpdate} style={{ display: 'grid', gap: 12, maxWidth: 520, border: 0, padding: 0 }}>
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
                  placeholder={'saved' in field && saved.settings[field.saved] ? 'Kayıtlı' : undefined}
                  value={form[field.name]} onChange={event => setForm({ ...form, [field.name]: event.target.value })} />
              </label>
            ))}
            {canUpdate && <button className="btn btn-primary" type="submit">{busy ? 'Kaydediliyor…' : 'Hızlı Bilişim Ayarlarını Kaydet'}</button>}
          </fieldset>
        </form>
      )}
    </section>
  );
}

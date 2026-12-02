import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, RefreshCw } from 'lucide-react';
import { api } from '../../../services/api';
import type { WhatsAppSendResult, WhatsAppStatus } from '../../../types/whatsapp';

const states = { PENDING: 'Sonuç bekleniyor', ACCEPTED: 'Meta kabul etti', FAILED: 'Reddedildi', UNKNOWN: 'Sonuç doğrulanamadı' };
const deliveries = { sent: 'Gönderildi', delivered: 'Teslim edildi', read: 'Okundu', failed: 'Teslim edilemedi' };
export function CustomerWhatsAppPanel({ customerId, phone, draft, onUseIncoming }: { customerId: string; phone: string; draft: string; onUseIncoming: (text: string) => void }) {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState<WhatsAppSendResult | null>(null);
  const controller = useRef<AbortController | null>(null);
  const requestId = useRef('');
  const load = useCallback(async (signal: AbortSignal) => {
    try { const response = await api.getCustomerWhatsApp(customerId, signal); if (!signal.aborted) setStatus(response); }
    catch (err) { if (!signal.aborted) setError(err instanceof Error ? err.message : 'WhatsApp bilgileri alınamadı.'); }
  }, [customerId]);
  useEffect(() => {
    const next = new AbortController(); controller.current = next; void load(next.signal);
    return () => next.abort();
  }, [load]);
  async function check() {
    const signal = controller.current!.signal; setBusy(true); setError('');
    try { await api.checkCustomerWhatsApp(customerId, signal); if (!signal.aborted) await load(signal); }
    catch (err) { if (!signal.aborted) setError(err instanceof Error ? err.message : 'Bağlantı doğrulanamadı.'); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  function edit(value: string) { setText(value); setResult(null); requestId.current = ''; setError(''); }
  async function send() {
    if (busy || !status?.windowOpen || !status.verified || !status.canSend || !text.trim()) return;
    if (result?.state === 'FAILED') requestId.current = '';
    requestId.current ||= crypto.randomUUID();
    const signal = controller.current!.signal; setBusy(true); setError('');
    try {
      const response = await api.sendCustomerWhatsApp(customerId, { body: text, requestId: requestId.current }, signal);
      if (!signal.aborted) { setResult(response); await load(signal); }
    } catch (err) { if (!signal.aborted) setError(err instanceof Error ? err.message : 'Gönderim sonucu alınamadı. Durumu yenileyin; aynı mesajı yeniden yazmayın.'); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  const locked = result && result.state !== 'FAILED';
  return <details className="communication-whatsapp"><summary><MessageCircle size={16} />WhatsApp Business bağlantısı</summary><div className="communication-whatsapp-body">
    {!status ? <p role="status">Bağlantı bilgileri alınıyor…</p> : <>
      <p>{status.message}</p>
      {!status.configured && status.canManage && <div className="communication-notice"><p>Telefonunuzdaki WhatsApp Business uygulamasına ek olarak Meta tarafında API kaydı gerekiyor. Mevcut numaranızı silmeden, kayıt ekranındaki birlikte kullanım seçeneğini kontrol edin.</p><a className="btn btn-secondary btn-sm" href="https://business.facebook.com/" target="_blank" rel="noopener noreferrer">Meta Business'ı aç</a></div>}
      {status.displayPhone && <p><strong>İşletme numarası:</strong> {status.displayPhone}</p>}
      <div className="communication-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setError(''); void load(controller.current!.signal); }}><RefreshCw size={14} />Durumu yenile</button>
        {status.configured && status.canManage && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Bağlantıyı kontrol et</button>}
      </div>
      {status.messages.length > 0 && <div className="communication-whatsapp-messages" aria-label="Son WhatsApp mesajları">{status.messages.slice(-5).map(message => <article key={message.id}><strong>{message.direction === 'IN' ? 'Müşteri' : 'İşletmeniz'}</strong><small>{new Date(message.timestamp).toLocaleString('tr-TR')}{message.delivery ? ` · ${deliveries[message.delivery]}` : message.state ? ` · ${states[message.state]}` : ''}</small><p>{message.text}</p>{message.direction === 'IN' && !message.text.startsWith('[Metin dışı') && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUseIncoming(message.text)}>Bu mesaja yanıt hazırla</button>}</article>)}</div>}
      {status.configured && <>
        <label>WhatsApp mesajı<textarea className="form-input" rows={4} maxLength={4096} value={text} disabled={busy} onChange={event => edit(event.target.value)} placeholder="Müşteriye göndermek istediğiniz mesajı yazın." /></label>
        {draft && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || draft.length > 4096} onClick={() => edit(draft)}>Hazırlanan taslağı kullan</button>}
        {draft.length > 4096 && <p>Taslak 4096 karakteri geçiyor. WhatsApp için metni kısaltın.</p>}
        <p>Alıcı: {phone ? `+${phone}` : 'Geçerli numara kayıtlı değil'}. Gönder düğmesi mesajı doğrudan WhatsApp üzerinden iletir.</p>
        <button type="button" className="btn btn-primary" disabled={busy || !status.windowOpen || !status.verified || !status.canSend || !phone || !text.trim() || Boolean(locked)} onClick={send}>{busy ? 'İşlem sürüyor…' : result?.state === 'FAILED' ? 'WhatsApp mesajını yeniden gönder' : 'WhatsApp üzerinden gönder'}</button>
        {!status.canSend && <p>Mesaj göndermek için cari düzenleme yetkisi gerekiyor.</p>}
      </>}
    </>}
    {result && <p role="status">{result.message}</p>}{error && <p role="alert" className="communication-error">{error}</p>}
  </div></details>;
}

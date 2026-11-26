import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Mail, MessageCircle, RefreshCw, Sparkles } from 'lucide-react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import type { Customer } from '../../../types';
import type { CommunicationDraftInput, CommunicationStatus } from '../../../types/customerCommunication';
import { communicationEmail, communicationPhone } from '../../../utils/customerCommunicationLinks';
import './CustomerCommunicationModal.css';
import { CustomerWhatsAppPanel } from './CustomerWhatsAppPanel';

const purposes = { reply: 'Gelen mesaja yanıt', followup: 'Görüşme takibi', introduction: 'Tanışma mesajı' };
export function CustomerCommunicationModal({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const [input, setInput] = useState<CommunicationDraftInput>({ purpose: 'reply', channel: 'whatsapp', tone: 'professional', context: '', incomingMessage: '' });
  const [status, setStatus] = useState<CommunicationStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [body, setBody] = useState('');
  const [subject, setSubject] = useState('Müşteri talebiniz hakkında');
  const request = useRef<AbortController | null>(null);
  const checkConnection = useCallback(async () => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setChecking(true); setStatus(null); setError('');
    try { const result = await api.getCustomerCommunicationStatus(customer.id, controller.signal); if (!controller.signal.aborted) setStatus(result); }
    catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Bağlantı kontrol edilemedi.'); }
    finally { if (!controller.signal.aborted) setChecking(false); }
  }, [customer.id]);
  useEffect(() => { void checkConnection(); return () => request.current?.abort(); }, [checkConnection]);
  function change<K extends keyof CommunicationDraftInput>(key: K, value: CommunicationDraftInput[K]) {
    setInput(previous => ({ ...previous, [key]: value, ...(key === 'purpose' && value !== 'reply' ? { incomingMessage: '' } : {}) })); setBody(''); setError(''); setFeedback('');
    if (key === 'purpose') setSubject(value === 'reply' ? 'Müşteri talebiniz hakkında' : value === 'followup' ? 'Görüşmemiz hakkında' : 'Tanışma ve iş birliği');
  }
  async function generate() {
    if (busy || !status?.ready) return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setFeedback(''); setBody('');
    try { const result = await api.createCustomerCommunicationDraft(customer.id, input, controller.signal); if (!controller.signal.aborted) setBody(result.body); }
    catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Taslak hazırlanamadı.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(input.channel === 'email' ? `${subject}\n\n${body}` : body); setFeedback('Mesaj kopyalandı.'); }
    catch { setFeedback('Kopyalanamadı. Mesaj alanındaki metni seçerek kopyalayabilirsiniz.'); }
  }
  const phone = communicationPhone(customer.mobilePhone || customer.phone);
  const email = communicationEmail(customer.email);
  const canGenerate = status?.ready && !busy && !checking && (input.purpose === 'reply' ? input.incomingMessage.trim() : input.context.trim());
  return <Modal isOpen onClose={onClose} title="Müşteri iletişim asistanı" size="large" footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Kapat</button>}>
    <section className="customer-communication" aria-label="Müşteri mesajı hazırlama">
      <div className="communication-customer"><MessageCircle size={21} /><div><strong>{customer.title}</strong><span>{customer.contactName || 'Müşteri iletişimi'}</span></div><small>MESAJ TASLAĞI</small></div>
      <p className="communication-intro">Ne söylemek istediğinizi yazın; asistan uygun bir mesaj hazırlasın. Taslağı düzenleyip WhatsApp veya e-posta uygulamanızda açabilirsiniz. Mesaj otomatik gönderilmez.</p>
      <CustomerWhatsAppPanel customerId={customer.id} phone={phone} draft={input.channel === 'whatsapp' ? body : ''} onUseIncoming={text => { setInput(previous => ({ ...previous, purpose: 'reply', channel: 'whatsapp', incomingMessage: text, context: '' })); setBody(''); setError(''); setFeedback(''); }} />
      {checking ? <p role="status">Bağlantı kontrol ediliyor…</p> : (!status?.ready && <div className="communication-notice"><p>{status?.message || 'Yapay zekâ bağlantısı kontrol edilemedi.'}</p><button type="button" className="btn btn-secondary btn-sm" onClick={checkConnection}><RefreshCw size={14} />Bağlantıyı tekrar kontrol et</button></div>)}
      <fieldset disabled={busy || checking} className="communication-fields">
        <div className="communication-options">
          <label>Mesaj amacı<select className="form-select" value={input.purpose} onChange={e => change('purpose', e.target.value as CommunicationDraftInput['purpose'])}>{Object.entries(purposes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Kanal<select className="form-select" value={input.channel} onChange={e => change('channel', e.target.value as CommunicationDraftInput['channel'])}><option value="whatsapp">WhatsApp</option><option value="email">E-posta</option></select></label>
          <label>Üslup<select className="form-select" value={input.tone} onChange={e => change('tone', e.target.value as CommunicationDraftInput['tone'])}><option value="professional">Kurumsal</option><option value="warm">Samimi</option><option value="brief">Kısa ve net</option></select></label>
        </div>
        {input.purpose === 'reply' && <label>Gelen müşteri mesajı<textarea className="form-input" rows={4} maxLength={5000} value={input.incomingMessage} onChange={e => change('incomingMessage', e.target.value)} placeholder="Yanıtlamak istediğiniz mesajı buraya yapıştırın." /></label>}
        <label>{input.purpose === 'reply' ? 'Yanıtta belirtmek istedikleriniz' : 'Mesajda belirtmek istedikleriniz'}<textarea className="form-input" rows={3} maxLength={3000} value={input.context} onChange={e => change('context', e.target.value)} placeholder="Örn. İstenen ürünün detaylarını soralım ve teklif hazırlayabileceğimizi belirtelim." /></label>
      </fieldset>
      <p className="communication-privacy">Taslak için müşteri ve yetkili adı, firma adı ve buraya yazdığınız metin yapay zekâ hizmetine iletilir. Telefon, e-posta, bakiye ve diğer müşteri kayıtları eklenmez.</p>
      {error && <div role="alert" className="communication-error">{error}</div>}
      <button type="button" className="btn btn-primary" disabled={!canGenerate} onClick={generate}><Sparkles size={16} />{busy ? 'Taslak hazırlanıyor…' : 'Yapay zekâ ile taslak hazırla'}</button>
      <div role="status" aria-live="polite">{busy ? 'Mesajınız hazırlanıyor.' : feedback}</div>
      {body && <div className="communication-result"><h4>Mesaj taslağı</h4><p>Bilgileri kontrol edin; metni paylaşmadan önce değiştirebilirsiniz.</p>
        {input.channel === 'email' && <label>E-posta konusu<input className="form-input" maxLength={200} value={subject} onChange={e => setSubject(e.target.value)} /></label>}
        <label>Mesaj metni<textarea className="form-input" rows={7} maxLength={8000} value={body} onChange={e => { setBody(e.target.value); setFeedback(''); }} /></label>
        <div className="communication-actions"><button type="button" className="btn btn-secondary" disabled={!body.trim()} onClick={copy}><Copy size={15} />Kopyala</button>
          {input.channel === 'whatsapp' && phone && body.trim() && <a className="btn btn-primary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${phone}?text=${encodeURIComponent(body)}`}><MessageCircle size={15} />WhatsApp'ta aç</a>}
          {input.channel === 'email' && email && body.trim() && <a className="btn btn-primary" href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}><Mail size={15} />E-posta taslağını aç</a>}
        </div>
        {((input.channel === 'whatsapp' && !phone) || (input.channel === 'email' && !email)) && <p>Müşterinin geçerli {input.channel === 'email' ? 'e-posta adresi' : 'telefon numarası'} kayıtlı değil. Metni kopyalayabilir veya cari kartı güncelleyebilirsiniz.</p>}
      </div>}
    </section>
  </Modal>;
}

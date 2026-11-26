import { useEffect, useId, useState } from 'react';
import { api } from '../../../services/api';
import type { NoticeKind, PlatformNoticeInput } from '../../../types/platformNotices';
import { Modal } from '../../common/Modal';
import './PlatformNotices.css';

export function PlatformNoticeComposer({ close, published }: { close: () => void; published: (count: number) => void }) {
  const formId = useId();
  const [tenants, setTenants] = useState<{ id: string; name: string; companyCode?: string }[]>([]);
  const [search, setSearch] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [kind, setKind] = useState<NoticeKind>('ANNOUNCEMENT');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [review, setReview] = useState<PlatformNoticeInput>();
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api.getNoticeRecipients().then(response => {
      if (active) { setTenants(response.tenants); setTargets(items => items.filter(id => response.tenants.some(tenant => tenant.id === id))); }
    }).catch(() => { if (active) setError('Firma listesi alınamadı.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);
  const shown = tenants.filter(tenant => `${tenant.name} ${tenant.companyCode || ''}`.toLocaleLowerCase('tr').includes(search.trim().toLocaleLowerCase('tr')));
  const allShown = shown.length > 0 && shown.every(tenant => targets.includes(tenant.id));
  const send = async () => {
    if (!review || sending) return;
    setSending(true); setError('');
    try { published((await api.publishNotice(review)).recipientCount); }
    catch (error) { setError(error instanceof Error ? error.message : 'Bildirim gönderilemedi.'); }
    finally { setSending(false); }
  };

  return <Modal title={review ? 'Gönderimi onayla' : 'Müşterilere bildirim gönder'} isOpen size="medium" onClose={() => { if (!sending) close(); }}>
    {review ? <div className="notice-compose">
      <div className="notice-preview"><strong>{review.title}</strong><p>{review.content}</p></div>
      <strong>{review.tenantIds.length} firma · {kind === 'WELCOME' ? 'Açılış mesajı' : 'Duyuru'}</strong>
      <ul className="notice-recipient-review">{tenants.filter(tenant => review.tenantIds.includes(tenant.id)).map(tenant => <li key={tenant.id}>{tenant.name}</li>)}</ul>
      {error && <p role="alert">{error}</p>}
      <div className="notice-actions">
        <button className="btn btn-secondary" disabled={sending} onClick={() => { setReview(undefined); setError(''); }}>Düzenle</button>
        <button className="btn btn-primary" disabled={sending} onClick={() => void send()}>{sending ? 'Gönderiliyor…' : 'Onayla ve gönder'}</button>
      </div>
    </div> : <form className="notice-compose" onSubmit={event => {
      event.preventDefault();
      if (targets.length && title.trim() && content.trim()) setReview({ requestId: crypto.randomUUID(), kind, title: title.trim(), content: content.trim(), tenantIds: targets });
    }}>
      <label htmlFor={`${formId}-kind`}>Bildirim türü</label>
      <select id={`${formId}-kind`} className="form-select" value={kind} onChange={event => setKind(event.target.value as NoticeKind)}>
        <option value="ANNOUNCEMENT">Duyuru</option><option value="WELCOME">Açılış mesajı</option>
      </select>
      <p className="notice-description">{kind === 'WELCOME' ? 'Firmanın kullanıcıları uygulamayı bir sonraki açtıklarında mesajı görür.' : 'Mesaj, seçilen firmaların bildirim ziline düşer.'}</p>
      <label htmlFor={`${formId}-title`}>Başlık</label>
      <input id={`${formId}-title`} className="form-input" value={title} onChange={event => setTitle(event.target.value)} required maxLength={120} />
      <label htmlFor={`${formId}-message`}>Mesaj</label>
      <textarea id={`${formId}-message`} className="form-input" value={content} onChange={event => setContent(event.target.value)} required maxLength={3000} rows={4} />
      <div className="notice-actions notice-recipient-toolbar"><strong>Hedef firmalar</strong><span>{targets.length} seçili</span></div>
      <input className="form-input" aria-label="Firma ara" placeholder="Firma adı veya kodu" value={search} onChange={event => setSearch(event.target.value)} />
      {shown.length > 0 && <button className="btn btn-secondary btn-sm notice-select-all" type="button" onClick={() => {
        const visible = new Set(shown.map(tenant => tenant.id));
        setTargets(items => allShown ? items.filter(id => !visible.has(id)) : [...new Set([...items, ...visible])]);
      }}>{allShown ? 'Listelenen seçimi kaldır' : 'Listelenen firmaları seç'}</button>}
      <div className="notice-recipients">
        {loading ? <p>Firmalar yükleniyor…</p> : !shown.length && !error && <p>Firma bulunamadı.</p>}
        {shown.map(tenant => <label key={tenant.id}>
          <input type="checkbox" checked={targets.includes(tenant.id)} onChange={event => setTargets(items =>
            event.target.checked ? [...items, tenant.id] : items.filter(id => id !== tenant.id))} /> {tenant.name}
        </label>)}
      </div>
      {error && <p role="alert">{error} <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
        setError(''); setLoading(true); setRevision(value => value + 1);
      }}>Yenile</button></p>}
      <div className="notice-actions"><button className="btn btn-primary" disabled={loading || !targets.length || !title.trim() || !content.trim()}>Önizle</button></div>
    </form>}
  </Modal>;
}

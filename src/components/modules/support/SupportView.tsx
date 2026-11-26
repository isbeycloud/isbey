import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Headphones, ImagePlus, Plus, Send } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';
import type { SupportAttachment, SupportDeskTicket, SupportStatus } from '../../../types/supportDesk';
import { Modal } from '../../common/Modal';
import './SupportView.css';

const statusLabels: Record<SupportStatus, string> = { OPEN: 'Açık', IN_PROGRESS: 'İncelemede', RESOLVED: 'Çözüldü', CLOSED: 'Kapalı' };
const categories = { FATURA: 'Fatura', EDONUSUM: 'e-Dönüşüm', MUHASEBE: 'Muhasebe', ENTEGRASYON: 'Entegrasyon', ODEME: 'Abonelik ve ödeme', DIGER: 'Diğer' };
const priorities = { DUSUK: 'Düşük', NORMAL: 'Normal', YUKSEK: 'Yüksek', ACIL: 'Acil' };
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const errorText = (error: unknown) => error instanceof Error ? error.message : 'İşlem tamamlanamadı.';

function AttachmentInput({ files, setFiles }: { files: File[]; setFiles: (files: File[]) => void }) {
  return <div className="support-attachments">
    <label className="support-attachment-picker"><ImagePlus size={18} /> Ekran görüntüsü ekle
      <input aria-label="Ekran görüntüsü ekle" type="file" accept={imageTypes.join(',')} multiple
        onChange={event => { setFiles([...files, ...Array.from(event.currentTarget.files || [])]); event.currentTarget.value = ''; }} />
    </label>
    <small>Mesaj başına en çok 3 görsel · PNG, JPEG, WebP · Görsel başına 5 MB</small>
    {files.map((file, index) => <div key={`${file.name}-${index}`} className="support-file">
      <span>{file.name}</span><button className="btn btn-ghost btn-sm" type="button" aria-label={`${file.name} görselini kaldır`}
        onClick={() => setFiles(files.filter((_, fileIndex) => index !== fileIndex))}>Kaldır</button>
    </div>)}
  </div>;
}

function Preview({ ticketId, image, close }: { ticketId: string; image: SupportAttachment; close: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    api.getSupportAttachment(ticketId, image.id, controller.signal).then(blob => {
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }
    }).catch(error => { if (!controller.signal.aborted) setError(errorText(error)); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [ticketId, image.id]);
  return <Modal isOpen onClose={close} title={image.name} size="large"
    footer={url && <a className="btn btn-secondary" href={url} download={image.name}>Görseli indir</a>}>
    {error ? <p role="alert">{error}</p> : url ? <img className="support-preview" src={url} alt={image.name} /> : <p role="status">Görsel açılıyor…</p>}
  </Modal>;
}

function Desk({ staff }: { staff: boolean }) {
  const [tickets, setTickets] = useState<SupportDeskTicket[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [messageError, setMessageError] = useState('');
  const [pending, setPending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<SupportAttachment>();
  const [reply, setReply] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const revision = useRef(0);
  const threadEnd = useRef<HTMLDivElement>(null);
  const selected = tickets.find(ticket => ticket.id === selectedId);
  const messageCount = selected?.responses?.length;

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      const request = ++revision.current;
      try {
        const response = await api.getSupportTickets();
        if (active && revision.current === request) { setTickets(response.tickets); setError(''); }
      } catch (error) {
        if (active && revision.current === request) setError(errorText(error));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(load, 15000);
    document.addEventListener('visibilitychange', load);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, []);

  useEffect(() => { threadEnd.current?.scrollIntoView({ block: 'nearest' }); }, [selectedId, messageCount]);
  const select = (id: string) => { setSelectedId(id); setReply(''); setReplyFiles([]); setMessageError(''); setPreview(undefined); };
  const replace = (ticket: SupportDeskTicket) => {
    revision.current++;
    setTickets(list => [ticket, ...list.filter(item => item.id !== ticket.id)]);
  };
  const validateFiles = (list: File[], setFiles: (files: File[]) => void) => {
    if (list.length > 3 || list.some(file => !imageTypes.includes(file.type) || file.size > 5 * 1024 * 1024)) {
      setMessageError('Her biri en fazla 5 MB olan 3 PNG, JPEG veya WebP görseli ekleyin.');
      return;
    }
    setMessageError('');
    setFiles(list);
  };
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true); setMessageError('');
    const data = new FormData(event.currentTarget);
    newFiles.forEach(file => data.append('images', file));
    try {
      const { ticket } = await api.createSupportTicket(data);
      replace(ticket);
      select(ticket.id);
      setCreating(false);
      setNewFiles([]);
    } catch (error) { setMessageError(errorText(error)); }
    finally { setPending(false); }
  };
  const sendReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || (!reply.trim() && !replyFiles.length)) return;
    setPending(true); setMessageError('');
    const data = new FormData();
    data.append('message', reply.trim());
    replyFiles.forEach(file => data.append('images', file));
    try {
      replace((await api.addSupportTicketResponse(selected.id, data)).ticket);
      setReply(''); setReplyFiles([]);
    } catch (error) { setMessageError(errorText(error)); }
    finally { setPending(false); }
  };
  const changeStatus = async (status: SupportStatus) => {
    if (!selected) return;
    setPending(true); setMessageError('');
    try { replace((await api.updateSupportTicketStatus(selected.id, status)).ticket); }
    catch (error) { setMessageError(errorText(error)); }
    finally { setPending(false); }
  };
  const matches = tickets.filter(ticket => (!filter || ticket.status === filter) && [ticket.ticketNo, ticket.subject, ticket.companyName]
    .some(value => value?.toLocaleLowerCase('tr').includes(search.trim().toLocaleLowerCase('tr'))));
  const imageButtons = (attachments?: SupportAttachment[]) => attachments?.map(image =>
    <button key={image.id} type="button" className="btn btn-secondary btn-sm support-image-button" onClick={() => setPreview(image)}>
      <ImagePlus size={15} /> {image.name}
    </button>);
  const renderMessage = (id: string, author: string, when: string, value: string, attachments?: SupportAttachment[], fromStaff = false) =>
    <article key={id} className="support-message" data-staff={fromStaff}>
      <div><strong>{author}{fromStaff && ' · Teknik ekip'}</strong><time dateTime={when}>{dateFormat.format(new Date(when))}</time></div>
      {value && <p>{value}</p>}{imageButtons(attachments)}
    </article>;

  return <div className="support-desk">
    <header className="support-title"><div><Headphones size={24} /><h1>Destek Masası</h1></div>
      <button className="btn btn-primary" onClick={() => { setCreating(true); setNewFiles([]); setMessageError(''); }} disabled={pending}>
        <Plus size={17} /> Yeni destek talebi
      </button>
    </header>
    {error && <p className="support-load-error" role="alert">{error}</p>}
    <div className="support-layout" data-selected={Boolean(selected)}>
      <aside className="support-list" aria-label="Destek talepleri">
        <div className="support-filters">
          <input className="form-input" aria-label="Talep ara" value={search} onChange={event => setSearch(event.target.value)} placeholder="Talep no, konu veya firma" />
          <select className="form-select" aria-label="Talep durumuna göre filtrele" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">Tüm durumlar</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {loading ? <p>Destek talepleri yükleniyor…</p> : !matches.length && <p>Destek talebi bulunamadı.</p>}
        {matches.map(ticket => <button className="support-ticket" type="button" key={ticket.id} disabled={pending}
          aria-current={selectedId === ticket.id ? 'true' : undefined} onClick={() => select(ticket.id)}>
          <span><small>{ticket.ticketNo}</small><small>{statusLabels[ticket.status]}</small></span>
          <strong>{ticket.subject}</strong>{staff && <small>{ticket.companyName}</small>}
        </button>)}
      </aside>
      <section className="support-thread" aria-label="Talep konuşması">
        {selected ? <>
          <header className="support-thread-header">
            <button className="btn btn-ghost btn-sm support-back" onClick={() => select('')} disabled={pending}><ArrowLeft size={16} /> Talepler</button>
            <div><small>{selected.ticketNo} · {categories[selected.category]}</small><h2>{selected.subject}</h2><small>{selected.companyName} · {selected.userName}</small></div>
            {staff ? <select className="form-select" aria-label="Talep durumu" value={selected.status} disabled={pending}
              onChange={event => void changeStatus(event.target.value as SupportStatus)}>
              {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select> : <span className="badge badge-info">{statusLabels[selected.status]}</span>}
          </header>
          <div className="support-messages">
            {renderMessage(selected.id, selected.userName, selected.createdAt, selected.message, selected.attachments)}
            {selected.responses?.map(item => renderMessage(item.id, item.userName, item.createdAt, item.message, item.attachments, item.isAdmin))}
            <div ref={threadEnd} />
          </div>
          {selected.status !== 'CLOSED' && <form className="support-reply" onSubmit={sendReply} onPaste={event => {
            if (event.clipboardData.files.length) validateFiles([...replyFiles, ...Array.from(event.clipboardData.files)], setReplyFiles);
          }}>
            <textarea className="form-input" aria-label="Yanıtınız" placeholder="Yanıtınızı yazın" rows={2} maxLength={6000} value={reply} onChange={event => setReply(event.target.value)} />
            <div className="support-reply-actions"><AttachmentInput files={replyFiles} setFiles={list => validateFiles(list, setReplyFiles)} />
              <button type="submit" className="btn btn-primary" disabled={pending || (!reply.trim() && !replyFiles.length)}><Send size={16} /> Gönder</button>
            </div>
          </form>}
          {messageError && !creating && <p className="support-load-error" role="alert">{messageError}</p>}
        </> : <p className="support-empty">Yazışmayı açmak için bir talep seçin.</p>}
      </section>
    </div>
    {creating && <Modal isOpen title="Yeni destek talebi" onClose={() => { if (!pending) { setCreating(false); setMessageError(''); } }}>
      <form className="support-create" onSubmit={create} onPaste={event => {
        if (event.clipboardData.files.length) validateFiles([...newFiles, ...Array.from(event.clipboardData.files)], setNewFiles);
      }}>
        <label>Konu<input className="form-input" name="subject" required maxLength={160} /></label>
        <div className="support-form-columns">
          <label>Kategori<select className="form-select" name="category">
            {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Öncelik<select className="form-select" name="priority" defaultValue="NORMAL">
            {Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <label>Mesaj<textarea className="form-input" name="message" rows={5} required maxLength={6000} /></label>
        <AttachmentInput files={newFiles} setFiles={list => validateFiles(list, setNewFiles)} />
        {messageError && <p role="alert">{messageError}</p>}
        <div className="support-form-actions"><button className="btn btn-primary" type="submit" disabled={pending}>Talebi gönder</button></div>
      </form>
    </Modal>}
    {selected && preview && <Preview key={preview.id} ticketId={selected.id} image={preview} close={() => setPreview(undefined)} />}
  </div>;
}

export function SupportView() {
  const { activeTenant } = useApp();
  const { user } = useAuth();
  return <Desk key={JSON.stringify([activeTenant?.id, user?.id])} staff={Boolean(user?.roleSlugs?.includes('platform_admin'))} />;
}

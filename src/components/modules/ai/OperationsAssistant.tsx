import { useEffect, useId, useRef, useState } from 'react';
import { Bot, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import type { IncomingTransferPreview } from '../../../types/invoiceTransfer';
import type { TransferItem, TransferJob } from '../../../types/transferJob';
import { TransferQueuePanel } from './TransferQueuePanel';
import type { OpenInvoiceMatching } from '../edonusum/InvoiceTransferMatches';
import type { InvoiceTransferDirection } from '../../../utils/invoiceTransferDraft';
import { invoiceDateWindows, todayInTurkey, type InvoiceDateRange } from '../../../utils/invoiceDateRanges';
import './OperationsAssistant.css';

const periods = { day: 'Gün', week: 'Hafta', month: 'Ay', year: 'Yıl' } as const;
type Period = keyof typeof periods;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const amount = (value: number | null) => value === null ? '—' : value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const status = { ready: 'Hazır', review: 'İnceleme gerekli', done: 'İşlendi' };

function range(period: Period, anchor: string) {
  const date = new Date(anchor + 'T12:00:00Z');
  if (period === 'day') return [anchor, anchor];
  if (period === 'week') {
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const start = iso(date);
    date.setUTCDate(date.getUTCDate() + 6);
    return [start, iso(date)];
  }
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  if (period === 'month') return [iso(new Date(Date.UTC(year, month, 1))), iso(new Date(Date.UTC(year, month + 1, 0)))];
  return [iso(new Date(Date.UTC(year, 0, 1))), iso(new Date(Date.UTC(year, 11, 31)))];
}

const guides = [
  { title: 'Fatura ve e-Belge', text: 'Belge profili, alıcı kimliği, ETTN ve kaynak XML’i kontrol edin. Satış belgesini düzenlemeden önce alıcının e-Fatura durumunu doğrulayın.',
    url: 'https://ebelge.gib.gov.tr/efaturamevzuat.html', source: 'GİB · VUK 509 ve e-Fatura kılavuzları' },
  { title: 'KDV, istisna ve tevkifat', text: 'İşlem tarihini, mal veya hizmet türünü ve faturadaki istisna ya da tevkifat kodunu birlikte kontrol edin. Uygulama seçimi için belgeyi mali müşavirinizle değerlendirin.',
    url: 'https://ordu.gib.gov.tr/mevzuat/kanun/436', source: 'GİB · 3065 sayılı KDV Kanunu' },
  { title: 'Borç, vade ve temerrüt', text: 'Sözleşme, vade, tebliğ veya ihtar ve ödeme kayıtlarını karşılaştırın. Temerrüt ve faiz hesabı için işlemin koşullarını hukuk danışmanınızla değerlendirin.',
    url: 'https://cdn.tbmm.gov.tr/KKBSPublicFile/D23/Y2/T1/KanunMetni/a657b33d-109c-473d-9266-5aa48d603ab2.html', source: 'TBMM · 6098 sayılı Türk Borçlar Kanunu' },
];

export function OperationsAssistant({ transferShortcut = false, embeddedTransfer = false, openMatching, matchingOpen = false, initialDirection = 'incoming' }: {
  transferShortcut?: boolean; embeddedTransfer?: boolean; openMatching?: OpenInvoiceMatching; matchingOpen?: boolean; initialDirection?: InvoiceTransferDirection;
}) {
  const { can, canAccessModule, user } = useAuth();
  const { activeTenantId, setActiveView, setIsNewInvoiceModalOpen, setIsFastPaymentOpen, setIsFastCollectionOpen, triggerRefresh } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const request = useRef<AbortController | undefined>(undefined);
  const [period, setPeriod] = useState<Period>('month');
  const [direction, setDirection] = useState(initialDirection);
  const outgoingWindows = useRef(new Map<string, InvoiceDateRange>());
  const [date, setDate] = useState(todayInTurkey);
  const [supplier, setSupplier] = useState('');
  const [number, setNumber] = useState('');
  const [tab, setTab] = useState<'work' | 'transfer' | 'law' | 'chat' | 'queue'>(embeddedTransfer ? 'transfer' : 'work');
  const [rows, setRows] = useState<IncomingTransferPreview[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const queueRequest = useRef<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [currentJob, setCurrentJob] = useState<TransferJob>();
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const canTransfer = canAccessModule('gelen-belgeler');
  const hasPermission = (code: string, fallbackModule: string) => user?.permissionCodes
    ? user.permissionCodes.some(permission => ['*', code, code.split('.')[0] + '.*'].includes(permission))
    : can('add', fallbackModule);
  const canPost = hasPermission('invoices.create', 'SALES') && canAccessModule('faturalar');

  useEffect(() => () => request.current?.abort(), []);

  const resetPreview = () => {
    request.current?.abort(); setLoading(false); setLoaded(false); setRows([]); setSelected([]);
    queueRequest.current = undefined; setConfirming(false); setError('');
  };

  const load = async (nextPage: number, syncIncoming = false) => {
    if (!date) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError(''); setLoaded(false); setRows([]); setSelected([]); setConfirming(false);
    queueRequest.current = undefined;
    const [startDate, endDate] = range(period, date);
    try {
      let result: { data: IncomingTransferPreview[]; total: number; pageSize: number };
      if (direction === 'incoming') {
        if (syncIncoming) {
          for (const window of invoiceDateWindows(startDate, endDate)) {
            if (controller.signal.aborted) return;
            const synced = await api.syncIncomingDocuments({ preset: 'CUSTOM', ...window }, controller.signal);
            if (!synced.success || !synced.result) throw new Error(synced.message || 'Gelen faturalar alınamadı.');
          }
        }
        result = await api.getIncomingTransferPreview({ startDate, endDate, supplier: supplier.trim(), documentNo: number.trim(), page: nextPage }, controller.signal);
      } else {
        const documents = new Map<string, IncomingTransferPreview>();
        const windows = new Map<string, InvoiceDateRange>();
        for (const window of invoiceDateWindows(startDate, endDate)) {
          if (controller.signal.aborted) return;
          const response = await api.getCompanyInvoiceHistory(window.startDate, window.endDate, controller.signal);
          for (const row of response.documents) {
            if (!row.uuid || !row.number.toUpperCase().includes(number.trim().toUpperCase()) ||
              !row.receiver.toLocaleLowerCase('tr-TR').includes(supplier.trim().toLocaleLowerCase('tr-TR'))) continue;
            const state = row.erpState === 'EXISTS' ? 'done' : row.transferable && row.erpState === 'MISSING' ? 'ready' : 'review';
            documents.set(row.uuid, { id: row.uuid, number: row.number, date: row.date, supplier: row.receiver,
              currency: '', declared: null, computed: null, state, revision: null,
              issue: state === 'done' ? 'ERP’de mevcut' : row.erpState === 'CONFLICT' ? 'ERP kaydıyla çakışıyor' : row.status,
              suggestion: state === 'ready' ? 'XML, belge türü ve alıcı cari kartı aktarımda doğrulanacak.' : '' });
            windows.set(row.uuid, window);
          }
        }
        if (controller.signal.aborted) return;
        outgoingWindows.current = windows;
        const list = [...documents.values()].sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
        result = { data: list.slice((nextPage - 1) * 20, nextPage * 20), total: list.length, pageSize: 20 };
      }
      if (controller.signal.aborted) return;
      setRows(result.data); setTotal(result.total); setPage(nextPage); setPages(Math.max(1, Math.ceil(result.total / result.pageSize))); setLoaded(true);
      // 2026-12-20: Otomatik Toplu Aktarım (gömülü) modunda liste yüklendiğinde
      // doğrudan aktarılabilir (ready) belgeler kendiliğinden seçilir; eşleştirme
      // gerekenler (review) kullanıcı tarafından işaretlenir.
      if (embeddedTransfer) {
        setSelected(result.data.filter(row => row.state === 'ready').map(row => row.id));
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Önizleme yüklenemedi.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const submit = async () => {
    if (!selected.length || !confirming || posting || !activeTenantId) return;
    setPosting(true); setError('');
    try {
      const items: TransferItem[] = selected.map(id => {
        if (direction === 'incoming') {
          const revision = rows.find(row => row.id === id)?.revision;
          if (revision) return { id, revision };
        } else {
          const window = outgoingWindows.current.get(id);
          if (window) return { id, ...window };
        }
        throw new Error('Belge seçimi değişti. Önizlemeyi yenileyin.');
      });
      queueRequest.current ??= crypto.randomUUID();
      const result = await api.queueInvoiceTransfer({ direction, items, requestId: queueRequest.current, tenantId: activeTenantId });
      setCurrentJob(result.job);
      resetPreview();
      setTab('queue');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kuyruk kaydı doğrulanamadı. Aynı seçimi yeniden deneyin.');
    } finally { setPosting(false); }
  };

  const go = (view: Parameters<typeof setActiveView>[0], action?: () => void) => {
    if (!canAccessModule(view)) return;
    dialog.current?.close();
    setActiveView(view);
    action?.();
  };

  const downloadPreview = () => {
    const cell = (value: string) => '"' + value.replace(/^[\s]*[=+@-]/, match => "'" + match).replaceAll('"', '""') + '"';
    const entries = [['Fatura', 'Tarih', 'Cari', 'Para birimi', 'XML tutarı', 'Hesaplanan', 'Durum', 'Sorun', 'Öneri'],
      ...rows.map(row => [row.number, row.date, row.supplier, row.currency, amount(row.declared), amount(row.computed),
        status[row.state], row.issue, row.suggestion])];
    const url = URL.createObjectURL(new Blob(['\uFEFF', entries.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = `fatura-aktarim-sayfa-${page}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!activeTenantId || (transferShortcut && (!canTransfer || !canPost))) return null;
  if (embeddedTransfer && (!canTransfer || !canPost)) return <p role="status">Fatura aktarımı için e-Fatura ve ERP fatura oluşturma yetkisi gerekir.</p>;
  const ready = rows.filter(row => row.state === 'ready');
  const selectable = embeddedTransfer ? rows.filter(row => row.state === 'ready' ||
    (row.state === 'review' && (row.matching?.party || row.matching?.lines.length))) : ready;
  const allSelected = selectable.length > 0 && selectable.every(row => selected.includes(row.id));
  const selectPage = (checked: boolean) => setSelected(checked ? selectable.map(row => row.id) : []);
  const beginTransfer = () => {
    if (!openMatching) { setConfirming(true); return; }
    const documents = rows.filter(row => selected.includes(row.id)).map(row => ({
      id: row.id, number: row.number, party: row.supplier, date: row.date, sourceDates: outgoingWindows.current.get(row.id),
    }));
    openMatching(direction, documents, {
      onQueued: (job, approved, remaining) => {
        setCurrentJob(job);
        if (remaining) {
          setSelected(previous => previous.filter(id => !approved.has(id)));
          setRows(previous => previous.filter(row => !approved.has(row.id)));
        } else {
          resetPreview();
          setTab('queue');
        }
      },
    });
  };
  const content = <>
      <div className="operations-head"><h2 id={headingId}>{embeddedTransfer ? 'Otomatik Toplu Fatura Aktarımı' : 'İŞBEY İşlem Asistanı'}</h2>
        {!embeddedTransfer && <button type="button" onClick={() => dialog.current?.close()} aria-label="Kapat" disabled={posting}><X size={18} /></button>}</div>
      <nav className="operations-tabs" aria-label="Asistan bölümleri">
        {!embeddedTransfer && <button type="button" aria-pressed={tab === 'work'} onClick={() => setTab('work')} disabled={posting}>İşlemler</button>}
        {!embeddedTransfer && canAccessModule('ai') && <button type="button" aria-pressed={tab === 'chat'} onClick={() => setTab('chat')} disabled={posting}>Yapay zekâ sohbeti</button>}
        {canTransfer && <button type="button" aria-pressed={tab === 'transfer'} onClick={() => setTab('transfer')} disabled={posting}>Toplu fatura aktarımı</button>}
        {canTransfer && canPost && <button type="button" aria-pressed={tab === 'queue'} onClick={() => setTab('queue')} disabled={posting}>İş kuyruğu</button>}
        {!embeddedTransfer && <button type="button" aria-pressed={tab === 'law'} onClick={() => setTab('law')} disabled={posting}>Mevzuat rehberi</button>}
      </nav>
      {tab === 'chat' && canAccessModule('ai') && <OperationsChat />}
      {tab === 'work' && <div className="operations-actions">
        {canPost && canAccessModule('satis') && <button type="button" onClick={() => go('satis', () => setIsNewInvoiceModalOpen(true))}>Satış faturası hazırla</button>}
        {canPost && canAccessModule('alis') && <button type="button" onClick={() => go('alis', () => setIsNewInvoiceModalOpen(true))}>Alış faturası hazırla</button>}
        {hasPermission('cash.create', 'CASH') && canAccessModule('kasa') && <button type="button" onClick={() => go('kasa', () => setIsFastPaymentOpen(true))}>Ödeme gir</button>}
        {hasPermission('cash.create', 'CASH') && canAccessModule('kasa') && <button type="button" onClick={() => go('kasa', () => setIsFastCollectionOpen(true))}>Tahsilat gir</button>}
        {canAccessModule('raporlar') && <button type="button" onClick={() => go('raporlar')}>Rapor hazırla</button>}
        {canAccessModule('edonusum') && <button type="button" onClick={() => go('edonusum')}>Giden e-Faturalar</button>}
      </div>}
      {(open || embeddedTransfer) && tab === 'queue' && <TransferQueuePanel initial={currentJob} refresh={triggerRefresh} />}
      {tab === 'law' && <div className="operations-guide">{guides.map(guide =>
        <section key={guide.title}><h3>{guide.title}</h3><p>{guide.text}</p><a href={guide.url} target="_blank" rel="noreferrer">{guide.source}</a></section>
      )}</div>}
      {tab === 'transfer' && canTransfer && <div className="operations-content" inert={matchingOpen}>
        <h3>{direction === 'incoming' ? 'Gelen e-Faturaları alışa aktar' : 'Giden e-Faturaları ERP’ye aktar'}</h3>
        <form className="operations-filters" onSubmit={event => { event.preventDefault(); void load(1); }}>
          <label>Yön<select aria-label="Yön" value={direction} onChange={event => { setDirection(event.target.value as typeof direction); resetPreview(); }} disabled={posting}>
            <option value="incoming">Gelen</option><option value="outgoing">Giden</option>
          </select></label>
          <label>Dönem<select aria-label="Dönem" value={period} onChange={event => { setPeriod(event.target.value as Period); resetPreview(); }} disabled={posting}>
            {Object.entries(periods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Dönem tarihi<input type="date" value={date} required onChange={event => { setDate(event.target.value); resetPreview(); }} disabled={posting} /></label>
          <label>{direction === 'incoming' ? 'Cari adı veya VKN/TCKN' : 'Alıcı adı'}<input value={supplier} maxLength={120} onChange={event => { setSupplier(event.target.value); resetPreview(); }} disabled={posting} /></label>
          <label>Fatura numarası<input value={number} maxLength={80} onChange={event => { setNumber(event.target.value); resetPreview(); }} disabled={posting} /></label>
          <button type="submit" disabled={loading || posting}>Önizle</button>
        </form>
        {embeddedTransfer && direction === 'incoming' && <button type="button" disabled={loading || posting || !date} onClick={() => void load(1, true)}>Entegratörden Çek ve Önizle</button>}
        {loading && <p role="status">Belgeler kontrol ediliyor…</p>}
        {error && <p role="alert" className="operations-error">{error}</p>}
        {loaded && <>
          <p role="status">{total} belge · Bu sayfada {ready.length} aktarıma hazır</p>
          {rows.length > 0 && <div className="operations-table"><table>
            <thead><tr><th>{canPost && <input type="checkbox" aria-label={embeddedTransfer ? 'Bu sayfadaki uygun belgeleri seç' : 'Bu sayfadaki hazır belgeleri seç'} checked={allSelected} disabled={!selectable.length || posting || confirming} onChange={event => selectPage(event.target.checked)} />}</th><th>Fatura ve cari</th><th>Tutar</th><th>Durum ve öneri</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.id}>
              <td>{selectable.includes(row) && canPost && <input type="checkbox" aria-label={row.number + ' seç'} checked={selected.includes(row.id)} disabled={posting || confirming}
                onChange={event => setSelected(previous => event.target.checked ? [...previous, row.id] : previous.filter(id => id !== row.id))} />}</td>
              <td><strong>{row.number}</strong><small>{row.date.slice(0, 10)} · {row.supplier}</small></td>
              <td>{amount(row.declared)} {row.currency}
                {row.exchangeRate != null && <small>XML kuru {row.exchangeRate.toLocaleString('tr-TR', { maximumFractionDigits: 8 })} · XML karşılığı {amount(row.declaredTry ?? null)} TL</small>}
                {row.computed !== null && (row.exchangeRate != null || row.computed !== row.declared) && <small>Hesaplanan {amount(row.computed)} TL</small>}</td>
              <td><strong>{status[row.state]}</strong><small>{row.issue}{row.suggestion && ' · ' + row.suggestion}</small>
                {row.newSupplier && <small>Yeni cari · {row.newSupplier}</small>}
                {row.newProducts?.map(product => <small key={product.code}>Yeni stok · {product.name} ({product.code})</small>)}</td>
            </tr>)}</tbody>
          </table></div>}
          <div className="operations-footer">
            {canPost && selectable.length > 0 && <button type="button" disabled={posting || confirming}
              onClick={() => selectPage(!allSelected)}>
              {allSelected ? 'Seçimi temizle' : 'Bu sayfadaki uygun faturaları seç'}
            </button>}
            <button type="button" disabled={page <= 1 || posting || confirming} onClick={() => void load(page - 1)}>Önceki</button>
            <span>{page} / {pages}</span>
            <button type="button" disabled={page >= pages || posting || confirming} onClick={() => void load(page + 1)}>Sonraki</button>
            {rows.length > 0 && <button type="button" onClick={downloadPreview}>Sayfa raporunu indir</button>}
            {canPost && !confirming && <button type="button" className="operations-primary" disabled={!selected.length || posting} onClick={beginTransfer}>Seçilenleri işle ({selected.length})</button>}
          </div>
          {confirming && <div className="operations-confirm">
            <p>{direction === 'incoming' ? `${selected.length} alış faturası ve ilgili stok ile cari hareketi oluşacak.`
              : `${selected.length} giden fatura ERP kaydı için doğrulanacak.`}</p>
            {direction === 'incoming' && rows.some(row => selected.includes(row.id) && (row.newSupplier || row.newProducts?.length)) &&
              <p>Önizlemede gösterilen eksik cari ve stok kartları da açılacak.</p>}
            {direction === 'incoming' && rows.some(row => selected.includes(row.id) && row.exchangeRate != null) &&
              <p>Dövizli alışlar XML kuru ile TL borç olarak kaydedilecek. Kasa ödemesi oluşturulmayacak.</p>}
            <button type="button" disabled={posting} onClick={() => { setConfirming(false); queueRequest.current = undefined; }}>Vazgeç</button>
            <button type="button" disabled={posting} className="operations-primary" onClick={() => void submit()}>{posting ? 'İşleniyor…' : 'Onayla ve aktar'}</button>
          </div>}
        </>}
      </div>}
  </>;
  if (embeddedTransfer) return <div className="view-content-container"><section className="operations-dialog operations-inline" aria-labelledby={headingId}>{content}</section></div>;
  return <>
    <button className={transferShortcut ? 'btn btn-secondary btn-sm' : 'operations-launch'} type="button"
      onClick={() => { if (transferShortcut) setTab('transfer'); dialog.current?.showModal(); setOpen(true); }}
      aria-label={transferShortcut ? 'Toplu fatura aktarımını aç' : 'İŞBEY İşlem Asistanı'}>
      {transferShortcut ? 'Toplu Fatura Aktar' : <><Bot size={19} /><span>Asistan</span></>}
    </button>
    <dialog ref={dialog} className="operations-dialog" aria-labelledby={headingId} onCancel={event => { if (posting) event.preventDefault(); }} onClose={() => setOpen(false)}>{content}</dialog>
  </>;
}

function OperationsChat() {
  type Message = { role: 'user' | 'assistant'; content: string };
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [sources, setSources] = useState<{ label: string; url: string }[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);

  const submit = async () => {
    const content = question.trim();
    if (!content || pending) return;
    const controller = new AbortController();
    request.current = controller;
    const history: Message[] = [...messages.slice(-8), { role: 'user', content }];
    setError(''); setPending(true);
    try {
      const response = await api.askOperationsAssistant(history, controller.signal);
      if (controller.signal.aborted) return;
      setMessages([...history, { role: 'assistant', content: response.answer }]);
      setSources(response.sources); setQuestion('');
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Asistan yanıtı alınamadı.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  };

  return <div className="operations-content">
    <p>Fatura, aktarım, ödeme ve mevzuat hakkında soru sorun. Yazdığınız metin yapay zekâ sağlayıcısına gönderilir. VKN/TCKN, parola veya banka bilgisi yazmayın.</p>
    {messages.length > 0 && <div className="operations-chat-log" role="log" aria-label="Asistan sohbeti">
      {messages.map((message, index) => <section key={index}><strong>{message.role === 'user' ? 'Siz' : 'Asistan'}</strong><p>{message.content}</p></section>)}
    </div>}
    {sources.length > 0 && <ul>{sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></li>)}</ul>}
    <form className="operations-chat-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label htmlFor="operations-question">Sorunuz</label>
      <textarea id="operations-question" value={question} onChange={event => setQuestion(event.target.value)} maxLength={2000} rows={3} disabled={pending} />
      <div><button className="operations-primary" disabled={pending || !question.trim()} type="submit">{pending ? 'Yanıt hazırlanıyor…' : 'Sor'}</button></div>
    </form>
    {error && <p role="alert" className="operations-error">{error}</p>}
  </div>;
}

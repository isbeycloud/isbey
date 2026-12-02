import { useEffect, useRef, useState } from 'react';
import { Search, WandSparkles } from 'lucide-react';
import type { IncomingTransferPreview, InvoiceCardMatches, InvoiceMatchingReview, InvoiceMatchReason } from '../../../types/invoiceTransfer';
import { api } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import { canMatchInvoiceCustomer, canMatchInvoiceProduct, invoiceTaxIdentifiers } from '../../../utils/invoiceCardMatching';
import type { InvoiceDateRange } from '../../../utils/invoiceDateRanges';
import type { TransferItem, TransferJob } from '../../../types/transferJob';
import type { InvoiceMatchingDocument, InvoiceTransferDirection, InvoiceTransferDraft } from '../../../utils/invoiceTransferDraft';
import { Modal } from '../../common/Modal';
import './EServicePanels.css';

type MatchCallbacks = {
  onQueued: (job: TransferJob, approvedIds: Set<string>, remaining: number) => void;
  onPreview?: (previews: IncomingTransferPreview[]) => void;
};

export type OpenInvoiceMatching = (direction: InvoiceTransferDirection, documents: InvoiceMatchingDocument[], callbacks: MatchCallbacks) => void;
const formatAmount = (value: number) => value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const matchReasonLabels: Record<InvoiceMatchReason, string> = {
  'tax-id': 'VKN/TCKN eşleşmesi',
  'product-code': 'Kod/barkod eşleşmesi',
  history: 'Önceki onaylı eşleşme',
  'name-unit': 'Ürün adı ve birim eşleşmesi',
  manual: 'Seçim doğrulandı',
};

export function InvoiceTransferMatchModal({ draft, tenantId, onDraft, onQueued, onPreview }: {
  draft: InvoiceTransferDraft;
  tenantId: string;
  onDraft: (draft?: InvoiceTransferDraft) => void;
} & MatchCallbacks) {
  const { canAccessModule } = useAuth();
  const { direction, documents: pending } = draft;
  const matches = new Map(draft.matches);
  const [previews, setPreviews] = useState<IncomingTransferPreview[]>([]);
  const [dirty, setDirty] = useState(() => new Set(pending.map(document => document.id)));
  const [operation, setOperation] = useState<'preview' | 'robot' | 'queue'>();
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const action = useRef<AbortController | undefined>(undefined);

  const run = async (kind: NonNullable<typeof operation>, work: (signal: AbortSignal) => Promise<void>) => {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setOperation(kind); setMessage(undefined);
    try { await work(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) setMessage({ text: error instanceof Error ? error.message : 'İşlem tamamlanamadı.', error: true });
    } finally {
      if (action.current === controller) action.current = undefined;
      if (!controller.signal.aborted) setOperation(undefined);
    }
  };

  const applyQueued = (job: TransferJob, submitted: InvoiceTransferDraft, ids: string[]) => {
    const approved = new Set(ids);
    const documents = submitted.documents.filter(doc => !approved.has(doc.id));
    onQueued(job, approved, documents.length);
    if (!documents.length) { onDraft(); return; }
    const remaining = { ...submitted, documents, matches: submitted.matches.filter(([id]) => !approved.has(id)), submission: undefined };
    onDraft(remaining);
    setPreviews(previews.filter(row => !approved.has(row.id)));
    setDirty(previous => new Set([...previous].filter(id => !approved.has(id))));
    setMessage({ text: `${approved.size} fatura aktarım kuyruğuna alındı.` });
    return remaining;
  };

  const validate = (robot = false) => void run(robot ? 'robot' : 'preview', async signal => {
    let current = draft;
    if (draft.submission) {
      const { job } = await api.getTransferJob(draft.submission.id, signal);
      if (signal.aborted) return;
      if (job?.direction === direction) {
        const remaining = applyQueued(job, draft, draft.submission.documentIds);
        if (!remaining) return;
        current = remaining;
      }
    }
    const currentMatches = new Map(current.matches);
    const toCheck = !robot && dirty.size ? dirty : new Set(current.documents.map(document => document.id));
    const windows = new Map<string, { dates: InvoiceDateRange; documents: InvoiceMatchingDocument[] }>();
    for (const document of current.documents.filter(doc => toCheck.has(doc.id))) {
      const dates = direction === 'incoming' ? { startDate: '', endDate: '' } : document.sourceDates;
      if (!dates) throw new Error('Sorgu tarihleri değişti. Belge listesini yenileyin.');
      const key = JSON.stringify(dates);
      const existing = windows.get(key);
      if (existing) existing.documents.push(document);
      else windows.set(key, { dates, documents: [document] });
    }
    const checked = new Map(previews.filter(row => !toCheck.has(row.id)).map(row => [row.id, row]));
    for (const { dates, documents } of windows.values()) {
      const result = await api.previewInvoiceTransfer({ direction, tenantId, ...dates,
        ...(robot ? { robot } : {}), documents: documents.map(doc => ({ id: doc.id, matches: currentMatches.get(doc.id) })) }, signal);
      if (signal.aborted) return;
      for (const row of result.data) checked.set(row.id, row);
    }
    const results: IncomingTransferPreview[] = current.documents.map(doc => checked.get(doc.id) ?? {
      id: doc.id, number: doc.number || doc.id, supplier: doc.party || '', date: doc.date || '', currency: '', declared: null, computed: null,
      state: 'review', revision: null, issue: 'Belge önizlemesi alınamadı.', suggestion: '',
    });
    if (robot) {
      let count = 0;
      for (const { id, robotMatches } of results) {
        if (!robotMatches) continue;
        const existing = currentMatches.get(id) ?? {};
        const customerId = existing.customerId || robotMatches.customerId;
        const additions = robotMatches.lines?.filter(line => !existing.lines?.some(link => link.lineNo === line.lineNo)) ?? [];
        if (customerId === existing.customerId && !additions.length) continue;
        currentMatches.set(id, { customerId, lines: [...(existing.lines ?? []), ...additions] });
        count += additions.length + Number(customerId !== existing.customerId);
      }
      if (count) onDraft({ ...current, matches: [...currentMatches], submission: current.submission && { ...current.submission, edited: true } });
      setMessage({ text: count ? `${count} yeni kart eşleşmesi taslağa eklendi.` : 'Yeni kart eşleşmesi bulunamadı.' });
    }
    setPreviews(results); setDirty(new Set()); onPreview?.(results);
  });

  useEffect(() => {
    validate();
    return () => {
      action.current?.abort();
      action.current = undefined;
    };
    // The initial selection is fixed for this dialog. Edits validate on demand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direction, tenantId]);

  const available = previews.filter(row => row.state === 'ready' && row.revision);
  const submit = () => void run('queue', async signal => {
    if (!available.length || dirty.size) return;
    const previous = draft.submission;
    if (previous) {
      const { job } = await api.getTransferJob(previous.id, signal);
      if (signal.aborted) return;
      if (job?.direction === direction) { applyQueued(job, draft, previous.documentIds); return; }
    }
    const byId = new Map(pending.map(doc => [doc.id, doc]));
    const items: TransferItem[] = available.map(row => ({ id: row.id, revision: row.revision!,
      ...(direction === 'outgoing' ? byId.get(row.id)!.sourceDates : {}), matches: matches.get(row.id) }));
    const documentIds = items.map(row => row.id);
    const id = !previous?.edited && previous?.documentIds.length === documentIds.length && previous.documentIds.every((value, index) => value === documentIds[index])
      ? previous.id : crypto.randomUUID();
    const submitted = { ...draft, submission: { id, documentIds } };
    onDraft(submitted);
    const result = await api.queueInvoiceTransfer({ direction, tenantId, items, requestId: id });
    if (!signal.aborted) applyQueued(result.job, submitted, documentIds);
  });

  const pause = () => { if (!operation) onDraft({ ...draft, open: false }); };
  return <Modal isOpen title="Fatura eşleştirme ve aktarım" size="large" onClose={pause}
    footer={<>
      <button type="button" className="btn btn-secondary" disabled={!!operation} onClick={pause}>Taslağı sakla ve kapat</button>
      <button type="button" className="btn btn-secondary" disabled={!!operation} onClick={() => validate()}>
        {operation === 'preview' ? 'Eşleşmeler doğrulanıyor…' : 'Eşleşmeleri doğrula'}
      </button>
      <button type="button" className="btn btn-primary" disabled={!!operation || !!dirty.size || !available.length} onClick={submit}>
        {operation === 'queue' ? 'Kuyruğa alınıyor…' : `Onayla ve aktar (${available.length})`}
      </button>
    </>}>
    {direction === 'outgoing' && (canAccessModule('cari') || canAccessModule('stok')) && (
      <button type="button" className="btn btn-secondary" disabled={!!operation} onClick={() => validate(true)}>
        <WandSparkles size={16} />
        {operation === 'robot' ? 'Eşleştirme robotu çalışıyor…' : 'Eşleştirme robotunu çalıştır'}
      </button>
    )}
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    <p role="status">{operation === 'preview' || operation === 'robot' ? 'Faturalar ve kartlar kontrol ediliyor…' : dirty.size ? 'Aktarmadan önce eşleşmeleri doğrulayın.'
      : `${available.length} / ${previews.length} fatura aktarıma hazır.`}</p>
    <p>{direction === 'incoming' ? 'Hazır belgeler alış faturası olarak kaydedilir ve stok ile cari hareketi oluşturur.'
      : 'Hazır belgeler satış faturası olarak kaydedilir ve cari alacak oluşturur.'}</p>
    <InvoiceTransferMatches previews={previews} matches={matches} direction={direction} busy={!!operation}
      onChange={(id, selection) => {
        matches.set(id, selection);
        onDraft({ ...draft, matches: [...matches], submission: draft.submission && { ...draft.submission, edited: true } });
        setDirty(previous => new Set(previous).add(id));
      }} />
  </Modal>;
}

type Picker = { document: string; kind: 'party'; taxNumber: string } |
  { document: string; kind: 'product'; lineNo: string; unit: string };
type CardOption = { id: string; title: string; code: string; detail: string };
type Props = {
  previews: IncomingTransferPreview[];
  matches: ReadonlyMap<string, InvoiceCardMatches>;
  direction: 'incoming' | 'outgoing';
  busy: boolean;
  onChange: (id: string, matches: InvoiceCardMatches) => void;
};

function InvoiceTransferMatches({ previews, matches, direction, busy, onChange }: Props) {
  const { canAccessModule } = useAuth();
  const [picker, setPicker] = useState<Picker>();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<CardOption[]>();
  const [selectedLabels, setSelectedLabels] = useState(new Map<string, string>());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const currentSearch = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => currentSearch.current?.abort(), []);

  const togglePicker = (target: Picker) => {
    currentSearch.current?.abort();
    setQuery(''); setOptions(undefined); setError(''); setLoading(false); setPicker(target);
  };

  const search = async () => {
    if (!picker || !query.trim()) return;
    currentSearch.current?.abort();
    const controller = new AbortController();
    currentSearch.current = controller;
    const { signal } = controller;
    setOptions(undefined); setError(''); setLoading(true);
    try {
      let cards: CardOption[];
      if (picker.kind === 'party') {
        const { customers } = await api.getCustomers({ search: query.trim() }, signal);
        cards = customers.filter(card => canMatchInvoiceCustomer(card, picker.taxNumber)).map(card =>
          ({ id: card.id, title: card.title, code: card.code, detail: invoiceTaxIdentifiers(card).join(' / ') }));
      } else {
        const { products } = await api.getProducts({ search: query.trim() }, signal);
        cards = products.filter(card => canMatchInvoiceProduct(card, picker.unit)).map(card =>
          ({ id: card.id, title: card.name, code: card.code, detail: card.unit }));
      }
      if (!signal.aborted) setOptions(cards.slice(0, 50));
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Kartlar yüklenemedi.');
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const choose = (target: Picker, option?: CardOption) => {
    const previous = matches.get(target.document) ?? {};
    if (target.kind === 'party') onChange(target.document, { ...previous, customerId: option?.id });
    else {
      const lines = previous.lines?.filter(row => row.lineNo !== target.lineNo) ?? [];
      if (option) lines.push({ lineNo: target.lineNo, productId: option.id });
      onChange(target.document, { ...previous, lines });
    }
    if (option) setSelectedLabels(labels => new Map(labels).set(option.id, `${option.code} · ${option.title}`));
    currentSearch.current?.abort();
    setPicker(undefined);
  };

  const pickerPanel = (target: Picker) => {
    if (picker?.document !== target.document || picker.kind !== target.kind ||
        (picker.kind === 'product' && target.kind === 'product' && picker.lineNo !== target.lineNo)) return null;
    const label = target.kind === 'party' ? 'Cari kartı ara' : 'Stok kartı ara';
    return <div className="invoice-match-search">
      <form className="e-service-toolbar" onSubmit={event => { event.preventDefault(); void search(); }}>
        <input className="form-input" aria-label={label} value={query} maxLength={120}
          placeholder={target.kind === 'party' ? 'Cari kodu, unvan veya VKN/TCKN' : 'Stok kodu, ürün adı veya barkod'}
          onChange={event => setQuery(event.target.value)} autoFocus disabled={busy} />
        <button className="btn btn-secondary btn-sm" disabled={loading || busy || !query.trim()}><Search size={14} /> Ara</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Kartlar aranıyor…</p>}
      {options && (options.length ? <ul aria-label={`${label} sonuçları`}>
        {options.map(option => <li key={option.id}>
          <span><strong>{option.title}</strong><small>{option.code}{option.detail && ` · ${option.detail}`}</small></span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => choose(target, option)}>Seç</button>
        </li>)}
      </ul> : <p role="status">Uygun kart bulunamadı.</p>)}
    </div>;
  };

  const controls = (target: Picker, id?: string) => <div className="e-service-toolbar">
    <button type="button" className="btn btn-secondary btn-sm" onClick={() => togglePicker(target)}
      disabled={busy || !canAccessModule(target.kind === 'party' ? 'cari' : 'stok')}>
      {target.kind === 'party' ? 'Cari seç' : 'Ürün seç'}
    </button>
    {id && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => choose(target)}>Seçimi kaldır</button>}
  </div>;

  const sourceProduct = (docId: string, line: InvoiceMatchingReview['lines'][number]) => {
    const target: Picker = { document: docId, kind: 'product', lineNo: line.lineNo, unit: line.unit };
    const id = matches.get(docId)?.lines?.find(link => link.lineNo === line.lineNo)?.productId;
    const label = id ? selectedLabels.get(id) || line.matchedLabel || 'Kayıtlı seçim' : line.matchedLabel;
    return <div className="invoice-match-entry" key={line.lineNo}>
      <div className="invoice-match-entry-header">
        <div><strong>{line.lineNo}. {line.name}</strong><small>{[line.code, line.unit].filter(Boolean).join(' · ')}</small></div>
        {controls(target, id)}
      </div>
      {label && <small>{id ? 'Seçilen stok kartı' : 'Stok kartı'} · {label}{line.matchedBy && ` · ${matchReasonLabels[line.matchedBy]}`}</small>}
      {line.issue && <small>{line.issue}</small>}
      {!id && line.canCreate && <small>Aktarım onayında yeni stok kartı oluşturulur.</small>}
      {pickerPanel(target)}
    </div>;
  };

  return <div className="invoice-match-documents">
    {previews.map(preview => {
      const party = preview.matching?.party;
      const target: Picker = { document: preview.id, kind: 'party', taxNumber: party?.taxNumber || '' };
      const customerId = matches.get(preview.id)?.customerId;
      const customerLabel = customerId ? selectedLabels.get(customerId) || party?.matchedLabel || 'Kayıtlı seçim' : party?.matchedLabel;
      const lines = preview.matching?.lines ?? [];
      return <section key={preview.id} aria-label={`Fatura ${preview.number}`} className="invoice-match-document">
        <header className="invoice-match-entry-header">
          <div><strong>{preview.number}</strong><small>{[preview.supplier, preview.date].filter(Boolean).join(' · ')}</small>
            {preview.declared !== null && <small>{formatAmount(preview.declared)} {preview.currency}</small>}
            {preview.declaredTry != null && preview.exchangeRate != null && <small>
              XML kuru {preview.exchangeRate.toLocaleString('tr-TR', { maximumFractionDigits: 8 })} · {formatAmount(preview.declaredTry)} TL
            </small>}
            {preview.computed !== null && preview.computed !== (preview.declaredTry ?? preview.declared) &&
              <small>Hesaplanan {formatAmount(preview.computed)} TL</small>}
          </div>
          <span className={`badge badge-${preview.state === 'review' ? 'warning' : 'success'}`}>{preview.issue}</span>
        </header>
        {preview.suggestion && <p>{preview.suggestion}</p>}
        {party && <div className="invoice-match-entry">
          <div className="invoice-match-entry-header">
            <div><strong>{direction === 'incoming' ? 'Tedarikçi' : 'Alıcı'} · {party.title || '—'}</strong><small>{party.taxNumber}</small></div>
            {controls(target, customerId)}
          </div>
          {customerLabel && <small>{customerId ? 'Seçilen cari' : 'Cari kartı'} · {customerLabel}{party.matchedBy && ` · ${matchReasonLabels[party.matchedBy]}`}</small>}
          {party.issue && <small>{party.issue}</small>}
          {!customerId && party.canCreate && <small>Aktarım onayında yeni cari kartı oluşturulur.</small>}
          {pickerPanel(target)}
        </div>}
        {lines.map(line => sourceProduct(preview.id, line))}
      </section>;
    })}
  </div>;
}

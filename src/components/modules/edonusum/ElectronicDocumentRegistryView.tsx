import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDownToLine, BarChart3, Eye, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { electronicDocumentSections, type DespatchSection, type ElectronicDocumentSection, type HizliProviderDocumentList, type HizliProviderDocumentRow, type ProviderTransferState } from '../../../data/hizliBilisimNavigation';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { api, ApiError } from '../../../services/api';
import type { Invoice, ParsedUblDocument } from '../../../types';
import { invoiceDateWindows, recentInvoiceDates } from '../../../utils/invoiceDateRanges';
import type { IncomingTransferPreview } from '../../../types/invoiceTransfer';
import { TRANSFER_SELECTION_LIMIT, type TransferItem, type TransferJob } from '../../../types/transferJob';
import { invoiceTransferDraftKey, readInvoiceTransferDraft, writeInvoiceTransferDraft, type InvoiceTransferDraft, type InvoiceTransferMode } from '../../../utils/invoiceTransferDraft';
import { allowsElectronicService } from '../../../data/serviceAccess';
import { Modal } from '../../common/Modal';
import { TransferQueuePanel } from '../ai/TransferQueuePanel';
import { OperationsAssistant } from '../ai/OperationsAssistant';
import { HizliTenantConnectionSettings } from '../ayarlar/HizliTenantConnectionSettings';
import { InvoiceHistory } from './InvoiceHistory';
import { InvoiceTransferMatchModal, type OpenInvoiceMatching } from './InvoiceTransferMatches';
import { ProviderDocumentViewer } from './ProviderDocumentViewer';
import { WaybillViewerModal } from '../irsaliye/WaybillViewerModal';
import { OfficialEInvoiceViewerModal } from './OfficialEInvoiceViewerModal';
import { AutoTransferPanel } from './AutoTransferPanel';
import { HizliSpecialDocumentsPanel } from './HizliSpecialDocumentsPanel';
import { FileText } from 'lucide-react';
import './EServicePanels.css';

const statusLabels: Record<string, string> = {
  DRAFT: 'Taslak', QUEUED: 'Kuyrukta', SENDING: 'Gönderiliyor', SENT: 'Gönderildi',
  DELIVERED: 'Teslim edildi', ACCEPTED: 'Kabul edildi', REJECTED: 'Reddedildi',
  CANCELLED: 'İptal edildi', ERROR: 'Hata', FAILED: 'Başarısız', RECEIVED: 'Alındı', REGISTERED: 'ERP kaydı',
};
const transferLabels: Record<ProviderTransferState, string> = {
  missing: 'Eşitleme gerekli', ready: 'Aktarıma hazır', review: 'İnceleme gerekli', done: 'Aktarıldı', error: 'Hata',
};
const transferBadges: Record<ProviderTransferState, string> = {
  missing: 'secondary', ready: 'info', review: 'warning', done: 'success', error: 'danger',
};
const transferFilters = { ...transferLabels, missing: 'Aktarılmadı' };
const documentDate = (value: string) => /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10).split('-').reverse().join('.') : value || '—';
const paymentFormat = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type TransferConfirmation = { rows: HizliProviderDocumentRow[]; items: TransferItem[]; previews: IncomingTransferPreview[]; requestId: string };

export function ElectronicDocumentRegistryView({ section, inWorkspace = false, openMatching, matchingOpen = false, autoSelect = false }: {
  section: ElectronicDocumentSection; inWorkspace?: boolean; openMatching?: OpenInvoiceMatching; matchingOpen?: boolean; autoSelect?: boolean;
}) {
  const { activeTenantId } = useApp();
  const { user } = useAuth();
  return <ElectronicDocumentList key={`${activeTenantId}:${user?.id}:${section}:${autoSelect ? 'auto' : 'manual'}`} section={section} inWorkspace={inWorkspace}
    openMatching={openMatching} matchingOpen={matchingOpen} autoSelect={autoSelect} />;
}

export function InvoiceImportModal({ section, onClose }: {
  section: 'incoming-invoice' | 'outgoing-invoice'; onClose: () => void;
}) {
  const { activeTenantId } = useApp();
  const { user } = useAuth();
  // 2026-12-20: içe aktarma ekranında iki toplu seçenek — Manuel (elle seç)
  // ve Otomatik (filtreye uyan tüm uygunları kendiliğinden seç).
  const [mode, setMode] = useState<'manual' | 'auto'>('manual');
  const modeBar = <div className="e-service-toolbar" role="group" aria-label="İçe aktarma seçeneği" style={{ marginBottom: '8px' }}>
    <button type="button" aria-pressed={mode === 'manual'} className={`btn btn-sm ${mode === 'manual' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('manual')}>Manuel Toplu Aktarım</button>
    <button type="button" aria-pressed={mode === 'auto'} className={`btn btn-sm ${mode === 'auto' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('auto')}>Otomatik Toplu Aktarım</button>
    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }} aria-live="polite">
      {mode === 'manual' ? 'Belgeleri elle işaretleyip aktarın.' : 'Uygun belgeler kendiliğinden seçilir.'}
    </span>
  </div>;
  return <ElectronicDocumentList key={`${activeTenantId}:${user?.id}:${section}:${mode}`} section={section} inWorkspace onClose={onClose} autoSelect={mode === 'auto'} modeBar={modeBar} />;
}

export function DespatchTransferWorkspace() {
  const [section, setSection] = useState<DespatchSection>('incoming-despatch');
  // 2026-12-20: iki toplu seçenek — Manuel (belge seç) / Otomatik (tüm uygunları seç).
  const [mode, setMode] = useState<'manual' | 'auto'>('manual');
  return <div className="view-content-container e-service-panel">
    <h1>Toplu İrsaliye Aktarımı</h1>
    <nav className="e-service-toolbar" aria-label="İrsaliye aktarım seçeneği">
      <button type="button" aria-pressed={mode === 'manual'} className={`btn ${mode === 'manual' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('manual')}>Manuel Toplu Aktarım</button>
      <button type="button" aria-pressed={mode === 'auto'} className={`btn ${mode === 'auto' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('auto')}>Otomatik Toplu Aktarım</button>
      <span style={{ fontSize: '12px', color: 'var(--text-muted)' }} aria-live="polite">
        {mode === 'manual' ? 'İrsaliyeleri elle işaretleyip aktarın.' : 'Filtreye uyan uygun irsaliyeleri tek seferde seçin.'}
      </span>
    </nav>
    <nav className="e-service-toolbar" aria-label="İrsaliye aktarım yönü">
      {(['incoming-despatch', 'outgoing-despatch'] as const).map(id => <button key={id} type="button"
        aria-pressed={section === id} className={`btn ${section === id ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setSection(id)}>{id === 'incoming-despatch' ? 'Gelen' : 'Giden'}</button>)}
    </nav>
    <ElectronicDocumentRegistryView section={section} inWorkspace autoSelect={mode === 'auto'} />
  </div>;
}

export function InvoiceTransferWorkspace() {
  const { activeTenantId } = useApp();
  const { user, canAccessModule } = useAuth();
  const scope = invoiceTransferDraftKey(user?.id, activeTenantId);
  if (!scope || !activeTenantId || !canAccessModule('faturalar') || !allowsElectronicService(user?.serviceModuleIds, 'EFATURA')) {
    return <p role="status">Fatura aktarımı için e-Fatura ve ERP fatura erişimi gerekir.</p>;
  }
  return <InvoiceTransferSession key={scope} draftKey={scope} tenantId={activeTenantId} />;
}

function InvoiceTransferSession({ draftKey, tenantId }: { draftKey: string; tenantId: string }) {
  const heading = useId();
  const { triggerRefresh } = useApp();
  const [draft, setDraft] = useState(() => readInvoiceTransferDraft(draftKey));
  const [mode, setMode] = useState<InvoiceTransferMode>(draft?.mode ?? 'list');
  const [section, setSection] = useState<'incoming-invoice' | 'outgoing-invoice'>(draft?.direction === 'outgoing' ? 'outgoing-invoice' : 'incoming-invoice');
  const [callbacks, setCallbacks] = useState<Parameters<OpenInvoiceMatching>[2]>();
  const [restoredJob, setRestoredJob] = useState<TransferJob>();
  const [message, setMessage] = useState('');
  const [storageError, setStorageError] = useState(false);
  const saveDraft = (next?: InvoiceTransferDraft) => {
    setStorageError(!writeInvoiceTransferDraft(draftKey, next));
    setDraft(next);
    if (!next) setCallbacks(undefined);
  };
  const openMatching: OpenInvoiceMatching = (direction, documents, handler) => {
    const existing = draft ?? readInvoiceTransferDraft(draftKey);
    if (existing) {
      setDraft(existing);
      setMessage('Yeni bir aktarım başlatmak için açık taslağı tamamlayın veya silin.');
      return;
    }
    setMessage(''); setRestoredJob(undefined); setCallbacks(handler);
    saveDraft({ id: crypto.randomUUID(), mode, direction, open: true, documents, matches: [] });
  };
  const showDraft = () => {
    if (!draft) return;
    setMode(draft.mode);
    setSection(draft.direction === 'outgoing' ? 'outgoing-invoice' : 'incoming-invoice');
    setMessage('');
    saveDraft({ ...draft, open: true });
  };
  const discardDraft = () => {
    if (!window.confirm('Bekleyen fatura seçimleri ve eşleşmeler silinsin mi?')) return;
    setMessage('');
    saveDraft();
  };
  return <section className="view-content-container e-service-panel" aria-labelledby={heading}>
    <h1 id={heading}>Toplu Fatura Aktarımı</h1>
    {/* 2026-12-20: iki toplu seçenek açıkça ayrıldı — Manuel (belge seç)
        ve Otomatik (önizlemeli, uygunların tümünü seçip tek tıkla aktarır). */}
    <nav className="e-service-toolbar" aria-label="Fatura aktarım ekranı">
      {([['list', 'Manuel Toplu Aktarım'], ['plan', 'Otomatik Toplu Aktarım']] as const).map(([value, label]) => <button key={value} type="button"
        className={`btn ${mode === value ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={mode === value} disabled={draft?.open}
        onClick={() => { if (mode !== value) { setMode(value); setCallbacks(undefined); } }}>{label}</button>)}
      <span style={{ fontSize: '12px', color: 'var(--text-muted)' }} aria-live="polite">
        {mode === 'list' ? 'Belgeleri elle işaretleyip ERP’ye aktarın.' : 'Filtreye uyan belgeleri önizleyip uygunların tümünü tek seferde seçin.'}
      </span>
    </nav>
    {draft && !draft.open && <section className="e-service-toolbar" aria-label="Bekleyen fatura aktarımı">
      <strong>{draft.documents.length} {draft.direction === 'incoming' ? 'gelen' : 'giden'} fatura taslakta</strong>
      <button type="button" className="btn btn-secondary" onClick={showDraft}>Eşleştirmeye devam et</button>
      <button type="button" className="btn btn-secondary" onClick={discardDraft}>Taslağı sil</button>
    </section>}
    {message && <p role="status">{message}</p>}
    {storageError && <p role="alert">Tarayıcı taslağı kaydedemedi. Bu sayfa açıkken eşleştirmeye devam edebilirsiniz.</p>}
    {restoredJob && <TransferQueuePanel key={restoredJob.id} initial={restoredJob} refresh={triggerRefresh} />}
    {mode === 'plan' ? <OperationsAssistant embeddedTransfer openMatching={openMatching} matchingOpen={draft?.open}
      initialDirection={draft?.direction} /> : <>
      <nav className="e-service-toolbar" aria-label="Fatura aktarım yönü">
        {(['incoming-invoice', 'outgoing-invoice'] as const).map(id => <button key={id} type="button"
          aria-pressed={section === id} className={`btn ${section === id ? 'btn-primary' : 'btn-secondary'}`} disabled={draft?.open}
          onClick={() => { if (section !== id) { setSection(id); setCallbacks(undefined); } }}>{id === 'incoming-invoice' ? 'Gelen' : 'Giden'}</button>)}
      </nav>
      <ElectronicDocumentRegistryView section={section} inWorkspace openMatching={openMatching} matchingOpen={draft?.open} />
    </>}
    {draft?.open && <InvoiceTransferMatchModal key={draft.id} draft={draft} tenantId={tenantId} onDraft={saveDraft}
      onPreview={callbacks?.onPreview} onQueued={(job, approved, remaining) => {
        if (callbacks) callbacks.onQueued(job, approved, remaining);
        else setRestoredJob(job);
      }} />}
  </section>;
}

function ElectronicDocumentList({ section, inWorkspace, onClose, openMatching, matchingOpen = false, autoSelect = false, modeBar }: {
  section: ElectronicDocumentSection; inWorkspace: boolean; onClose?: () => void; openMatching?: OpenInvoiceMatching; matchingOpen?: boolean; autoSelect?: boolean; modeBar?: ReactNode;
}) {
  const { activeTenantId: tenantId, refreshKey, triggerRefresh, openIncomingDocuments, openHizliSection } = useApp();
  const { canAccessModule } = useAuth();
  const item = electronicDocumentSections[section];
  const direction = item.direction === 'INCOMING' ? 'incoming' : 'outgoing';
  const useInvoiceCards = section === 'outgoing-invoice';
  const despatch = section === 'incoming-despatch' || section === 'outgoing-despatch';
  const jobDirection = despatch ? section : direction;
  const [result, setResult] = useState<HizliProviderDocumentList & { dates: { startDate: string; endDate: string } }>();
  const [page, setPage] = useState(1);
  const [dates, setDates] = useState(() => recentInvoiceDates(30));
  const [listRequest, setListRequest] = useState<{ dates: typeof dates; connectionRetryFor?: number }>({ dates });
  const requestedDates = listRequest.dates;
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connectionPrompt, setConnectionPrompt] = useState<{ open: boolean }>();
  const [preview, setPreview] = useState<{ tenantId?: string; row: HizliProviderDocumentRow }>();
  const [documentDetails, setDocumentDetails] = useState<Record<string, Pick<HizliProviderDocumentRow, 'lineCount' | 'payment'>>>({});
  const showDocumentDetails = useCallback((document: ParsedUblDocument) => {
    if (!document.uuid || document.kind !== 'INVOICE') return;
    const amount = document.monetaryTotals?.payableAmount;
    const payment = amount != null && Number.isFinite(amount) && /^[A-Z]{3}$/.test(document.currency)
      ? { amount, currency: document.currency } : undefined;
    setDocumentDetails(previous => ({ ...previous, [document.uuid.toLowerCase()]: { lineCount: document.lines.length, payment } }));
  }, []);
  const [erpWaybill, setErpWaybill] = useState<{ id: string; waybillNo: string } | null>(null);
  const [erpInvoice, setErpInvoice] = useState<Invoice | null>(null);
  const [filter, setFilter] = useState<keyof typeof transferFilters | ''>('');
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<TransferConfirmation>();
  const [operation, setOperation] = useState<'sync' | 'preview' | 'queue' | 'invoice' | 'import'>();
  // 2026-12-30: Eşitleme sonrası hazır hâle gelen seçili belgelerle aktarımın
  // devamı için bekleyen ETTN listesi (liste yenilemesi asenkron olduğundan).
  const [pendingImport, setPendingImport] = useState<string[] | undefined>();
  const pendingDocsRef = useRef<unknown>(null);
  const [report, setReport] = useState<{ text: string; error?: boolean }>();
  const [review, setReview] = useState<Record<string, string>>({});
  const [jobs, setJobs] = useState<TransferJob[]>([]);
  const [job, setJob] = useState<TransferJob>();
  const [showQueue, setShowQueue] = useState(false);
  // 2026-12-30: Otomatik aktarım kontrol paneli penceresi (yalnız gelen fatura).
  const [autoPanelOpen, setAutoPanelOpen] = useState(false);
  const [hizliDocsOpen, setHizliDocsOpen] = useState(false);
  const action = useRef<AbortController | undefined>(undefined);
  const autoSelectApplied = useRef<string | null>(null);
  useEffect(() => () => action.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    autoSelectApplied.current = null;
    setLoading(true);
    setError('');
    setConnectionPrompt(undefined);
    api.getHizliProviderDocuments(section, listRequest.dates, controller.signal)
      .then(response => { if (!controller.signal.aborted) setResult({ ...response, dates: listRequest.dates }); })
      .catch(reason => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : 'Belgeler yüklenemedi.');
        if (reason instanceof ApiError && reason.status === 409 &&
            (reason.code === 'HIZLI_WS_CREDENTIALS_REQUIRED' || reason.code === 'HIZLI_WS_CREDENTIALS_REJECTED')) {
          setConnectionPrompt({ open: listRequest.connectionRetryFor !== refreshKey });
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [tenantId, section, listRequest, refreshKey]);

  const current = result?.dates === requestedDates ? result : undefined;
  const transferEnabled = !!current?.transferEnabled;
  const documents = current?.documents ?? [];
  const latestResults = new Map<string, { outcome: string; message: string }>();
  for (const entry of jobs.filter(entry => entry.direction === jobDirection)) {
    for (const outcome of entry.results) {
      if (!latestResults.has(outcome.id)) latestResults.set(outcome.id, outcome);
    }
  }
  const transferStatus = (row: HizliProviderDocumentRow) => {
    const status = row.transfer;
    if (!status) return status;
    const last = latestResults.get(status.incomingId ?? row.uuid);
    // 2026-12-30: Kuyruk bu oturumda tamamlandıysa liste tazelenmeden de
    // belge "Aktarıldı" görünür (giden kartlarında işaretin kaybolmaması için).
    if (last?.outcome === 'imported' || last?.outcome === 'done') return { ...status, state: 'done' as const };
    if (status.state === 'done') return status;
    const inspected = review[row.uuid];
    if (inspected) return { ...status, state: 'review' as const, issue: inspected };
    if (last?.outcome === 'review' && status.state === 'ready') return { ...status, state: 'error' as const, issue: last.message };
    return status;
  };
  const query = search.trim().toLocaleLowerCase('tr-TR');
  const providerStatuses = [...new Set(documents.map(row => row.status).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  const providerStatusLabel = (status: string) => Object.hasOwn(statusLabels, status) ? statusLabels[status] : status || '—';
  const counts = { missing: 0, ready: 0, review: 0, done: 0, error: 0 };
  const rows = documents.filter(row => {
    const state = transferStatus(row)?.state;
    if (state) counts[state]++;
    return (!providerFilter || row.status === providerFilter)
      && [row.number, row.uuid, row.counterparty, row.counterpartyIdentifier || '', row.profile || ''].some(field => field.toLocaleLowerCase('tr-TR').includes(query))
      && (!filter || !transferEnabled || (filter === 'missing' ? state === 'missing' || state === 'ready' : state === filter));
  });
  const pageSize = 25;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  // 2026-12-20: Seçilebilir belgeler = filtreye uyan ve transferStatus'a göre
  // gerçekten 'ready' kalanlardır (önizleme incelemesi/hatası ile düşenler hariç).
  // Manuel modda seçim sayfa/filtre değişse de korunur: seçili id'ler tüm
  // belgeler içinden çözülür. Otomatik modda seçim filtre/liste ile eşitlenir.
  const allDocumentsByUuid = new Map(documents.map(row => [row.uuid, row]));
  const readyRows = [...new Map(rows.filter(row => transferStatus(row)?.state === 'ready').map(row => [row.uuid, row])).values()];
  const selectedRows = selected.map(uuid => allDocumentsByUuid.get(uuid)).filter((row): row is HizliProviderDocumentRow =>
    !!row && transferEnabled && transferStatus(row)?.state === 'ready');
  // 2026-12-30: 'missing' (henüz ERP havuzunda kayıt yok) gelen faturalar da
  // SEÇİLEBİLİR. Seçim kutusu yalnız 'ready'e basılıyordu; kullanıcı
  // "seçim yeri yok" diye bildirdi. Seçili missing belgeler önce eşitlenir
  // (yalnız o ETTN'ler), liste yenilenince aktarım akışı hazır hâle gelenlerle
  // devam eder. İrsaliye/giden yönünde missing seçimi AÇILMAZ — eşitleme ucu
  // yalnız gelen faturadadır.
  const missingSelectable = direction === 'incoming' && !despatch;
  const selectedMissingRows = (missingSelectable && transferEnabled)
    ? selected.map(uuid => allDocumentsByUuid.get(uuid)).filter((row): row is HizliProviderDocumentRow =>
        !!row && transferStatus(row)?.state === 'missing')
    : [];
  const selectedIds = new Set([...selectedRows, ...selectedMissingRows].map(row => row.uuid));
  const selectableOnPage = visibleRows.filter(row => {
    const state = transferStatus(row)?.state;
    return (state === 'ready' || (missingSelectable && state === 'missing')) && !selectedIds.has(row.uuid);
  });
  const availableOnPage = selectableOnPage;
  const atLimit = selectedIds.size >= TRANSFER_SELECTION_LIMIT;
  const readyInFilterIds = readyRows.map(row => row.uuid);

  // 2026-12-20: Otomatik Toplu Aktarım modu — filtreye uyan TÜM sayfalardaki
  // hazır belgeler liste/filtre/sayfa değiştiğinde otomatik seçilir. Seçim
  // girdi imzası değişmedikçe (kullanıcı elle seçim yaptıysa) tekrar yazılmaz.
  const autoSelectSignature = `${filter}|${providerFilter}|${query}|${readyInFilterIds.join('|')}`;
  useEffect(() => {
    if (!autoSelect || !transferEnabled || loading) return;
    if (autoSelectApplied.current === autoSelectSignature) return;
    autoSelectApplied.current = autoSelectSignature;
    setSelected(readyInFilterIds.slice(0, TRANSFER_SELECTION_LIMIT));
    if (readyInFilterIds.length > TRANSFER_SELECTION_LIMIT) {
      setReport({ text: `Otomatik mod: ilk ${TRANSFER_SELECTION_LIMIT} uygun belge seçildi. Kalanı aktarmak için filtreyi daraltın.` });
    }
  }, [autoSelect, autoSelectSignature, readyInFilterIds, transferEnabled, loading]);
  const busy = loading || !!operation || !!confirmation || matchingOpen || !!connectionPrompt?.open;

  const run = async (kind: NonNullable<typeof operation>, work: (signal: AbortSignal) => Promise<void>) => {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setOperation(kind);
    setReport(undefined);
    try { await work(controller.signal); }
    catch (reason) {
      if (!controller.signal.aborted) setReport({ text: reason instanceof Error ? reason.message : 'İşlem tamamlanamadı.', error: true });
    } finally {
      action.current = undefined;
      if (!controller.signal.aborted) setOperation(undefined);
    }
  };

  // 2026-12-30: Seçili missing belgeleri ÖNCE eşitle (yalnız o ETTN'ler),
  // sonra liste tazelenince hazır hâle gelenleri aktarım akışına ver.
  // prepare() buradan ÇAĞRILMAZ (run() kilidi) — pendingImport etkisi çözer.
  const importSelected = (ready: HizliProviderDocumentRow[], missing: HizliProviderDocumentRow[]) => void run('import', async signal => {
    const uuids = missing.map(row => row.uuid);
    for (const dates of invoiceDateWindows(requestedDates.startDate, requestedDates.endDate)) {
      if (signal.aborted) return;
      const synced = await api.syncIncomingDocuments({ ...dates, preset: 'CUSTOM', uuids }, signal);
      if (!synced.success || !synced.result) throw new Error(synced.message || 'Seçili faturalar eşitlenemedi.');
    }
    if (signal.aborted) return;
    pendingDocsRef.current = documents;
    setPendingImport(uuids);
    setReport({ text: 'Seçili faturalar eşitlendi; aktarım için hazırlanıyor…' });
    triggerRefresh();
  });

  // 2026-12-30: Liste tazelendiğinde bekleyen seçili belgeleri çöz — hazır ve
  // incomingId'li olanlar aktarım akışına girer; çözülemeyenler açıkça raporlanır.
  useEffect(() => {
    if (!pendingImport || loading || !current) return;
    // Liste gerçekten yenilenmeden çözme: aynı dizi ise sync sonucu yansımamıştır.
    if (documents === pendingDocsRef.current) return;
    const byUuid = new Map(documents.map(row => [row.uuid, row]));
    const resolved = pendingImport
      .map(uuid => byUuid.get(uuid))
      .filter((row): row is HizliProviderDocumentRow => !!row && transferStatus(row)?.state === 'ready' && !!row.transfer?.incomingId);
    const unresolved = pendingImport.filter(uuid => !resolved.some(row => row.uuid === uuid));
    setPendingImport(undefined);
    if (unresolved.length) {
      setSelected(previous => previous.filter(uuid => !unresolved.includes(uuid)));
      setReport({
        text: `${unresolved.length} fatura eşitlendi ancak içeri aktarım için hazır değil (listede bulunamadı veya içeriği okunamadı). Durumu satırında görünür; "Gelen faturaları eşitle" ile yeniden deneyin.`,
        error: resolved.length === 0,
      });
    }
    if (resolved.length) prepare(resolved);
    // prepare/transferStatus her render yeniden kurulur; yalnız veri değişince çöz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingImport, current, loading, documents]);

  const syncIncoming = () => void run('sync', async signal => {
    for (const dates of invoiceDateWindows(requestedDates.startDate, requestedDates.endDate)) {
      if (signal.aborted) return;
      const synced = await api.syncIncomingDocuments({ ...dates, preset: 'CUSTOM' }, signal);
      if (!synced.success || !synced.result) throw new Error(synced.message || 'Gelen faturalar eşitlenemedi.');
    }
    if (signal.aborted) return;
    setSelected([]); setReview({});
    setReport({ text: 'Gelen fatura listesi güncelleniyor.' });
    triggerRefresh();
  });

  const transferId = (row: HizliProviderDocumentRow) => direction === 'incoming' ? row.transfer!.incomingId! : row.uuid;

  const prepare = (chosen: HizliProviderDocumentRow[]) => void run('preview', async signal => {
    if (!chosen.length || !current) return;
    if (openMatching && !despatch) {
      openMatching(direction, chosen.map(row => ({ id: transferId(row), number: row.number, party: row.counterparty,
        date: row.date, sourceDates: direction === 'outgoing' ? current.dates : undefined })), {
        onPreview: previews => {
          const checks = new Map(previews.map(preview => [preview.id, preview]));
          const issues = chosen.filter(row => checks.has(transferId(row))).map(row => {
            const preview = checks.get(transferId(row))!;
            return [row.uuid, preview.state === 'review' ? preview.issue : ''];
          });
          setReview(previous => ({ ...previous, ...Object.fromEntries(issues) }));
        },
        onQueued: (queued, approved) => {
          const ids = new Set(chosen.filter(row => approved.has(transferId(row))).map(row => row.uuid));
          setSelected(previous => previous.filter(uuid => !ids.has(uuid)));
          setJob(queued); setShowQueue(true);
          setReport({ text: 'Seçilen faturalar aktarım kuyruğuna alındı.' });
        },
      });
      return;
    }
    const chosenIds = new Set(chosen.map(row => row.uuid));
    let previews: IncomingTransferPreview[] = [];
    let items: TransferItem[];
    let accepted = chosen;
    if (direction === 'incoming' && !despatch) {
      const ids = chosen.map(row => row.transfer!.incomingId!).join(',');
      const response = await api.getIncomingTransferPreview({ ids }, signal);
      if (signal.aborted) return;
      previews = response.data;
      const byId = new Map(previews.map(row => [row.id, row]));
      const issues: Record<string, string> = {};
      accepted = chosen.filter(row => {
        const checked = byId.get(row.transfer!.incomingId!);
        if (checked?.state === 'ready' && checked.revision) return true;
        issues[row.uuid] = [checked?.issue, checked?.suggestion].filter(Boolean).join(' · ') || 'Belge önizlemesi alınamadı.';
        return false;
      });
      setReview(previous => ({ ...Object.fromEntries(Object.entries(previous).filter(([uuid]) => !chosenIds.has(uuid))), ...issues }));
      setSelected(previous => previous.filter(uuid => !Object.hasOwn(issues, uuid)));
      items = accepted.map(row => ({ id: row.transfer!.incomingId!, revision: byId.get(row.transfer!.incomingId!)!.revision! }));
      if (accepted.length < chosen.length) setReport({ text: `${chosen.length - accepted.length} fatura inceleme gerektiriyor. Ayrıntılar belge satırlarında gösterildi.` });
    } else {
      items = accepted.map(row => ({ id: row.uuid, ...current.dates }));
    }
    if (items.length) setConfirmation({ items, rows: accepted, previews, requestId: crypto.randomUUID() });
  });

  const submitTransfer = (approved: TransferConfirmation) => void run('queue', async signal => {
    const response = await api.queueInvoiceTransfer({ direction: jobDirection, items: approved.items, requestId: approved.requestId, tenantId });
    if (signal.aborted) return;
    const submittedIds = new Set(approved.rows.map(row => row.uuid));
    setJob(response.job); setShowQueue(true); setConfirmation(undefined);
    setSelected(previous => previous.filter(uuid => !submittedIds.has(uuid)));
    setReport({ text: despatch ? 'Seçilen irsaliyeler aktarım kuyruğuna alındı.' : 'Seçilen faturalar aktarım kuyruğuna alındı.' });
  });

  const viewErpInvoice = (id: string) => void run('invoice', async signal => {
    const { invoice } = await api.getInvoice(id, signal);
    if (!signal.aborted) setErpInvoice(invoice);
  });
  const rowSelection = (row: HizliProviderDocumentRow) => transferEnabled &&
    (transferStatus(row)?.state === 'ready' || (missingSelectable && transferStatus(row)?.state === 'missing')) &&
    <input type="checkbox" aria-label={`${row.number || row.uuid} seç`}
      checked={selectedIds.has(row.uuid)} disabled={busy || (atLimit && !selectedIds.has(row.uuid))}
      onChange={event => setSelected(event.target.checked ? [...selectedIds, row.uuid] : [...selectedIds].filter(uuid => uuid !== row.uuid))} />;
  const viewButton = (row: HizliProviderDocumentRow) => <button type="button" className="btn btn-secondary btn-sm" disabled={!row.uuid}
    onClick={() => setPreview({ tenantId, row })}><Eye size={14} /> Görüntüle</button>;

  const filterPanel = <div className="provider-filter-panel">
      <form className="e-service-toolbar provider-date-filter" onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        setSelected([]);
        setReview({});
        setProviderFilter('');
        setPage(1);
        setListRequest({ dates: { ...dates } });
      }}>
        <label>Başlangıç tarihi
          <input type="date" className="form-input" required disabled={busy} max={dates.endDate} value={dates.startDate}
            onChange={event => setDates({ ...dates, startDate: event.target.value })} />
        </label>
        <label>Bitiş tarihi
          <input type="date" className="form-input" required disabled={busy} min={dates.startDate} value={dates.endDate}
            onChange={event => setDates({ ...dates, endDate: event.target.value })} />
        </label>
        <button type="submit" className="btn btn-secondary" disabled={busy}><Search size={16} /> Entegratörden Sorgula</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setReview({}); triggerRefresh(); }}><RefreshCw size={16} /> Yenile</button>
      </form>
      <div className="e-service-toolbar provider-list-filter">
        <input className="form-input" aria-label="Belge ara" placeholder="Belge numarası, ETTN, cari veya VKN/TCKN"
          value={search} disabled={busy} onChange={event => { setSearch(event.target.value); setPage(1); }} />
        <select className="form-select" aria-label="Entegratör belge durumu" value={providerFilter} disabled={busy}
          onChange={event => { setProviderFilter(event.target.value); setPage(1); }}>
          <option value="">Tüm belge durumları</option>
          {providerStatuses.map(status => <option key={status} value={status}>{providerStatusLabel(status)}</option>)}
        </select>
        {transferEnabled && <select className="form-select" aria-label="ERP aktarım durumu" value={filter} disabled={busy} onChange={event => { setFilter(event.target.value as typeof filter); setPage(1); }}>
            <option value="">Tüm aktarım durumları</option>
            {Object.entries(transferFilters).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>}
        {(search || providerFilter || filter) && <button type="button" className="btn btn-secondary" disabled={busy}
          onClick={() => { setSearch(''); setProviderFilter(''); setFilter(''); setPage(1); }}>Filtreleri temizle</button>}
      </div>
    </div>;

  const list = (
    <div className={`provider-registry ${inWorkspace ? 'provider-registry-in-workspace' : 'view-content-container e-service-panel'}${onClose ? ' provider-import-dialog' : ''}`}>
      {modeBar}
      {!inWorkspace && <h1>{item.label}</h1>}
      {section === 'outgoing-invoice' && !inWorkspace && (
        <details>
          <summary className="btn btn-secondary">Entegratördeki Giden Faturalar · ERP’ye Aktar</summary>
          <InvoiceHistory />
        </details>
      )}
      {!onClose && <div className="provider-registry-header">
        <div>{inWorkspace && <h2>{item.label}</h2>}<span>Hızlı Bilişim{current?.environment === 'TEST' ? ' · Test ortamı' : ''}</span></div>
        {(section === 'incoming-invoice' || section === 'outgoing-invoice') && <button type="button" className="btn btn-secondary" onClick={() => setHizliDocsOpen(true)}><FileText size={14} /> {section === 'incoming-invoice' ? 'e-SMM / Müstahsil / Gider Pusulası Gönder' : 'e-SMM Gönder'}</button>}
        {(section === 'incoming-invoice' || section === 'incoming-despatch') && canAccessModule('gelen-belgeler') && (
          <button type="button" className="btn btn-secondary" onClick={() => openIncomingDocuments({
            tur: section === 'incoming-invoice' ? 'INVOICE' : 'DESPATCH',
          })}>ERP Gelen Kutusu</button>
        )}
      </div>}
      {!onClose && current && !loading && !error && <dl className="provider-registry-summary">
        <div><dt>Toplam belge</dt><dd>{documents.length}</dd></div>
        {transferEnabled && <>
          <div><dt>Aktarıma hazır</dt><dd>{counts.ready}</dd></div>
          <div><dt>ERP’ye aktarıldı</dt><dd>{counts.done}</dd></div>
          <div><dt>İnceleme / hata</dt><dd>{counts.review + counts.error}</dd></div>
          {!!counts.missing && <div><dt>Eşitleme bekliyor</dt><dd>{counts.missing}</dd></div>}
        </>}
      </dl>}
      {onClose ? <details className="provider-import-filters">
        <summary><SlidersHorizontal size={15} /> Tarih ve filtreler <small>{documentDate(requestedDates.startDate)} – {documentDate(requestedDates.endDate)}</small></summary>
        {filterPanel}
      </details> : filterPanel}
      {onClose && current && !transferEnabled && !loading && !error && <div role="status" className="provider-empty">
        {current.environment === 'TEST' ? 'Test ortamı · Belgeler önizlenebilir.' : 'Bu firma veya kullanıcı için ERP aktarımı kapalı.'}
      </div>}
      {transferEnabled && <div className="provider-transfer-toolbar">
        <div className="provider-selection-info" aria-live="polite"><strong>{selectedIds.size} belge seçildi</strong><small>Bir aktarımda en fazla {TRANSFER_SELECTION_LIMIT} belge{selectedMissingRows.length ? ` · ${selectedMissingRows.length} belge önce eşitlenecek` : ''}</small></div>
        <div className="e-service-toolbar">
          {direction === 'incoming' && !despatch && <button type="button" className="btn btn-secondary" disabled={busy} onClick={syncIncoming}>{operation === 'sync' ? 'Eşitleniyor…' : 'Gelen faturaları eşitle'}</button>}
          {/* 2026-12-20: Otomatik toplu seçim — sayfada değil TÜM filtreye uyan
              uygun belgeleri (limit dahilinde) tek seferde seçer. */}
          <button type="button" className="btn btn-secondary" disabled={busy || atLimit || !readyInFilterIds.length}
            onClick={() => { autoSelectApplied.current = autoSelectSignature; setSelected(readyInFilterIds.slice(0, TRANSFER_SELECTION_LIMIT)); }}>
            {despatch ? 'Otomatik: Tüm uygun irsaliyeleri seç' : 'Otomatik: Tüm uygun faturaları seç'} ({Math.min(readyInFilterIds.length, TRANSFER_SELECTION_LIMIT)})
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy || atLimit || !availableOnPage.length}
            onClick={() => setSelected([...new Set([...selectedIds, ...availableOnPage.map(row => row.uuid)])].slice(0, TRANSFER_SELECTION_LIMIT))}>
            {despatch ? 'Sayfadaki uygun irsaliyeleri seç' : 'Sayfadaki uygun faturaları seç'}
          </button>
          {!!selectedIds.size && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setSelected([])}>Seçimi temizle</button>}
          <button type="button" className="btn btn-secondary" aria-expanded={showQueue} onClick={() => setShowQueue(value => !value)}>Aktarım kuyruğu</button>
          {direction === 'incoming' && !despatch && <button type="button" className="btn btn-secondary" aria-expanded={autoPanelOpen} onClick={() => setAutoPanelOpen(true)}><BarChart3 size={16} /> Kontrol paneli</button>}
          {!!selectedMissingRows.length && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => importSelected(selectedRows, selectedMissingRows)}>
            <ArrowDownToLine size={16} />{operation === 'import' ? 'Eşitleniyor…' : `Seçilenleri içe aktar (${selectedMissingRows.length} eşitleme bekliyor${selectedRows.length ? `, ${selectedRows.length} hazır` : ''})`}
          </button>}
          {!selectedMissingRows.length && <button type="button" className="btn btn-primary" disabled={busy || !selectedRows.length} onClick={() => prepare(selectedRows)}>
            <ArrowDownToLine size={16} />{operation === 'preview' ? 'Seçim doğrulanıyor…' : `Seçilenleri ERP’ye aktar (${selectedRows.length})`}
          </button>}
        </div>
      </div>}
      {report && !confirmation && !matchingOpen && <p role={report.error ? 'alert' : 'status'}>{report.text}</p>}
      {transferEnabled && (showQueue || job) && <div className="provider-queue" hidden={!showQueue}>
        <TransferQueuePanel key={job?.id ?? 'queue'} initial={job} onJobs={setJobs} refresh={triggerRefresh} />
      </div>}
      {error ? (!connectionPrompt?.open && <div>
        <p role="alert">{error}</p>
        {connectionPrompt && <button type="button" className="btn btn-secondary" onClick={() => setConnectionPrompt({ open: true })}>
          Portal bağlantısını doğrula
        </button>}
      </div>) : loading ? <p role="status">Belgeler Hızlı Bilişim’den alınıyor…</p> : !rows.length
        ? <p role="status" className="provider-empty">{query || filter || providerFilter ? 'Aramaya ve seçili filtrelere uygun belge bulunamadı.' : 'Seçili tarihlerde entegratörden bu türde belge dönmedi.'}</p>
        : (
          <>
            {useInvoiceCards ? <ul className="provider-invoice-cards" role="list" aria-label="Giden e-Faturalar">
              {visibleRows.map((row, index) => {
                const details = documentDetails[row.uuid.toLowerCase()];
                const payment = details?.payment ?? row.payment;
                const lineCount = details?.lineCount ?? row.lineCount;
                const transfer = transferStatus(row);
                return <li key={`${row.uuid || row.number}-${index}`} className="provider-invoice-card" data-selected={selectedIds.has(row.uuid)} data-transferred={transfer?.state === 'done'}>
                  <div className="provider-invoice-identity">
                    {rowSelection(row)}
                    <div>
                      <strong className="provider-invoice-number">{row.number || row.uuid || '—'}</strong>
                      <div className="provider-invoice-recipient">{row.counterparty || 'Alıcı bilgisi yok'}</div>
                      <div className="provider-invoice-meta">
                        <span>{documentDate(row.date)}</span><span>{lineCount == null ? 'Kalem —' : `${lineCount} kalem`}</span>
                        {row.status && <span>{providerStatusLabel(row.status)}</span>}
                        {transfer?.state === 'done' && <span className="badge badge-success">✓ Aktarıldı</span>}
                      </div>
                      {transfer?.issue && <div className="provider-transfer-issue">{transfer.issue}</div>}
                    </div>
                  </div>
                  <div className="provider-invoice-amount">
                    <strong>{payment ? `${paymentFormat.format(payment.amount)} ${payment.currency === 'TRY' ? '₺' : payment.currency}` : '—'}</strong>
                    <span className="badge badge-success">e-Fatura</span>
                  </div>
                  <div className="provider-invoice-actions">
                    {viewButton(row)}
                    {transferEnabled && transfer?.state === 'ready'
                      ? <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => prepare([row])}>
                        <ArrowDownToLine size={14} /> İçe Aktar
                      </button>
                      : transfer?.state === 'done' && transfer.invoiceId && canAccessModule('satis')
                        ? <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => viewErpInvoice(transfer.invoiceId!)}>ERP kaydını aç</button>
                        : transfer && <span className={`badge badge-${transferBadges[transfer.state]}`}>{transferLabels[transfer.state]}</span>}
                  </div>
                </li>;
              })}
            </ul> : <div className="e-service-table-wrap">
              <table className="e-service-table provider-registry-table">
                <thead><tr>{transferEnabled && <th scope="col">Seçim</th>}<th scope="col">Belge numarası / ETTN</th><th scope="col">Tarih</th><th scope="col">{item.direction === 'OUTGOING' ? 'Alıcı' : 'Gönderici'}</th><th scope="col">Entegratör durumu</th>{transferEnabled && <th scope="col">ERP aktarımı</th>}<th scope="col">İşlemler</th></tr></thead>
                <tbody>
                  {visibleRows.map((row, index) => {
                    const transfer = transferStatus(row);
                    return <tr key={`${row.uuid || row.number}-${index}`} data-selected={selectedIds.has(row.uuid)}>
                      {transferEnabled && <td>{rowSelection(row)}</td>}
                      <td><strong>{row.number || '—'}</strong>{row.uuid && <small className="provider-ettn">{row.uuid}</small>}</td>
                      <td className="provider-date-cell">{documentDate(row.date)}</td><td>{row.counterparty || '—'}{row.counterpartyIdentifier && <small>{row.counterpartyIdentifier}</small>}</td>
                      <td><span className="badge badge-secondary">{providerStatusLabel(row.status)}</span></td>
                      {transferEnabled && <td>{transfer ? <><span className={`badge badge-${transferBadges[transfer.state]}`}>{transferLabels[transfer.state]}</span>{transfer.issue && <div className="provider-transfer-issue">{transfer.issue}</div>}</> : '—'}</td>}
                      <td><div className="provider-row-actions">{viewButton(row)}
                        {transferEnabled && row.transfer?.state === 'ready' && <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                          onClick={() => prepare([row])}><ArrowDownToLine size={14} /> ERP’ye aktar</button>}
                        {missingSelectable && transferStatus(row)?.state === 'missing' && <button type="button" className="btn btn-primary btn-sm" disabled={busy}
                          onClick={() => importSelected([], [row])}><ArrowDownToLine size={14} /> İçe aktar</button>}
                        {despatch && transfer?.waybillId && canAccessModule('irsaliye') && <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                          onClick={() => setErpWaybill({ id: transfer.waybillId!, waybillNo: row.number })}>ERP kaydını aç</button>}
                        {section === 'incoming-despatch' && transfer?.waybillId && canAccessModule('gelen-belgeler') && <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                          onClick={() => openIncomingDocuments({ tur: 'DESPATCH', ettn: row.uuid })}>ERP gelen kutusunda aç</button>}
                        {transfer?.invoiceId && canAccessModule(direction === 'incoming' ? 'alis' : 'satis') && <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                          onClick={() => viewErpInvoice(transfer.invoiceId!)}>ERP kaydını aç</button>}
                        {direction === 'incoming' && transfer?.incomingId && (transfer.state === 'review' || transfer.state === 'error') && canAccessModule('gelen-belgeler') &&
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                          onClick={() => openIncomingDocuments({ tur: despatch ? 'DESPATCH' : 'INVOICE', ettn: row.uuid })}>ERP gelen kutusunda aç</button>}</div></td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>}
            <div className="provider-pagination">
              <span>{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, rows.length)} / {rows.length} belge</span>
              <div className="e-service-toolbar">
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || currentPage === 1} onClick={() => setPage(currentPage - 1)}>Önceki</button>
                <span>Sayfa {currentPage} / {pages}</span>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Sonraki</button>
              </div>
            </div>
          </>
        )}
    </div>
  );
  return <>
      {onClose ? <Modal isOpen size="large" title={direction === 'incoming' ? 'Gelen e-Faturaları İçe Aktar' : 'Giden e-Faturaları İçe Aktar'}
        onClose={() => { if (!connectionPrompt?.open && !preview && !confirmation && !matchingOpen && !erpInvoice && !erpWaybill && operation !== 'queue') onClose(); }}>{list}</Modal> : list}
      {connectionPrompt?.open && <Modal isOpen title="Hızlı Bilişim portal bağlantısı"
        onClose={() => setConnectionPrompt({ open: false })}
        footer={canAccessModule('ayarlar') && <button type="button" className="btn btn-secondary" onClick={() => {
          onClose?.();
          openHizliSection('settings');
        }}>Hızlı Bilişim Ayarlarına Git</button>}>
        <p>{error}</p>
        <HizliTenantConnectionSettings onSaved={() => {
          setConnectionPrompt(undefined);
          setListRequest({ dates: requestedDates, connectionRetryFor: refreshKey });
        }} />
      </Modal>}
      {preview && preview.tenantId === tenantId && <ProviderDocumentViewer key={`${tenantId}:${preview.row.uuid}`} section={section} row={preview.row}
        onClose={() => setPreview(undefined)} onDocumentLoad={useInvoiceCards ? showDocumentDetails : undefined} />}
      {erpWaybill && <WaybillViewerModal waybill={erpWaybill} onClose={() => setErpWaybill(null)} />}
      {erpInvoice && <OfficialEInvoiceViewerModal isOpen invoice={erpInvoice} readOnly onClose={() => setErpInvoice(null)} />}
      <HizliSpecialDocumentsPanel open={hizliDocsOpen} onClose={() => setHizliDocsOpen(false)} />
      <AutoTransferPanel open={autoPanelOpen} onClose={() => setAutoPanelOpen(false)} onChanged={() => {
        setListRequest(previous => ({ dates: previous.dates, connectionRetryFor: refreshKey }));
      }} />
      {confirmation && <Modal isOpen title="ERP aktarımını onayla" size="large" onClose={() => { if (operation !== 'queue') setConfirmation(undefined); }}
        footer={<><button type="button" className="btn btn-secondary" disabled={operation === 'queue'} onClick={() => setConfirmation(undefined)}>İptal</button>
          <button type="button" className="btn btn-primary" disabled={operation === 'queue'} onClick={() => submitTransfer(confirmation)}>{operation === 'queue' ? 'Kuyruğa alınıyor…' : 'Onayla ve aktar'}</button></>}>
        {report && <p role={report.error ? 'alert' : 'status'}>{report.text}</p>}
        <p>{despatch ? 'İrsaliyeler özgün XML ile ERP arşivine kaydedilir. Gelen irsaliyenin mal kabulü ERP Gelen Kutusu ekranından yapılır.'
          : direction === 'incoming' ? 'Aktarım alış faturası ile ilgili cari ve stok hareketlerini oluşturur.' : 'Aktarım öncesinde XML, belge türü ve alıcı ERP kaydı doğrulanır.'}</p>
        <div className="e-service-table-wrap"><table className="e-service-table provider-line-table">
          <thead><tr><th scope="col">Belge numarası / ETTN</th><th scope="col">Tarih</th><th scope="col">Cari</th></tr></thead>
          <tbody>{confirmation.rows.map(row => {
          const checked = confirmation.previews.find(entry => entry.id === row.transfer?.incomingId);
          return <tr key={row.uuid}><td><strong>{row.number}</strong><div className="provider-ettn">{row.uuid}</div></td>
            <td>{documentDate(row.date)}</td><td>{row.counterparty || '—'}
            {checked?.exchangeRate != null && <div>XML kuru {checked.exchangeRate} · TL toplamı {checked.declaredTry?.toLocaleString('tr-TR')}</div>}
            {checked?.newSupplier && <div>Yeni cari {checked.newSupplier}</div>}
            {!!checked?.newProducts?.length && <div>Yeni ürünler {checked.newProducts.map(product => product.name).join(', ')}</div>}
          </td></tr>;
        })}</tbody></table></div>
      </Modal>}
  </>;
}

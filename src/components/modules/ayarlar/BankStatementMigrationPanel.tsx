import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Landmark, Loader2, Scale, XCircle } from 'lucide-react';
import { api } from '../../../services/api';
import { migrationHeaderKey, readMigrationSheet } from '../../../utils/migrationSheet';
import { migrationNumberText, readMigrationWorkbook, type MigrationTable, type MigrationWorksheet } from '../../../utils/migrationWorkbook';

/**
 * BANKA EKSTRESİ AKTARIMI (2026-12-07)
 * ====================================
 * AKIŞ: dosya seç → kolonları eşle → hesabı seç → ÖNİZLEME (tür sınıflandırma +
 *       bakiye mutabakatı + cari önerisi) → cari düzelt → onayla → sonuç.
 *
 * YAZMA: onaylandığında banka hareketi + (eşleşen satırda) cari fişi yazılır.
 * Bu ekran mali kaydı KENDİSİ üretmez; sunucu mevcut defterlere yazar.
 *
 * DÜRÜSTLÜK: kaynağın kanıtlamadığı işlem türü "İnceleme" olarak görünür ve
 * yazılmaz. Bakiye farkı varsa UYARI gösterilir; aktarım engellenmez ama fark
 * denetim kaydına yazılır (kullanıcı bilinçli onaylar).
 *
 * İKİ YERDE KULLANILIR: Ayarlar → Programdan Geçiş ve Banka Hesapları ekranı.
 * Aynı bileşen; yalnız `accountId` ile ön seçim ve başlık farklıdır.
 */

type PreviewRow = {
  line: number; key: string; date: string | null; description: string; reference: string | null;
  direction: 'IN' | 'OUT' | null; amountMinor: number | null; currency: string;
  kind: string; kindConfidence: 'kesin' | 'öneri' | 'belirsiz'; kindReason: string;
  bankType: string | null; invoiceRefs: string[];
  canLinkCustomer: boolean; customerMatched: boolean; matchedCustomerId?: string; matchedCustomerCode?: string;
  matchedCustomerTitle?: string; customerReason?: string;
  customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
  state: 'ready' | 'needs_review' | 'duplicate' | 'error'; messages: string[];
};

type Reconciliation = {
  currency: string; openingMinor: number | null; closingMinor: number | null;
  inMinor: number; outMinor: number; expectedClosingMinor: number | null;
  differenceMinor: number | null; ok: boolean; reversedOrder: boolean; warnings: string[];
};

type Preview = {
  revision: string;
  rows: PreviewRow[];
  counts: { ready: number; needsReview: number; duplicate: number; error: number };
  totalsByCurrency: Array<{ currency: string; inMinor: number; outMinor: number; count: number }>;
  reconciliation: Reconciliation[];
  warnings: string[];
  openingBalance: { minor: number | null; writable: boolean; reason: string };
  kindCounts: Record<string, number>;
};

type BankAccount = { id: string; bankName: string; accountName: string; iban: string; currency: string; balance: number };

/** Ekstre kolonları → satır alanları. */
const ALANLAR: Array<{ key: string; label: string; adlar: string[]; zorunlu?: boolean }> = [
  { key: 'date', label: 'İşlem Tarihi', adlar: ['islemtarihi', 'tarih', 'date', 'valortarihi'], zorunlu: true },
  { key: 'valueDate', label: 'Valör Tarihi', adlar: ['valor', 'valortarihi', 'valuedate'] },
  { key: 'description', label: 'Açıklama', adlar: ['aciklama', 'islemaciklamasi', 'description', 'detay'] },
  { key: 'reference', label: 'Referans / Dekont', adlar: ['referans', 'dekont', 'islemno', 'refno', 'referenceno'] },
  { key: 'amount', label: 'Tutar (tek kolon)', adlar: ['tutar', 'islemtutari', 'amount', 'meblag'] },
  { key: 'debit', label: 'Borç (çıkış)', adlar: ['borc', 'borc tutari', 'debit', 'cikan'] },
  { key: 'credit', label: 'Alacak (giriş)', adlar: ['alacak', 'alacaktutari', 'credit', 'giren'] },
  { key: 'balance', label: 'Bakiye', adlar: ['bakiye', 'kalanbakiye', 'balance'] },
  { key: 'currency', label: 'Para Birimi', adlar: ['parabirimi', 'doviz', 'currency'] },
  { key: 'counterpartyName', label: 'Karşı Taraf Ünvan', adlar: ['karsitaraf', 'karsitarafadi', 'unvan', 'alici', 'gonderen'] },
  { key: 'counterpartyIban', label: 'Karşı Taraf IBAN', adlar: ['iban', 'karsiiban', 'karsitarafiban'] },
];

const DURUMLAR: Record<PreviewRow['state'], { label: string; renk: string }> = {
  ready: { label: 'Hazır', renk: 'var(--success)' },
  needs_review: { label: 'İnceleme', renk: 'var(--warning-text, #8a6100)' },
  duplicate: { label: 'Mükerrer', renk: 'var(--text-muted)' },
  error: { label: 'Hata', renk: 'var(--danger-text)' },
};

const TUR_ETIKETI: Record<string, string> = {
  TRANSFER_IN: 'Gelen havale/EFT',
  TRANSFER_OUT: 'Giden havale/EFT',
  POS_COLLECTION: 'POS tahsilatı',
  FEE: 'Masraf/komisyon',
  INTEREST_IN: 'Faiz geliri',
  INTEREST_OUT: 'Faiz gideri',
  TAX: 'Vergi',
  LOAN_IN: 'Kredi kullanımı',
  LOAN_PAYMENT: 'Kredi taksiti',
  CHEQUE: 'Çek/senet',
  INTERNAL_TRANSFER: 'Virman',
  UNKNOWN: 'Belirsiz',
};

const para = (minor: number | null) =>
  minor === null || minor === undefined
    ? '—'
    : (minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function BankStatementMigrationPanel({ accountId, compact = false }: { accountId?: string; compact?: boolean }) {
  const [sheet, setSheet] = useState<MigrationTable>();
  const [worksheets, setWorksheets] = useState<MigrationWorksheet[]>([]);
  const [worksheetIndex, setWorksheetIndex] = useState('');
  const [reading, setReading] = useState(false);
  const [mapping, setMapping] = useState<Partial<Record<string, number>>>({});
  const [hesaplar, setHesaplar] = useState<BankAccount[]>([]);
  const [cariler, setCariler] = useState<Array<{ id: string; code: string; title: string; currency: string }>>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [hesapId, setHesapId] = useState(accountId ?? '');
  const [transferDate, setTransferDate] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }));
  const [acilisYaz, setAcilisYaz] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [duzeltmeler, setDuzeltmeler] = useState<Record<number, string>>({});
  const [dahil, setDahil] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sonuc, setSonuc] = useState<{
    written: number; failed: Array<{ line: number; message: string }>;
    skipped: { duplicate: number; needsReview: number; error: number };
    opening?: { minor: number }; balanceDifference: Array<{ currency: string; differenceMinor: number | null }>;
  }>();
  const active = useRef<AbortController | undefined>(undefined);
  const fileRead = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { active.current?.abort(); fileRead.current?.abort(); }, []);

  // Hesap + cari listesi
  useEffect(() => {
    let mounted = true;
    api.getStatementMigrationOptions().then(res => {
      if (!mounted) return;
      setHesaplar(res.bankAccounts);
      setCariler(res.customers);
      setCanWrite(res.canWrite);
      setHesapId(current => {
        const hedef = current || accountId || '';
        if (res.bankAccounts.some(b => b.id === hedef)) return hedef;
        return res.bankAccounts.length === 1 ? res.bankAccounts[0].id : '';
      });
    }).catch(reason => { if (mounted) setError(reason instanceof Error ? reason.message : 'Ekstre aktarım seçenekleri yüklenemedi.'); });
    return () => { mounted = false; };
  }, [accountId]);

  useEffect(() => { if (accountId) setHesapId(accountId); }, [accountId]);

  function openTable(table?: MigrationTable) {
    setSheet(table);
    setPreview(undefined);
    setSonuc(undefined);
    setDuzeltmeler({});
    setDahil({});
    const next: Record<string, number> = {};
    const headers = table?.columns.map(migrationHeaderKey) ?? [];
    for (const alan of ALANLAR) {
      const aliases = alan.adlar.map(migrationHeaderKey);
      const exact = aliases.map(alias => headers.indexOf(alias)).find(index => index >= 0);
      const hit = exact ?? headers.findIndex(c => aliases.some(alias => c.includes(alias)));
      if (hit >= 0) next[alan.key] = hit;
    }
    setMapping(next);
  }

  function openWorksheet(available: MigrationWorksheet[], index: string) {
    setWorksheetIndex(index);
    const selected = index === '' ? undefined : available[Number(index)];
    setError(selected && 'error' in selected ? selected.error : '');
    openTable(selected && 'table' in selected ? selected.table : undefined);
  }

  async function dosyaOku(file: File) {
    fileRead.current?.abort();
    const controller = new AbortController();
    fileRead.current = controller;
    setWorksheets([]);
    openWorksheet([], '');
    setReading(true);
    try {
      if (file.size > 2_000_000) throw new Error('En fazla 2 MB dosya seçin.');
      if (/\.xlsx$/i.test(file.name)) {
        const available = await readMigrationWorkbook(file, controller.signal);
        if (controller.signal.aborted) return;
        setWorksheets(available);
        if (available.length === 1) openWorksheet(available, '0');
      } else if (/\.(csv|tsv|txt)$/i.test(file.name)) {
        const text = await file.text();
        if (!controller.signal.aborted) openTable(readMigrationSheet(text));
      } else {
        throw new Error('Bir Excel (.xlsx), CSV veya TSV dosyası seçin.');
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Dosya okunamadı.');
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  /** Sayfa hücrelerini API gövdesine çevirir (metin; tutarlar ondalık noktalı). */
  function tabloGovdesi() {
    if (!sheet) return { columns: [] as string[], rows: [] as string[][] };
    const amountColumns = new Set([mapping.amount, mapping.debit, mapping.credit, mapping.balance]);
    const rows = sheet.rows.map(row => sheet.columns.map((_, index) => {
      const value = row[index];
      if (typeof value === 'number') return migrationNumberText(value, amountColumns.has(index));
      return String(value ?? '').trim();
    }));
    return { columns: sheet.columns.map((column, i) => column || `Sütun ${i + 1}`), rows };
  }

  const mappedColumns = Object.values(mapping).filter(index => index !== undefined) as number[];
  const hasExcelError = sheet?.rows.some(row => mappedColumns.some(index => row[index] === null));
  const tutarEslemesi = mapping.amount !== undefined || mapping.debit !== undefined || mapping.credit !== undefined;
  const eslemeGecerli = mapping.date !== undefined && tutarEslemesi;

  const overrides = [...new Set([...Object.keys(duzeltmeler), ...Object.keys(dahil)])].map(key => {
    const line = Number(key);
    return { line, customerId: duzeltmeler[line] || undefined, include: dahil[line] === true };
  });

  function govde() {
    const { columns, rows } = tabloGovdesi();
    return {
      columns, rows,
      map: Object.fromEntries(Object.entries(mapping).filter(([, value]) => value !== undefined)) as Record<string, number>,
      bankAccountId: hesapId,
      transferDate,
      overrides,
      writeOpeningBalance: acilisYaz,
    };
  }

  async function onizle() {
    setError(''); setBusy(true); setSonuc(undefined);
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try {
      const res = await api.previewStatementMigration(govde(), controller.signal);
      if (controller.signal.aborted) return;
      setPreview(res as unknown as Preview);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Önizleme alınamadı.');
    } finally { setBusy(false); }
  }

  async function uygula() {
    if (!preview) return;
    setError(''); setBusy(true);
    try {
      const res = await api.applyStatementMigration({ ...govde(), revision: preview.revision });
      setSonuc({
        written: res.written.length,
        failed: res.failed,
        skipped: res.skipped,
        opening: res.opening ? { minor: res.opening.minor } : undefined,
        balanceDifference: res.balanceDifference,
      });
      setPreview(undefined);
    } catch (e) {
      if (e instanceof Error && /önizleme eski/i.test(e.message)) {
        setPreview(undefined);
        setError('Veri veya eşleme değişti. Önizlemeyi yeniden alın.');
      } else {
        setError(e instanceof Error ? e.message : 'Aktarım tamamlanamadı.');
      }
    } finally { setBusy(false); }
  }

  const farkVar = preview?.reconciliation.some(r => (r.differenceMinor ?? 0) !== 0) ?? false;

  return (
    <section aria-label="Banka ekstresi aktarımı" data-testid="statement-migration-panel" style={{ display: 'grid', gap: 14 }}>
      <div className="card-panel" style={{ padding: 16 }}>
        <h4 style={{ margin: 0, fontSize: 13, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Landmark size={15} /> Banka Ekstresi Aktarımı
        </h4>
        <p style={{ margin: '6px 0 12px', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          Bankadan indirdiğiniz ekstreyi XLSX, CSV veya TSV olarak yükleyin. Satırlar okunur, işlem türü
          açıklamadan <strong>kanıtla</strong> belirlenir ve <strong>açılış + giriş − çıkış = kapanış</strong> kontrolü yapılır.
          Yalnız <strong>onayladığınız</strong> satırlar banka hareketi olarak yazılır; eşleşen satırlarda cari fişi de oluşur.
          {!compact && ' Ekstrede olmayan hiçbir hareket uydurulmaz.'}
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
          <label style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Banka hesabı <span style={{ color: 'var(--danger-text)' }}>*</span>
            <select className="form-input" value={hesapId} disabled={busy}
              onChange={e => { setHesapId(e.target.value); setPreview(undefined); }}
              style={{ display: 'block', marginTop: 3, minWidth: 240 }}>
              <option value="">{hesaplar.length ? '— hesap seçin —' : 'banka hesabı yok'}</option>
              {hesaplar.map(b => (
                <option key={b.id} value={b.id}>{b.bankName} · {b.accountName} ({b.currency})</option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Devir tarihi <span style={{ color: 'var(--danger-text)' }}>*</span>
            <input type="date" className="form-input" value={transferDate} disabled={busy}
              onChange={e => { setTransferDate(e.target.value); setPreview(undefined); }} style={{ display: 'block', marginTop: 3 }} />
          </label>
          <label className="btn btn-secondary" style={{ cursor: 'pointer', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <Landmark size={14} /> XLSX / CSV / TSV seç
            <input type="file" accept=".xlsx,.csv,.tsv,.txt" disabled={busy} style={{ display: 'none' }}
              onChange={e => { const f = e.target.files?.[0]; if (f) void dosyaOku(f); e.target.value = ''; }} />
          </label>
        </div>

        {reading && <p role="status" style={{ fontSize: 12, marginTop: 10 }}>Dosya okunuyor…</p>}
        {worksheets.length > 1 && (
          <label style={{ display: 'inline-grid', gap: 3, marginTop: 10, fontSize: 12 }}>
            Çalışma sayfası
            <select className="form-input" value={worksheetIndex} disabled={busy}
              onChange={e => openWorksheet(worksheets, e.target.value)}>
              <option value="">Çalışma sayfası seçin</option>
              {worksheets.map(({ name }, index) => <option key={name} value={index}>{name}</option>)}
            </select>
          </label>
        )}
        {error && <p role="alert" style={{ marginTop: 10, fontSize: 12, color: 'var(--danger-text)' }}>{error}</p>}
      </div>

      {/* ── Kolon eşleme ─────────────────────────────────────────────────── */}
      {sheet && (
        <div className="card-panel" style={{ padding: 16 }}>
          <h5 style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700 }}>Kolon eşleme</h5>
          <p style={{ margin: '0 0 10px', fontSize: 11, color: 'var(--text-muted)' }}>
            {sheet.rows.length} ekstre satırı · {sheet.columns.length} kolon. Tutar için tek kolon ya da ayrı borç/alacak kolonları eşleyin.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            {ALANLAR.map(alan => (
              <label key={alan.key} style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {alan.label}{alan.zorunlu ? ' *' : ''}
                <select className="form-input" style={{ display: 'block', marginTop: 3, height: 30 }}
                  value={mapping[alan.key] ?? ''}
                  onChange={e => {
                    setMapping({ ...mapping, [alan.key]: e.target.value === '' ? undefined : Number(e.target.value) });
                    setPreview(undefined);
                  }}>
                  <option value="">— yok —</option>
                  {sheet.columns.map((column, i) => <option key={i} value={i}>{column || `Sütun ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 12, fontSize: 11.5, color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={acilisYaz} disabled={busy}
              onChange={e => { setAcilisYaz(e.target.checked); setPreview(undefined); }} />
            Ekstre açılış bakiyesini hesaba yaz (yalnız hareketi olmayan hesapta)
          </label>

          <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn btn-primary"
              disabled={!eslemeGecerli || !hesapId || !transferDate || hasExcelError || busy}
              onClick={() => void onizle()}>
              {busy ? <Loader2 size={14} className="spin" /> : null} Önizle
            </button>
            {!eslemeGecerli && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                İşlem tarihi ile tutar (tek kolon veya borç/alacak) eşlenmelidir.
              </span>
            )}
            {eslemeGecerli && !hesapId && (
              <span role="alert" style={{ fontSize: 11, color: 'var(--danger-text)' }}>
                Ekstrenin ait olduğu banka hesabını seçin.
              </span>
            )}
            {hasExcelError && (
              <span role="alert" style={{ fontSize: 11, color: 'var(--danger-text)' }}>
                Eşlenen sütunlarda Excel hücre hatası var. Dosyadaki hataları düzeltip yeniden yükleyin.
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Önizleme ─────────────────────────────────────────────────────── */}
      {preview && (
        <div className="card-panel" style={{ padding: 16 }} data-testid="statement-transfer-preview">
          <h5 style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700 }}>Önizleme</h5>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, marginBottom: 8 }}>
            <span style={{ color: 'var(--success)' }}><CheckCircle2 size={13} /> {preview.counts.ready} hazır</span>
            <span style={{ color: 'var(--warning-text, #8a6100)' }}><AlertTriangle size={13} /> {preview.counts.needsReview} inceleme</span>
            <span style={{ color: 'var(--text-muted)' }}>{preview.counts.duplicate} mükerrer</span>
            <span style={{ color: 'var(--danger-text)' }}><XCircle size={13} /> {preview.counts.error} hata</span>
          </div>

          {/* Bakiye mutabakatı */}
          <div style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>
              <Scale size={13} /> Bakiye mutabakatı
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '5px 8px' }}>Para birimi</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Açılış</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Giriş</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Çıkış</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Beklenen kapanış</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Ekstre kapanış</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Fark</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.reconciliation.map(r => (
                    <tr key={r.currency} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '5px 8px' }}>{r.currency}{r.reversedOrder ? ' (ters sıra)' : ''}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.openingMinor)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.inMinor)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.outMinor)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.expectedClosingMinor)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.closingMinor)}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)', color: r.ok ? 'var(--success)' : 'var(--danger-text)' }}>
                        {para(r.differenceMinor)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>{preview.openingBalance.reason}</p>
          </div>

          {preview.warnings.map(w => (
            <p key={w} role="alert" style={{ margin: '0 0 6px', fontSize: 11.5, color: 'var(--warning-text, #8a6100)' }}>{w}</p>
          ))}

          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                  <th style={{ padding: '6px 8px' }}>Satır</th>
                  <th style={{ padding: '6px 8px' }}>Tarih</th>
                  <th style={{ padding: '6px 8px' }}>Açıklama</th>
                  <th style={{ padding: '6px 8px' }}>Tür</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Tutar</th>
                  <th style={{ padding: '6px 8px' }}>Cari</th>
                  <th style={{ padding: '6px 8px' }}>Durum</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map(r => (
                  <tr key={r.line} style={{ borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' }}>
                    <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{r.line}</td>
                    <td style={{ padding: '6px 8px' }}>{r.date ?? '—'}</td>
                    <td style={{ padding: '6px 8px', maxWidth: 260 }}>
                      {r.description || '—'}
                      {r.reference ? <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{r.reference}</div> : null}
                    </td>
                    <td style={{ padding: '6px 8px' }}>
                      {r.bankType === 'TRANSFER_IN' ? 'Gelen transfer' : r.bankType === 'TRANSFER_OUT' ? 'Giden transfer' : (TUR_ETIKETI[r.kind] ?? r.kind)}
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{r.kindConfidence} · {r.kindReason}</div>
                    </td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)',
                      color: r.direction === 'OUT' ? 'var(--danger-text)' : 'var(--success)' }}>
                      {r.direction === 'OUT' ? '−' : '+'}{para(r.amountMinor)} {r.currency}
                    </td>
                    <td style={{ padding: '6px 8px', minWidth: 180 }}>
                      {r.customerMatched ? (
                        <span>{r.matchedCustomerCode} · {r.matchedCustomerTitle}
                          <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{r.customerReason}</div>
                        </span>
                      ) : r.canLinkCustomer ? (
                        <select className="form-input" style={{ height: 28, fontSize: 11 }}
                          value={duzeltmeler[r.line] ?? ''}
                          onChange={e => {
                            setDuzeltmeler({ ...duzeltmeler, [r.line]: e.target.value });
                            setPreview(undefined);
                          }}>
                          <option value="">— cari seçin (isteğe bağlı) —</option>
                          {cariler.filter(c => c.currency === r.currency).map(c => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
                        </select>
                      ) : '—'}
                      {!r.customerMatched && r.customerCandidates?.length ? (
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{r.customerCandidates.length} aday — seçim gerekli</div>
                      ) : null}
                    </td>
                    <td style={{ padding: '6px 8px', color: DURUMLAR[r.state].renk }}>
                      {DURUMLAR[r.state].label}
                      {r.state === 'duplicate' && !dahil[r.line] && (
                        <button type="button" className="btn btn-secondary"
                          style={{ display: 'block', marginTop: 4, fontSize: 10, padding: '2px 6px' }}
                          onClick={() => { setDahil({ ...dahil, [r.line]: true }); setPreview(undefined); }}>
                          Yine de aktar
                        </button>
                      )}
                      {r.messages.map(message => (
                        <div key={message} style={{ fontSize: 10, color: 'var(--text-muted)' }}>{message}</div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: 10, display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5 }}>
            {preview.totalsByCurrency.map(t => (
              <span key={t.currency}>
                <strong>{t.currency}</strong> +{para(t.inMinor)} / −{para(t.outMinor)} · {t.count} satır
              </span>
            ))}
          </div>

          {farkVar && (
            <p role="alert" style={{ margin: '10px 0 0', fontSize: 11.5, color: 'var(--warning-text, #8a6100)' }}>
              Bakiye mutabakatı tutmuyor. Onaylarsanız aktarım yapılır ve fark denetim kaydına yazılır.
            </p>
          )}

          <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={busy || !canWrite} onClick={() => void uygula()}>
              {preview.counts.ready} Satırı Onayla ve Aktar
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setPreview(undefined)}>Vazgeç</button>
            {!canWrite && (
              <span style={{ fontSize: 11, color: 'var(--danger-text)', alignSelf: 'center' }}>
                Banka işlemi yazma yetkiniz yok.
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Sonuç ────────────────────────────────────────────────────────── */}
      {sonuc && (
        <div className="card-panel" style={{ padding: 16 }} role="status">
          <h5 style={{ margin: '0 0 6px', fontSize: 12.5, fontWeight: 700 }}>
            {sonuc.failed.length ? 'Kısmi aktarım' : 'Aktarım tamamlandı'}
          </h5>
          <p style={{ margin: 0, fontSize: 12 }}>
            <strong>{sonuc.written}</strong> banka hareketi yazıldı
            {sonuc.opening ? ` · açılış bakiyesi ${para(sonuc.opening.minor)} işlendi` : ''} ·{' '}
            {sonuc.failed.length} hata · {sonuc.skipped.duplicate} mükerrer atlandı ·{' '}
            {sonuc.skipped.needsReview} inceleme bekliyor · {sonuc.skipped.error} hatalı satır yazılmadı.
          </p>
          {sonuc.balanceDifference.length > 0 && (
            <p style={{ margin: '6px 0 0', fontSize: 11.5, color: 'var(--warning-text, #8a6100)' }}>
              Bakiye farkı denetim kaydına yazıldı:{' '}
              {sonuc.balanceDifference.map(d => `${d.currency} ${para(d.differenceMinor)}`).join(' · ')}
            </p>
          )}
          {sonuc.failed.length > 0 && (
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 11.5, color: 'var(--danger-text)' }}>
              {sonuc.failed.slice(0, 10).map(f => (
                <li key={f.line}>{f.line ? `Satır ${f.line}: ` : ''}{f.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

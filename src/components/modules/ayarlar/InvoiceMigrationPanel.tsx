import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, XCircle } from 'lucide-react';
import { api } from '../../../services/api';
import { readMigrationSheet } from '../../../utils/migrationSheet';

/**
 * FATURA AKTARIMI (2026-12-06)
 * ============================
 * AKIŞ: dosya seç → kolonları eşle → ÖNİZLE → eşleşmeyenleri DÜZELT → onayla → sonuç.
 *
 * Önizlemede gösterilenler: oluşacak / inceleme / mükerrer / hata sayıları,
 * para birimi bazında toplamlar, satır bazında kaynak referansı ve gerekçe.
 *
 * YAZMA MEVCUT MALİ YOL: kullanıcı onayladığında sunucu
 * `DocumentConversionService.createInvoice` çağırır. Bu ekran fatura/stok/cari
 * hareketini KENDİSİ yazmaz. İçe aktarma YENİ BELGE GÖNDERMEZ.
 *
 * ÖNEMLİ: Önizleme sonrası eşleme/dosya değişirse onay GEÇERSİZ olur; sunucu
 * `REVISION_STALE` döner ve ekran önizlemeyi çöpe atıp yeniden hesaplama ister.
 */

type PreviewRow = {
  line: number; documentNo: string | null; date: string | null; operation: string;
  customerMatched: boolean; matchedCustomerCode?: string;
  customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
  itemCount: number; unmatchedProducts: string[]; totalMinor: number | null; currency: string;
  state: 'ready' | 'needs_review' | 'duplicate' | 'error'; messages: string[];
};

type Preview = {
  revision: string;
  rows: PreviewRow[];
  counts: { ready: number; needsReview: number; duplicate: number; error: number };
  totalsByCurrency: Array<{ currency: string; totalMinor: number; count: number }>;
  openingPolicy: { method: string | null; explanation: string; warnings: string[] };
};

/** Fatura aktarım dosyasındaki kolonlar → satır alanları. */
const ALANLAR: Array<{ key: string; label: string; adlar: string[] }> = [
  { key: 'uuid', label: 'Belge UUID', adlar: ['uuid', 'ettn', 'belgekimlik'] },
  { key: 'documentNo', label: 'Belge No', adlar: ['belgeno', 'faturno', 'faturano', 'evrakno', 'invoice'] },
  { key: 'date', label: 'Tarih', adlar: ['tarih', 'faturatarihi', 'date'] },
  { key: 'documentType', label: 'Belge Türü', adlar: ['belgeturu', 'faturaturu', 'tip', 'type'] },
  { key: 'customerTitle', label: 'Cari Ünvan', adlar: ['cariunvan', 'unvan', 'musteri', 'musteriunvani'] },
  { key: 'customerTaxId', label: 'VKN / TCKN', adlar: ['vkn', 'tckn', 'vergino', 'vergikimlikno'] },
  { key: 'total', label: 'Toplam', adlar: ['toplam', 'geneltoplam', 'tutar', 'total'] },
  { key: 'status', label: 'Ödeme durumu', adlar: ['odemedurumu', 'paymentstatus'] },
  { key: 'currency', label: 'Para Birimi', adlar: ['parabirimi', 'doviz', 'currency'] },
  { key: 'productCode', label: 'Ürün Kodu (satır)', adlar: ['urunkodu', 'stokkodu', 'malzemedi'] },
  { key: 'quantity', label: 'Miktar (satır)', adlar: ['miktar', 'adet', 'quantity'] },
  { key: 'unitPrice', label: 'Birim Fiyat (satır)', adlar: ['birimfiyat', 'fiyat', 'unitprice'] },
  { key: 'vatRate', label: 'KDV % (satır)', adlar: ['kdv', 'kdvorani', 'vat'] },
];

const norm = (s: string) => s.normalize('NFKD').toLowerCase()
  .replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');

const para = (minor: number | null) =>
  minor === null ? '—' : (minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const DURUMLAR: Record<PreviewRow['state'], { label: string; renk: string }> = {
  ready: { label: 'Hazır', renk: 'var(--success)' },
  needs_review: { label: 'İnceleme', renk: 'var(--warning-text, #8a6100)' },
  duplicate: { label: 'Mükerrer', renk: 'var(--text-muted)' },
  error: { label: 'Hata', renk: 'var(--danger-text)' },
};

export function InvoiceMigrationPanel() {
  const [raw, setRaw] = useState('');
  const [sheet, setSheet] = useState<{ columns: string[]; rows: string[][] }>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [transferDate, setTransferDate] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }));
  const [preview, setPreview] = useState<Preview>();
  /** satır → seçilen cari kimliği (kullanıcı düzeltmesi) */
  const [duzeltmeler, setDuzeltmeler] = useState<Record<number, string>>({});
  const [cariler, setCariler] = useState<Array<{ id: string; code: string; title: string }>>([]);
  /**
   * 2026-12-06 — DEPO ZORUNLU. `createInvoice` depo kapısından geçer
   * (`WAREHOUSE_ID_REQUIRED`); depo seçilmezse satır 'ready' görünse bile
   * YAZILAMAZ. Ölçüldü: UI depo göndermediği için aktarım PARTIAL oluyordu.
   * Depo burada AÇIKÇA seçilir; uydurma depo atanmaz.
   */
  const [depolar, setDepolar] = useState<Array<{ id: string; name: string }>>([]);
  const [depoId, setDepoId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sonuc, setSonuc] = useState<{ written: number; failed: Array<{ line: number; message: string }>; skipped: { duplicate: number; needsReview: number; error: number } }>();
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);

  // Depo listesi — aktarım için zorunlu.
  useEffect(() => {
    let mounted = true;
    api.getInvoiceMigrationOptions().then(res => {
      if (!mounted) return;
      const list = res.warehouses;
      setCariler(res.customers);
      setDepolar(list);
      setDepoId(current => list.some(w => w.id === current) ? current : list.length === 1 ? list[0].id : '');
    }).catch(reason => { if (mounted) setError(reason instanceof Error ? reason.message : 'Aktarım seçenekleri yüklenemedi.'); });
    return () => { mounted = false; };
  }, []);

  /** Kolon eşlemesini dosya başlıklarından otomatik öner (deterministik sözlük). */
  function eslemeOner(columns: string[]) {
    const next: Record<string, string> = {};
    for (const alan of ALANLAR) {
      const hit = columns.find(c => alan.adlar.some(ad => norm(c).includes(ad) || norm(c) === ad));
      if (hit) next[alan.key] = hit;
    }
    setMapping(prev => ({ ...next, ...prev }));
  }

  async function dosyaOku(file: File) {
    setError(''); setSonuc(undefined); setPreview(undefined); setDuzeltmeler({}); setRaw(''); setSheet(undefined);
    if (file.size > 2_000_000) { setError('En fazla 2 MB dosya seçin.'); return; }
    if (!/\.(csv|tsv|txt)$/i.test(file.name)) {
      setError('Bu sürümde yalnız CSV/TSV destekleniyor. Excel (.xlsx) desteği henüz yok — dosyayı CSV olarak kaydedin.');
      return;
    }
    try {
      const text = await file.text();
      const read = readMigrationSheet(text);
      setRaw(text);
      setSheet(read);
      setMapping({});
      eslemeOner(read.columns);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Dosya okunamadı.');
    }
  }

  /** Satırları API gövdesine çevir. Satır kalemleri aynı satırdaki kolonlardan gelir. */
  function satirlariOlustur() {
    if (!sheet) return [];
    const col = (k: string) => (mapping[k] ? sheet.columns.indexOf(mapping[k]) : -1);
    const idx = Object.fromEntries(ALANLAR.map(a => [a.key, col(a.key)]));
    const deger = (row: string[], k: string) => (idx[k] >= 0 ? (row[idx[k]] ?? '').trim() : '');

    const satirlar = sheet.rows.map((row, i) => {
      const kalem = idx.productCode >= 0 || idx.quantity >= 0
        ? [{
          productCode: deger(row, 'productCode') || undefined,
          quantity: deger(row, 'quantity') || undefined,
          unitPrice: deger(row, 'unitPrice') || undefined,
          vatRate: deger(row, 'vatRate') || undefined,
        }]
        : undefined;
      return {
        line: i + 1,
        uuid: deger(row, 'uuid') || undefined,
        documentNo: deger(row, 'documentNo') || undefined,
        date: deger(row, 'date') || undefined,
        documentType: deger(row, 'documentType') || undefined,
        customerTitle: deger(row, 'customerTitle') || undefined,
        customerTaxId: deger(row, 'customerTaxId') || undefined,
        total: deger(row, 'total') || undefined,
        status: deger(row, 'status') || undefined,
        currency: deger(row, 'currency') || undefined,
        items: kalem,
      };
    });
    return satirlar;
  }

  const overrides = Object.entries(duzeltmeler).map(([line, customerId]) => ({ line: Number(line), customerId }));

  async function onizle() {
    setError(''); setBusy(true); setSonuc(undefined);
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try {
      const res = await api.previewInvoiceMigration({
        rows: satirlariOlustur(), transferDate, overrides, includeOpeningBalances: false,
      }, controller.signal);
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
      const res = await api.applyInvoiceMigration({
        rows: satirlariOlustur(), transferDate, overrides, revision: preview.revision,
        // Depo ZORUNLU: seçilmeden yazma reddedilir (sunucu kapısı).
        warehouseId: depoId || undefined,
      });
      setSonuc({ written: res.written.length, failed: res.failed, skipped: res.skipped });
      setPreview(undefined);
    } catch (e) {
      // REVISION_STALE: onay geçersiz — önizleme çöpe atılır, yeniden hesaplanır.
      if (e instanceof Error && /önizleme eski/i.test(e.message)) {
        setPreview(undefined);
        setError('Veri veya eşleme değişti. Önizlemeyi yeniden alın.');
      } else {
        setError(e instanceof Error ? e.message : 'Aktarım tamamlanamadı.');
      }
    } finally { setBusy(false); }
  }

  const eslemeGecerli = !!mapping.documentType && !!mapping.date && (!!mapping.customerTaxId || !!mapping.customerTitle)
    && (!!mapping.uuid || !!mapping.documentNo) && !!mapping.productCode && !!mapping.quantity && !!mapping.unitPrice
    && !!mapping.status && !!mapping.currency;

  return (
    <section aria-label="Fatura aktarımı" data-testid="invoice-migration-panel" style={{ display: 'grid', gap: 14 }}>
      <div className="card-panel" style={{ padding: 16 }}>
        <h4 style={{ margin: 0, fontSize: 13, fontWeight: 800 }}>Fatura Aktarımı</h4>
        <p style={{ margin: '6px 0', fontSize: 12, color: 'var(--text-muted)' }}>
          Açık hesap TL alış ve satış faturalarını CSV/TSV ile aktarın. Her fatura için tek satır kullanın ve ödeme durumu ile para birimini belirtin.
        </p>
        <p style={{ margin: '6px 0 12px', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          Başka programdan fatura aktarın. Dosya okunur, kolonlar eşlenir, <strong>önce önizleme</strong> gösterilir;
          yalnız <strong>onayladığınız</strong> satırlar mevcut fatura servisi üzerinden yazılır.
          Aktarım <strong>yeni e-belge göndermez</strong>.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
          <label style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Devir tarihi <span style={{ color: 'var(--danger-text)' }}>*</span>
            <input type="date" className="form-input" value={transferDate}
              onChange={e => { setTransferDate(e.target.value); setPreview(undefined); }} style={{ display: 'block', marginTop: 3 }} />
          </label>
          <label style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Depo <span style={{ color: 'var(--danger-text)' }}>*</span>
            <select className="form-input" value={depoId} onChange={e => { setDepoId(e.target.value); setPreview(undefined); }}
              style={{ display: 'block', marginTop: 3, minWidth: 170 }}>
              <option value="">{depolar.length ? '— depo seçin —' : 'depo yok'}</option>
              {depolar.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label className="btn btn-secondary" style={{ cursor: 'pointer', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <FileUp size={14} /> CSV / TSV seç
            <input type="file" accept=".csv,.tsv,.txt" style={{ display: 'none' }}
              onChange={e => { const f = e.target.files?.[0]; if (f) void dosyaOku(f); e.target.value = ''; }} />
          </label>
          <a className="btn btn-secondary" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}
            href={`data:text/csv;charset=utf-8,${encodeURIComponent('﻿' + ALANLAR.map(a => a.label).join(';') + '\r\n')}`}
            download="fatura-aktarim-sablonu.csv">
            <Download size={14} /> Şablon
          </a>
        </div>

        {error && <p role="alert" style={{ marginTop: 10, fontSize: 12, color: 'var(--danger-text)' }}>{error}</p>}
      </div>

      {/* ── Kolon eşleme ─────────────────────────────────────────────────── */}
      {sheet && (
        <div className="card-panel" style={{ padding: 16 }}>
          <h5 style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700 }}>Kolon eşleme</h5>
          <p style={{ margin: '0 0 10px', fontSize: 11, color: 'var(--text-muted)' }}>
            {sheet.rows.length} veri satırı · {sheet.columns.length} kolon. Öneriler başlık sözlüğünden gelir; değiştirebilirsiniz.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            {ALANLAR.map(alan => (
              <label key={alan.key} style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {alan.label}
                <select className="form-input" style={{ display: 'block', marginTop: 3, height: 30 }}
                  value={mapping[alan.key] ?? ''}
                  onChange={e => { setMapping({ ...mapping, [alan.key]: e.target.value }); setPreview(undefined); }}>
                  <option value="">— yok —</option>
                  {sheet.columns.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={!eslemeGecerli || busy || !transferDate || !depoId} onClick={() => void onizle()}>
              {busy ? <Loader2 size={14} className="spin" /> : null} Önizle
            </button>
            {!eslemeGecerli && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)', alignSelf: 'center' }}>
                Belge türü, tarih, belge no veya UUID, VKN veya ünvan, ödeme durumu, para birimi, ürün kodu, miktar ve birim fiyatı eşleyin.
              </span>
            )}
            {eslemeGecerli && !depoId && (
              <span role="alert" style={{ fontSize: 11, color: 'var(--danger-text)', alignSelf: 'center' }}>
                Depo seçin — fatura stok hareketi için zorunludur.
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Önizleme ─────────────────────────────────────────────────────── */}
      {preview && (
        <div className="card-panel" style={{ padding: 16 }} data-testid="invoice-transfer-preview">
          <h5 style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700 }}>Önizleme</h5>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, marginBottom: 8 }}>
            <span style={{ color: 'var(--success)' }}><CheckCircle2 size={13} /> {preview.counts.ready} hazır</span>
            <span style={{ color: 'var(--warning-text, #8a6100)' }}><AlertTriangle size={13} /> {preview.counts.needsReview} inceleme</span>
            <span style={{ color: 'var(--text-muted)' }}>{preview.counts.duplicate} mükerrer</span>
            <span style={{ color: 'var(--danger-text)' }}><XCircle size={13} /> {preview.counts.error} hata</span>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 11.5, color: 'var(--text-muted)' }}>{preview.openingPolicy.explanation}</p>
          {preview.openingPolicy.warnings.map(w => (
            <p key={w} role="alert" style={{ margin: '0 0 6px', fontSize: 11.5, color: 'var(--warning-text, #8a6100)' }}>{w}</p>
          ))}

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                  <th style={{ padding: '6px 8px' }}>Satır</th>
                  <th style={{ padding: '6px 8px' }}>Belge</th>
                  <th style={{ padding: '6px 8px' }}>Tarih</th>
                  <th style={{ padding: '6px 8px' }}>Tür</th>
                  <th style={{ padding: '6px 8px' }}>Cari</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Toplam</th>
                  <th style={{ padding: '6px 8px' }}>Durum</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map(r => (
                  <tr key={r.line} style={{ borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' }}>
                    <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{r.line}</td>
                    <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{r.documentNo ?? '—'}</td>
                    <td style={{ padding: '6px 8px' }}>{r.date ?? '—'}</td>
                    <td style={{ padding: '6px 8px' }}>{r.operation}</td>
                    <td style={{ padding: '6px 8px', minWidth: 180 }}>
                      {r.customerMatched ? (
                        <span>{r.matchedCustomerCode}</span>
                      ) : (
                        <select className="form-input" style={{ height: 28, fontSize: 11 }}
                          value={duzeltmeler[r.line] ?? ''}
                          onChange={e => {
                            setDuzeltmeler({ ...duzeltmeler, [r.line]: e.target.value });
                            setPreview(undefined); // eşleme değişti → önizleme geçersiz
                          }}>
                          <option value="">— cari seçin —</option>
                          {cariler.map(c => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
                        </select>
                      )}
                      {r.customerCandidates?.length ? (
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{r.customerCandidates.length} aday — seçim gerekli</div>
                      ) : null}
                    </td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{para(r.totalMinor)}</td>
                    <td style={{ padding: '6px 8px', color: DURUMLAR[r.state].renk }}>
                      {DURUMLAR[r.state].label}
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
              <span key={t.currency}><strong>{t.currency}</strong> {para(t.totalMinor)} · {t.count} belge</span>
            ))}
          </div>

          <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={busy || !preview.counts.ready} onClick={() => void uygula()}>
              {preview.counts.ready} Faturayı Onayla ve Aktar
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setPreview(undefined)}>Vazgeç</button>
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
            <strong>{sonuc.written}</strong> fatura yazıldı · {sonuc.failed.length} hata ·{' '}
            {sonuc.skipped.duplicate} mükerrer atlandı · {sonuc.skipped.needsReview} inceleme bekliyor · {sonuc.skipped.error} hatalı satır yazılmadı.
          </p>
          {sonuc.failed.length > 0 && (
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 11.5, color: 'var(--danger-text)' }}>
              {sonuc.failed.slice(0, 10).map(f => <li key={f.line}>Satır {f.line}: {f.message}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

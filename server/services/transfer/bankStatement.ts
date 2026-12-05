/**
 * BANKA EKSTRESİ AYRIŞTIRMA VE MUTABAKAT (2026-12-05)
 * ==================================================
 * Ekstre satırlarını okur, işlem türünü KANITLA sınıflandırır ve para birimi
 * bazında `açılış + girişler − çıkışlar = kapanış` kontrolünü yapar.
 *
 * ⚠️ TEMEL KURAL: Kaynağın KANITLAMADIĞI işlem türü "kesin" atanmaz.
 *    Sınıflandırma üç durumdan biridir:
 *      • `kesin`   — açıklama/kod türü açıkça gösteriyor
 *      • `öneri`   — zayıf ipucu var (açıklamada anahtar kelime)
 *      • `belirsiz`— kanıt yok → İNCELEME listesine düşer, sessizce yazılmaz
 */
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { parseAmount, parseDate } from './normalize';

export type StatementTxnKind =
  | 'TRANSFER_IN'      // havale/EFT gelen (müşteri tahsilatı olabilir)
  | 'TRANSFER_OUT'     // havale/EFT giden (tedarikçi ödemesi olabilir)
  | 'POS_COLLECTION'   // POS/sanal POS tahsilatı
  | 'FEE'              // ücret/komisyon/masraf
  | 'INTEREST_IN'      // faiz geliri
  | 'INTEREST_OUT'     // faiz gideri
  | 'TAX'              // vergi (BSMV, damga)
  | 'LOAN_IN'          // kredi kullanımı
  | 'LOAN_PAYMENT'     // kredi taksiti
  | 'CHEQUE'           // çek/senet
  | 'INTERNAL_TRANSFER'// virman (banka içi / hesaplar arası)
  | 'UNKNOWN';

export interface StatementLine {
  /** Dosyadaki satır numarası (1 tabanlı, başlık hariç). */
  line: number;
  /** İşlem tarihi (ISO gün). */
  date: string | null;
  /** Valör tarihi — kaynak verdiyse. */
  valueDate: string | null;
  reference: string | null;
  description: string;
  /** Yön: giriş (+), çıkış (−). Ekstredeki tutar işaretinden VEYA borç/alacak kolonundan. */
  direction: 'IN' | 'OUT' | null;
  /** Mutlak tutar, KURUŞ. */
  amountMinor: number | null;
  currency: string;
  /** İşlem sonrası bakiye, KURUŞ (kaynak verdiyse). */
  balanceMinor: number | null;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  /** Açıklamadan çıkarılan fatura/belge referansı. */
  invoiceRefs: string[];
  kind: StatementTxnKind;
  kindConfidence: 'kesin' | 'öneri' | 'belirsiz';
  kindReason: string;
  /** Satır okunamadıysa sebep — sessizce atlanmaz. */
  error?: string;
}

export interface ParsedStatement {
  lines: StatementLine[];
  /** Okunamayan satır sayısı (sebebiyle `lines` içinde durur). */
  failed: number;
  currencies: string[];
}

// ── İşlem türü sınıflandırması ─────────────────────────────────────────────

/**
 * Açıklama + yön + tutar işaretinden işlem türü çıkarır.
 * Kural sırası ÖNEMLİDİR: en özel kalıp önce gelir.
 */
export function classifyTransaction(input: {
  description: string;
  direction: 'IN' | 'OUT' | null;
  amountMinor: number | null;
}): { kind: StatementTxnKind; confidence: 'kesin' | 'öneri' | 'belirsiz'; reason: string } {
  const d = String(input.description || '').toLocaleUpperCase('tr-TR');
  const yon = input.direction;

  const kurallar: Array<{ re: RegExp; kind: StatementTxnKind; confidence: 'kesin' | 'öneri'; reason: string }> = [
    // ── Ücret / komisyon / masraf ──
    { re: /\b(BANKA\s*MASRAF|MASRAF|KOMISYON|KOMİSYON|HAVALE\s*ÜCRET|EFT\s*ÜCRET|ISLEM\s*UCRET|İŞLEM\s*ÜCRET|DOSYA\s*MASRAF)/i, kind: 'FEE', confidence: 'kesin', reason: 'açıklamada masraf/komisyon' },
    // ── Vergi ──
    { re: /\b(BSMV|DAMGA\s*VERG|STOPAJ|VERGİ\s*TAHSİL|GELİR\s*VERG)/i, kind: 'TAX', confidence: 'kesin', reason: 'açıklamada vergi türü' },
    // ── Faiz ──
    { re: /\b(FAİZ|FAIZ)\b/i, kind: yon === 'OUT' ? 'INTEREST_OUT' : 'INTEREST_IN', confidence: 'kesin', reason: 'açıklamada faiz' },
    // ── POS ──
    { re: /\b(POS\s*(TAHSİL|TAHSIL|YATIRIM|ALACAK)|SANAL\s*POS|KREDİ\s*KARTI\s*TAHSİL)/i, kind: 'POS_COLLECTION', confidence: 'kesin', reason: 'açıklamada POS tahsilatı' },
    // ── Kredi ──
    { re: /\b(KREDİ\s*KULLANIM|KREDİ\s*ÖDEME|KREDI\s*TAKSIT|TAKSİT\s*ÖDEME|KREDI\s*TAKSI)/i, kind: yon === 'OUT' ? 'LOAN_PAYMENT' : 'LOAN_IN', confidence: 'kesin', reason: 'açıklamada kredi' },
    // ── Çek / senet ──
    { re: /\b(ÇEK|CEK|SENET)\b/i, kind: 'CHEQUE', confidence: 'kesin', reason: 'açıklamada çek/senet' },
    // ── Virman (banka içi / hesaplar arası) ──
    { re: /\b(VİRMAN|VIRMAN|HESAPLAR\s*ARASI|KENDİ\s*HESAB|TRANSFER\s*TO\s*OWN)/i, kind: 'INTERNAL_TRANSFER', confidence: 'kesin', reason: 'açıklamada virman' },
    // ── Havale/EFT — yön varsa kesin, yoksa öneri ──
    { re: /\b(HAVALE|EFT|FAST|SWIFT)\b/i, kind: yon === 'OUT' ? 'TRANSFER_OUT' : 'TRANSFER_IN', confidence: yon ? 'kesin' : 'öneri', reason: 'açıklamada havale/EFT' },
  ];

  for (const k of kurallar) {
    if (k.re.test(d)) return { kind: k.kind, confidence: k.confidence, reason: k.reason };
  }
  // Yön varsa "gelen/giden transfer" ÖNERİSİ verilebilir — ama KESİN değil:
  // her giriş tahsilat, her çıkış ödeme değildir.
  if (yon === 'IN') return { kind: 'TRANSFER_IN', confidence: 'öneri', reason: 'yalnız yön (giriş) biliniyor; tür kanıtlanmadı' };
  if (yon === 'OUT') return { kind: 'TRANSFER_OUT', confidence: 'öneri', reason: 'yalnız yön (çıkış) biliniyor; tür kanıtlanmadı' };
  return { kind: 'UNKNOWN', confidence: 'belirsiz', reason: 'işlem türü için kanıt yok' };
}

// ── Fatura referansı çıkarma ───────────────────────────────────────────────

/**
 * Açıklamadan belge numarası adaylarını çıkarır. UYDURMA YOK: yalnız
 * açıkça görünen kalıplar.
 */
export function extractInvoiceRefs(description: string): string[] {
  const metin = String(description || '');
  const bulunan = new Set<string>();
  // "FATURA NO: 123", "INV-2026-000123", "FTR2026000000123"
  for (const m of metin.matchAll(/\b((?:FTR|FAT|INV|FATURA)[-\s:]?[A-Z0-9]{4,20})\b/gi)) bulunan.add(m[1].replace(/[\s:]/g, '').toUpperCase());
  for (const m of metin.matchAll(/\b([A-Z]{2,4}\d{9,16})\b/g)) bulunan.add(m[1].toUpperCase());
  return [...bulunan].slice(0, 5);
}

// ── Satır ayrıştırma ───────────────────────────────────────────────────────

export interface RawStatementRow {
  [column: string]: string;
}

export interface StatementColumnMap {
  date?: string;
  valueDate?: string;
  reference?: string;
  description?: string;
  /** Tek tutar kolonu (işaretli) */
  amount?: string;
  /** VEYA ayrı borç/alacak kolonları */
  debit?: string;   // çıkış (banka senden aldı)
  credit?: string;  // giriş
  balance?: string;
  currency?: string;
  counterpartyName?: string;
  counterpartyIban?: string;
}

/**
 * Ham satırları `StatementLine`'a çevirir.
 *
 * DAVRANIŞ:
 *  • Ayrıştırılamayan satır ATILMAZ; `error` ile listede kalır (sessiz kayıp yok).
 *  • Tutar işareti ile borç/alacak kolonu ÇELİŞİRSE satır `error` alır.
 *  • Para birimi satırdan veya varsayılandan gelir; karışık ekstrede her satır
 *    kendi para birimini taşır.
 */
export function parseStatementRows(
  rows: readonly RawStatementRow[],
  map: StatementColumnMap,
  defaultCurrency = 'TRY',
): ParsedStatement {
  const lines: StatementLine[] = [];
  let failed = 0;
  const currencies = new Set<string>();

  rows.forEach((row, i) => {
    const line: StatementLine = {
      line: i + 1, date: null, valueDate: null, reference: null, description: '',
      direction: null, amountMinor: null, currency: normalizeCurrency(defaultCurrency),
      balanceMinor: null, counterpartyName: null, counterpartyIban: null, invoiceRefs: [],
      kind: 'UNKNOWN', kindConfidence: 'belirsiz', kindReason: '',
    };
    const hata: string[] = [];

    const al = (k?: string) => (k && row[k] !== undefined ? String(row[k]).trim() : '');

    const tarih = parseDate(al(map.date));
    if (!tarih.ok) hata.push(tarih.reason || 'Tarih okunamadı');
    else line.date = tarih.value;

    const valor = al(map.valueDate);
    if (valor) { const v = parseDate(valor); line.valueDate = v.ok ? v.value : null; }

    line.reference = al(map.reference) || null;
    line.description = al(map.description);
    line.counterpartyName = al(map.counterpartyName) || null;
    line.counterpartyIban = al(map.counterpartyIban).replace(/[\s-]/g, '').toUpperCase() || null;
    line.invoiceRefs = extractInvoiceRefs(line.description);

    const cur = normalizeCurrency(al(map.currency) || defaultCurrency);
    line.currency = cur;
    currencies.add(cur);

    const bakiye = al(map.balance);
    if (bakiye) { const b = parseAmount(bakiye, { allowNegative: true }); line.balanceMinor = b.ok ? b.minor : null; }

    // ── Tutar: tek kolon (işaretli) veya borç/alacak ──
    const tek = al(map.amount);
    const borc = al(map.debit);
    const alacak = al(map.credit);

    if (tek) {
      const a = parseAmount(tek, { allowNegative: true });
      if (!a.ok || a.minor === null) hata.push(a.reason || 'Tutar okunamadı');
      else {
        line.amountMinor = Math.abs(a.minor);
        line.direction = a.minor < 0 ? 'OUT' : 'IN';
        // Borç/alacak kolonları da doluysa ve yön ÇELİŞİRSE işaretle.
        if (borc || alacak) {
          const b = borc ? parseAmount(borc, { allowNegative: true }) : null;
          const c = alacak ? parseAmount(alacak, { allowNegative: true }) : null;
          const kolonYon = (c?.minor && c.minor > 0) ? 'IN' : (b?.minor && b.minor > 0) ? 'OUT' : null;
          if (kolonYon && kolonYon !== line.direction) {
            hata.push('Tutar işareti ile borç/alacak kolonu çelişiyor');
          }
        }
      }
    } else if (borc || alacak) {
      const b = borc ? parseAmount(borc, { allowNegative: true }) : null;
      const c = alacak ? parseAmount(alacak, { allowNegative: true }) : null;
      const bm = b?.ok ? Math.abs(b.minor || 0) : 0;
      const cm = c?.ok ? Math.abs(c.minor || 0) : 0;
      if (bm > 0 && cm > 0) hata.push('Hem borç hem alacak kolonu dolu — yön belirsiz');
      else if (bm > 0) { line.amountMinor = bm; line.direction = 'OUT'; }
      else if (cm > 0) { line.amountMinor = cm; line.direction = 'IN'; }
      else { line.amountMinor = 0; hata.push('Tutar kolonları boş'); }
    } else {
      hata.push('Tutar kolonu bulunamadı');
    }

    // ── Sınıflandırma ──
    const sinif = classifyTransaction({ description: line.description, direction: line.direction, amountMinor: line.amountMinor });
    line.kind = sinif.kind;
    line.kindConfidence = sinif.confidence;
    line.kindReason = sinif.reason;

    if (hata.length) { line.error = hata.join('; '); failed++; }
    lines.push(line);
  });

  return { lines, failed, currencies: [...currencies] };
}

// ── Bakiye mutabakatı ──────────────────────────────────────────────────────

export interface ReconciliationResult {
  currency: string;
  openingMinor: number | null;
  closingMinor: number | null;
  inMinor: number;
  outMinor: number;
  /** açılış + giriş − çıkış */
  expectedClosingMinor: number | null;
  /** kapanış − beklenen (kuruş). 0 = tutuyor. */
  differenceMinor: number | null;
  ok: boolean;
  /** Bakiye sırası ters mi (azalan)? */
  reversedOrder: boolean;
  warnings: string[];
}

/**
 * Para birimi bazında `açılış + girişler − çıkışlar = kapanış` kontrolü.
 *
 * • Bakiye sırası TERS (azalan) ise düzeltilir: açılış = son satırın bakiyesi,
 *   kapanış = ilk satırın bakiyesi; giriş/çıkış toplamları yine satırlardan.
 * • Tutar yönü ile bakiye DEĞİŞİMİ çelişirse uyarı üretilir (sessiz geçilmez).
 * • Para birimleri TOPLANMAZ; her biri ayrı sonuç verir.
 */
export function reconcileStatement(
  lines: readonly StatementLine[],
  currency = 'TRY',
): ReconciliationResult {
  const cur = normalizeCurrency(currency);
  const secili = lines.filter(l => normalizeCurrency(l.currency) === cur && !l.error && l.amountMinor !== null);
  const uyarilar: string[] = [];

  const bakiyeVar = secili.filter(l => l.balanceMinor !== null);
  let opening: number | null = null;
  let closing: number | null = null;
  let reversed = false;

  if (bakiyeVar.length >= 1) {
    /**
     * SIRA TESPİTİ — ardışık bakiye FARKLARINA bakılır (naif "ilk > son"
     * yetersiz: inişli-çıkışlı ekstrede yanıltır).
     *
     * İleri sırada her satırda: bakiye[i] − bakiye[i−1] === satırın etkisi.
     * Ters sırada bu denklem TUTMAZ, ters işaretli hâli tutar.
     * Hangisi daha çok satırda tutuyorsa o sıra geçerlidir.
     */
    // İLERİ: balance[i] − balance[i−1] === etki[i]
    const ileriTutan = bakiyeVar.reduce((acc, l, i) => {
      if (i === 0) return acc;
      const fark = l.balanceMinor! - bakiyeVar[i - 1].balanceMinor!;
      const etki = l.direction === 'IN' ? l.amountMinor! : -l.amountMinor!;
      return acc + (fark === etki ? 1 : 0);
    }, 0);
    // TERS: zamanda GERİ gidilir; önceki (daha yeni) satırın etkisi geri alınır:
    //   balance[i−1] − balance[i] === etki[i−1]
    const tersTutan = bakiyeVar.reduce((acc, l, i) => {
      if (i === 0) return acc;
      const fark = bakiyeVar[i - 1].balanceMinor! - l.balanceMinor!;
      const oncekiEtki = bakiyeVar[i - 1].direction === 'IN' ? bakiyeVar[i - 1].amountMinor! : -bakiyeVar[i - 1].amountMinor!;
      return acc + (fark === oncekiEtki ? 1 : 0);
    }, 0);

    reversed = tersTutan > ileriTutan;

    if (reversed) {
      // Ters sırada: ilk satır EN YENİ, son satır EN ESKİ.
      closing = bakiyeVar[0].balanceMinor!;
      const eski = bakiyeVar[bakiyeVar.length - 1];
      // Açılış = en eski satırın bakiyesi − o satırın etkisi
      opening = eski.balanceMinor! - (eski.direction === 'IN' ? eski.amountMinor! : -eski.amountMinor!);
      uyarilar.push('Bakiye sırası TERS (azalan) algılandı; açılış/kapanış buna göre düzeltildi.');
    } else {
      const ilkSatir = bakiyeVar[0];
      opening = ilkSatir.balanceMinor! - (ilkSatir.direction === 'IN' ? ilkSatir.amountMinor! : -ilkSatir.amountMinor!);
      closing = bakiyeVar[bakiyeVar.length - 1].balanceMinor!;
    }
  } else {
    uyarilar.push('Ekstrede bakiye kolonu yok; açılış/kapanış kontrolü YAPILAMADI.');
  }

  let inMinor = 0, outMinor = 0;
  for (const l of secili) {
    if (l.direction === 'IN') inMinor += l.amountMinor!;
    else if (l.direction === 'OUT') outMinor += l.amountMinor!;
  }

  // Tutar yönü ↔ bakiye değişimi çelişkisi (sıra yönüne göre)
  for (let i = 1; i < bakiyeVar.length; i++) {
    const onceki = bakiyeVar[i - 1], simdiki = bakiyeVar[i];
    // Ters sırada, anlamlı denklem onceki (daha yeni) satırın etkisidir.
    const fark = onceki.balanceMinor! - simdiki.balanceMinor!;
    const beklenen = onceki.direction === 'IN' ? onceki.amountMinor! : -onceki.amountMinor!;
    const ileriFark = simdiki.balanceMinor! - onceki.balanceMinor!;
    const ileriBeklenen = simdiki.direction === 'IN' ? simdiki.amountMinor! : -simdiki.amountMinor!;
    if (ileriFark !== ileriBeklenen && fark !== beklenen) {
      uyarilar.push(`Satır ${simdiki.line}: tutar yönü (${simdiki.direction}) ile bakiye değişimi (${ileriFark / 100}) çelişiyor.`);
    }
  }

  const expected = opening === null ? null : opening + inMinor - outMinor;
  const difference = closing !== null && expected !== null ? closing - expected : null;

  return {
    currency: cur,
    openingMinor: opening,
    closingMinor: closing,
    inMinor,
    outMinor,
    expectedClosingMinor: expected,
    differenceMinor: difference,
    ok: difference === 0,
    reversedOrder: reversed,
    warnings: uyarilar,
  };
}

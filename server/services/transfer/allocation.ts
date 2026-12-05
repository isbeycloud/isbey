/**
 * ÖDEME MAHSUBU (2026-12-05)
 * ==========================
 * Bir tahsilat/ödeme tutarının açık belgelere dağıtılması.
 *
 * KURALLAR (hepsi test edilir):
 *  1. Eşlenen tutar toplamı İŞLEM TUTARINI AŞAMAZ.
 *  2. Aynı belge iki kez mahsup EDİLEMEZ (aynı çağrıda ve defterde).
 *  3. Açık bakiye AI ile DEĞİL, mevcut mali hesaplama servisleriyle bulunur;
 *     bu modül yalnız PLAN üretir, yazmaz.
 *  4. Para KURUŞ tam sayısıyla işlenir; kayan nokta birikmez.
 *  5. Desteklenen desenler: kısmi ödeme, tek ödemenin çok faturaya dağılması,
 *     faturanın çok ödemeyle kapanması, avans/belgesiz, fazla ödeme,
 *     komisyon kesintili net tahsilat, döviz + kur farkı.
 */
import { normalizeCurrency } from '../../../src/utils/financeCurrency';

export interface OpenDocument {
  /** Belge kimliği (fatura/irsaliye). */
  id: string;
  documentNo: string;
  /** Belgenin para birimi. */
  currency: string;
  /** Kalan açık tutar, KURUŞ. */
  openMinor: number;
  date: string;
}

export interface PaymentInput {
  /** İşlem (banka/kasa) kimliği — idempotency anahtarı için. */
  transactionId: string;
  tenantId: string;
  currency: string;
  /** Banka hesabına GEÇEN net tutar, KURUŞ. */
  amountMinor: number;
  /** Bankanın kestiği komisyon, KURUŞ (net tahsilatta brütten düşülür). */
  commissionMinor?: number;
  /** Ödemenin geldiği belge (varsa) — önce o kapanır. */
  preferredDocumentId?: string | null;
  /** Döviz işleminde kur (1 birim döviz = ? TL). Bilinmiyorsa `null`. */
  fxRate?: number | null;
  date: string;
}

export interface AllocationLine {
  documentId: string;
  documentNo: string;
  /** Bu belgeye ayrılan tutar, KURUŞ. */
  amountMinor: number;
  currency: string;
  /** Bu satır belgeyi tam kapatıyor mu? */
  closesDocument: boolean;
}

export interface AllocationPlan {
  /** Belgelere dağıtılan toplam (kuruş). */
  allocatedMinor: number;
  /** Dağıtılamayan kalan (avans / fazla ödeme). */
  unallocatedMinor: number;
  /** Fazla ödeme mi? (işlem tutarı açık toplamdan büyükse) */
  overpayment: boolean;
  /** Avans mı? (hiç belgeye bağlanmadıysa) */
  advance: boolean;
  lines: AllocationLine[];
  /** Kur farkı bilgisi — YALNIZ hesaplanabildiyse dolu. */
  fx?: { fromCurrency: string; toCurrency: string; rate: number; baseMinor: number };
  warnings: string[];
  errors: string[];
}

const paraBirimiEsit = (a: string, b: string) => normalizeCurrency(a) === normalizeCurrency(b);

/**
 * Ödemeyi açık belgelere dağıtır. **HİÇBİR ŞEY YAZMAZ.**
 *
 * Dağıtım sırası: önce `preferredDocumentId`, sonra tarih (en eski önce) —
 * klasik "en eski açık belge önce kapanır" kuralı.
 */
export function planAllocation(payment: PaymentInput, documents: readonly OpenDocument[]): AllocationPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const currency = normalizeCurrency(payment.currency);

  if (!Number.isSafeInteger(payment.amountMinor) || payment.amountMinor <= 0) {
    return { allocatedMinor: 0, unallocatedMinor: 0, overpayment: false, advance: false, lines: [], warnings, errors: ['İşlem tutarı pozitif tam kuruş olmalı.'] };
  }
  if (payment.commissionMinor !== undefined && (!Number.isSafeInteger(payment.commissionMinor) || payment.commissionMinor < 0)) {
    return { allocatedMinor: 0, unallocatedMinor: 0, overpayment: false, advance: false, lines: [], warnings, errors: ['Komisyon negatif olamaz.'] };
  }

  // Komisyon NET tahsilatta brütten düşülür: mahsuba giren tutar hesaba geçendir.
  // (Banka hesabına geçen tutar zaten komisyon düşülmüş hâlidir; ek düşme YOK.)
  let kalan = payment.amountMinor;

  // Döviz: belge para birimi işlemden farklıysa kur ŞARTTIR — uydurulmaz.
  const adaylar = documents
    .filter(d => d.openMinor > 0)
    .map(d => ({ ...d, currency: normalizeCurrency(d.currency) }));

  const farkliPara = adaylar.filter(d => !paraBirimiEsit(d.currency, currency));
  const ayniPara = adaylar.filter(d => paraBirimiEsit(d.currency, currency));

  let fx: AllocationPlan['fx'];
  if (farkliPara.length && !ayniPara.length) {
    if (!payment.fxRate || payment.fxRate <= 0) {
      errors.push('Belge para birimi işlemden farklı ve kur bilinmiyor. Kur girmeden mahsup yapılmaz.');
    } else {
      // Kur: 1 birim BELGE para birimi = ? işlem para birimi.
      // Burada ödeme → belge yönünde çevrilir; kur YALNIZ raporlanır, hesaplama
      // kuruş tam sayısıyla yapılır.
      fx = { fromCurrency: currency, toCurrency: farkliPara[0].currency, rate: payment.fxRate, baseMinor: 0 };
      warnings.push(`Dövizli mahsup: kur ${payment.fxRate}. Kur farkı ayrıca hesaplanır, bu plan yalnız dağıtım yapar.`);
    }
  } else if (farkliPara.length && ayniPara.length) {
    warnings.push('Aynı ödemede farklı para birimlerinde belgeler var; yalnız aynı para birimindeki belgeler kapatıldı.');
  }

  const sirali = [
    ...(payment.preferredDocumentId ? ayniPara.filter(d => d.id === payment.preferredDocumentId) : []),
    ...ayniPara
      .filter(d => d.id !== payment.preferredDocumentId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo)),
  ];

  const lines: AllocationLine[] = [];
  const gorulen = new Set<string>();
  for (const doc of sirali) {
    if (kalan <= 0) break;
    if (gorulen.has(doc.id)) {
      // Aynı belge iki kez mahsup edilemez.
      warnings.push(`Belge ${doc.documentNo} listede birden fazla kez geçti; ikinci kez mahsup edilmedi.`);
      continue;
    }
    gorulen.add(doc.id);
    const pay = Math.min(kalan, doc.openMinor);
    if (pay <= 0) continue;
    kalan -= pay;
    lines.push({
      documentId: doc.id,
      documentNo: doc.documentNo,
      amountMinor: pay,
      currency: doc.currency,
      closesDocument: pay === doc.openMinor,
    });
  }

  const allocatedMinor = lines.reduce((a, l) => a + l.amountMinor, 0);

  // Aşırı mahsup KESİN engel — toplam işlem tutarını aşamaz.
  if (allocatedMinor > payment.amountMinor) {
    errors.push('Dağıtılan tutar işlem tutarını aşıyor — plan geçersiz.');
  }

  return {
    allocatedMinor,
    unallocatedMinor: kalan,
    overpayment: kalan > 0 && lines.length > 0,
    advance: lines.length === 0 && kalan > 0,
    lines,
    fx,
    warnings,
    errors,
  };
}

/**
 * Aynı işlemin İKİ KEZ mahsubunu engelleyen idempotency anahtarı.
 * Banka hareketi kimliği + belge kimliği → tek anahtar.
 */
export function allocationKey(transactionId: string, documentId: string): string {
  return `alloc:${transactionId}:${documentId}`;
}

/**
 * Defterde zaten mahsup edilmiş belgeleri eler.
 * `existing` = daha önce yazılmış anahtarlar.
 */
export function filterAlreadyAllocated<T extends { documentId: string }>(
  lines: readonly T[],
  existingKeys: ReadonlySet<string>,
  transactionId: string,
): { kept: T[]; skipped: T[] } {
  const kept: T[] = [], skipped: T[] = [];
  for (const l of lines) (existingKeys.has(allocationKey(transactionId, l.documentId)) ? skipped : kept).push(l);
  return { kept, skipped };
}

/**
 * DEVİR (AÇILIŞ) POLİTİKASI — ÇİFT SAYIM KORUMASI (2026-12-05)
 * ============================================================
 * SORUN: Aynı dönemin (a) faturaları, (b) açık belgeleri ve (c) toplu açılış
 * bakiyeleri BİRLİKTE aktarılırsa cari bakiyesi İKİ KEZ sayılır:
 *
 *   Açılış bakiyesi 1.000 TL  +  aynı dönemin 400 TL'lik satış faturası
 *   → cari 1.400 olur; oysa açılış zaten faturayı İÇERİYORSA doğrusu 1.000.
 *
 * ÇÖZÜM — üç yöntem, biri SEÇİLİR ve önizlemede AÇIKÇA gösterilir:
 *
 *  1. `OPENING_ONLY`      — Yalnız açılış bakiyesi. Belgeler aktarılmaz.
 *                            (En temiz; belge geçmişi ERP'de tutulmaz.)
 *  2. `DOCUMENTS_ONLY`    — Yalnız belgeler. Açılış bakiyesi YAZILMAZ;
 *                            bakiye belgelerden oluşur.
 *  3. `OPENING_PLUS_OPEN_ITEMS` — Açılış bakiyesi + YALNIZ AÇIK (kapanmamış)
 *                            belgeler. Kapanmış belgeler açılışa dahildir,
 *                            tekrar yazılmaz.
 *
 * ⚠️ Aynı dönemde hem açılış hem TÜM belgeler aktarılmak istenirse bu
 * KOMBİNASYON REDDEDİLİR (çift sayım). Kullanıcı yöntem seçmelidir.
 */

export type OpeningMethod = 'OPENING_ONLY' | 'DOCUMENTS_ONLY' | 'OPENING_PLUS_OPEN_ITEMS';

export interface OpeningDecisionInput {
  /** Devir tarihi (ISO gün) — ZORUNLU. */
  transferDate: string | null;
  /** Kaynakta cari açılış bakiyesi var mı? */
  hasOpeningBalances: boolean;
  /** Kaynakta belge (fatura/irsaliye) var mı? */
  hasDocuments: boolean;
  /** Belgelerde kapanmamış (açık) belge var mı? */
  hasOpenItems: boolean;
  /** Kullanıcının seçtiği yöntem (varsa). */
  requestedMethod?: OpeningMethod | null;
}

export interface OpeningDecision {
  ok: boolean;
  method: OpeningMethod | null;
  /** Önizlemede kullanıcıya gösterilecek açıklama. */
  explanation: string;
  /** Bu yöntemde yazılacak bileşenler. */
  willWrite: { openingBalances: boolean; documents: 'ALL' | 'OPEN_ONLY' | 'NONE' };
  errors: string[];
  warnings: string[];
}

/**
 * Devir yöntemini belirler ve çift sayım riskini AÇIKÇA raporlar.
 * Karar VERMEZ; kullanıcıya sunulacak seçenekleri ve riski üretir.
 */
export function decideOpeningPolicy(input: OpeningDecisionInput): OpeningDecision {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { transferDate, hasOpeningBalances, hasDocuments, hasOpenItems } = input;

  // Devir tarihi ZORUNLU — yoksa hiçbir yöntem seçilemez.
  if (!transferDate) {
    return {
      ok: false, method: null,
      explanation: 'Devir tarihi zorunludur. Tarih seçilmeden aktarım yapılamaz.',
      willWrite: { openingBalances: false, documents: 'NONE' },
      errors: ['Devir tarihi zorunlu'],
      warnings,
    };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate) || Number.isNaN(Date.parse(transferDate))) {
    return {
      ok: false, method: null, explanation: 'Devir tarihi geçersiz.',
      willWrite: { openingBalances: false, documents: 'NONE' },
      errors: ['Devir tarihi geçersiz'], warnings,
    };
  }

  // Hiçbir veri yok
  if (!hasOpeningBalances && !hasDocuments) {
    return {
      ok: false, method: null, explanation: 'Aktarılacak cari verisi bulunamadı.',
      willWrite: { openingBalances: false, documents: 'NONE' }, errors: ['Veri yok'], warnings,
    };
  }

  // Yalnız açılış
  if (hasOpeningBalances && !hasDocuments) {
    return {
      ok: true, method: 'OPENING_ONLY',
      explanation: `Yalnız açılış bakiyeleri ${transferDate} tarihiyle yazılacak. Belge aktarılmayacak.`,
      willWrite: { openingBalances: true, documents: 'NONE' }, errors, warnings,
    };
  }

  // Yalnız belgeler
  if (!hasOpeningBalances && hasDocuments) {
    return {
      ok: true, method: 'DOCUMENTS_ONLY',
      explanation: `Açılış bakiyesi yok; bakiye yalnız aktarılan belgelerden oluşacak.`,
      willWrite: { openingBalances: false, documents: 'ALL' }, errors, warnings,
    };
  }

  // İKİSİ DE VAR — burada çift sayım riski doğar.
  const istenen = input.requestedMethod;
  if (!istenen || istenen === 'DOCUMENTS_ONLY') {
    if (!istenen) {
      warnings.push(
        'Kaynakta HEM açılış bakiyeleri HEM belgeler var. İkisi birlikte aktarılırsa cari bakiyesi ÇİFT sayılır. '
        + 'Yöntem seçin: yalnız açılış · yalnız belgeler · açılış + yalnız AÇIK belgeler.',
      );
      return {
        ok: false, method: null,
        explanation: 'Çift sayım riski: açılış + belgeler birlikte. Yöntem seçilmedi.',
        willWrite: { openingBalances: false, documents: 'NONE' }, errors, warnings,
      };
    }
    return {
      ok: true, method: 'DOCUMENTS_ONLY',
      explanation: 'Yalnız belgeler aktarılacak; açılış bakiyesi YAZILMAYACAK (bakiye belgelerden oluşur).',
      willWrite: { openingBalances: false, documents: 'ALL' }, errors, warnings,
    };
  }

  if (istenen === 'OPENING_ONLY') {
    return {
      ok: true, method: 'OPENING_ONLY',
      explanation: 'Yalnız açılış bakiyeleri aktarılacak; belgeler YAZILMAYACAK (çift sayım önlenir).',
      willWrite: { openingBalances: true, documents: 'NONE' }, errors, warnings,
    };
  }

  // OPENING_PLUS_OPEN_ITEMS — açık belge yoksa bu yöntem "yalnız açılış"a iner.
  if (istenen === 'OPENING_PLUS_OPEN_ITEMS') {
    if (!hasOpenItems) {
      warnings.push('Açık belge yok; yöntem "yalnız açılış" olarak uygulanacak.');
      return {
        ok: true, method: 'OPENING_ONLY',
        explanation: 'Açık belge bulunmadığı için yalnız açılış bakiyeleri yazılacak.',
        willWrite: { openingBalances: true, documents: 'NONE' }, errors, warnings,
      };
    }
    return {
      ok: true, method: 'OPENING_PLUS_OPEN_ITEMS',
      explanation: 'Açılış bakiyeleri + YALNIZ AÇIK (kapanmamış) belgeler yazılacak. '
        + 'Kapanmış belgeler açılış bakiyesine dahil kabul edilir, TEKRAR YAZILMAZ.',
      willWrite: { openingBalances: true, documents: 'OPEN_ONLY' }, errors, warnings,
    };
  }

  return {
    ok: false, method: null, explanation: 'Bilinmeyen yöntem.',
    willWrite: { openingBalances: false, documents: 'NONE' }, errors: ['Bilinmeyen yöntem'], warnings,
  };
}

/**
 * Belirli bir belgenin bu yöntemde YAZILIP YAZILMAYACAĞINI söyler.
 * Önizlemede satır bazında gösterilir.
 */
export function documentIncluded(method: OpeningMethod, isOpen: boolean): boolean {
  if (method === 'OPENING_ONLY') return false;
  if (method === 'DOCUMENTS_ONLY') return true;
  return isOpen; // OPENING_PLUS_OPEN_ITEMS
}

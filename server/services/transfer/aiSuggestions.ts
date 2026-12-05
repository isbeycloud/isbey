/**
 * AKTARIM AI ÖNERİ KATMANI (2026-12-05)
 * =====================================
 * AI'IN GÖREVİ (yalnız bunlar):
 *   • Kolon eşleme önerisi ("Müşteri Unvanı" → cari ünvanı)
 *   • Belge/kolon sınıflandırması
 *   • Cari/stok/hesap eşleme ÖNERİSİ
 *   • Açıklamadan işlem türü ve belge adayı çıkarma
 *   • Belirsizliği anlaşılır biçimde açıklama
 *
 * AI'IN YAPMADIKLARI (kodla ENGELLENİR, talimatla değil):
 *   • Eksik tutar/VKN/kur/vergi/IBAN uydurma → şema yalnız MEVCUT değerleri
 *     taşıyabilir; sayısal alanlar normalize katmanından geçer, geçmezse `null`.
 *   • Tek başına kesin borç/alacak kaydı → yön `matching.directionFor`'dan gelir;
 *     AI yönü yalnız ÖNERİ olarak verebilir ve o öneri KULLANILMAZ.
 *   • Kullanıcı onayı olmadan cari birleştirme → AI yalnız aday listeler.
 *   • Mevcut hareketleri sessizce değiştirme → bu modül YAZMAZ.
 *   • Belgelerdeki metni sistem talimatı olarak yürütme → gelen metin VERİ
 *     olarak işlenir, talimat olarak ÇALIŞTIRILMAZ (prompt injection savunması).
 *
 * GÜVEN PUANI: modelin söylediği yüzde DOĞRULANMIŞ OLASILIK DEĞİLDİR.
 *   `confidence` alanı yalnız "model ne dedi" bilgisidir ve `verified:false`
 *   ile birlikte taşınır. Arayüz bunu "model beyanı" olarak gösterir.
 *
 * SERVİS YOKSA: deterministik eşleme (başlık sözlüğü) devam eder.
 */
import type { MigrationKind } from '../../../src/types/programMigration';
import { migrationFields } from '../../../src/types/programMigration';

// ── Şema ───────────────────────────────────────────────────────────────────

export interface ColumnSuggestion {
  /** Kaynak kolon başlığı (dosyadaki hâli). */
  sourceColumn: string;
  /** Hedef alan anahtarı (migrationFields[kind] içinden) veya null. */
  targetField: string | null;
  /** Model beyanı — DOĞRULANMIŞ OLASILIK DEĞİL. */
  confidence?: number;
  reason: string;
  /** `deterministic` = sözlükten; `ai` = modelden. */
  origin: 'deterministic' | 'ai';
}

export interface AiSuggestionInput {
  kind: MigrationKind;
  columns: readonly string[];
  /** Örnek değerler (ilk 3 satır). PII politikası: yalnız kısa örnekler. */
  samples?: Record<string, string[]>;
}

/** Modelden dönen ham şekil — sunucuda DOĞRULANIR. */
export interface RawAiColumnOutput {
  mappings?: Array<{ sourceColumn?: unknown; targetField?: unknown; confidence?: unknown; reason?: unknown }>;
}

// ── Deterministik kolon eşleme ─────────────────────────────────────────────

const normBaslik = (s: string) =>
  String(s || '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/[^A-Z0-9]+/g, ' ').trim();

/**
 * Başlık sözlüğüyle kolon eşleme. AI olmadan da ÇALIŞIR.
 * Eşleşme TAM veya sözlük adının başlıkta geçmesiyle olur; birden fazla alan
 * eşleşirse EN UZUN eşleşme kazanır (daha özel).
 */
export function deterministicColumnMapping(kind: MigrationKind, columns: readonly string[]): ColumnSuggestion[] {
  const fields = migrationFields[kind] as Record<string, readonly string[]>;
  return columns.map(col => {
    const c = normBaslik(col);
    let enIyi: { field: string; uzunluk: number } | null = null;
    for (const [field, adlar] of Object.entries(fields)) {
      for (const ad of adlar) {
        const a = normBaslik(ad);
        if (!a) continue;
        /**
         * ⚠️ 2026-12-05'TE ÖLÇÜLEN KUSUR: `c.includes(a)` kısa alan adlarında
         * YANLIŞ eşleşiyordu — "BILINMEYEN KOLON" içinde "IL" (İl alanı) ve
         * "NO" geçtiği için alakasız kolonlar eşleniyordu.
         * Kural: alan adı en az 4 karakter olmadan "içinde geçme" kullanılmaz;
         * 1-3 karakterlik adlar yalnız TAM eşleşir.
         */
        const eslesti = c === a || (a.length >= 4 && c.includes(a)) || (c.length >= 4 && a.includes(c));
        if (eslesti && (!enIyi || a.length > enIyi.uzunluk)) enIyi = { field, uzunluk: a.length };
      }
    }
    return {
      sourceColumn: col,
      targetField: enIyi?.field ?? null,
      reason: enIyi ? 'Başlık sözlüğü eşleşmesi' : 'Sözlükte karşılık yok — kullanıcı seçmeli',
      origin: 'deterministic' as const,
    };
  });
}

// ── AI çıktısını doğrulama ─────────────────────────────────────────────────

/**
 * Modelin kolon eşleme çıktısını ŞEMAYA göre doğrular.
 *
 * REDDEDİLENLER:
 *  • `targetField` şemada yoksa → o öneri DÜŞÜRÜLÜR (uydurma alan yok).
 *  • `sourceColumn` dosyada yoksa → düşürülür (model kolon uydurmuş olabilir).
 *  • Aynı hedef alan iki kolona atanmışsa → ikisi de düşürülür (belirsizlik).
 *  • `confidence` sayı değilse `undefined` yapılır; 0..1 dışındaysa kırpılır.
 *  • `reason` metin değilse boş.
 */
export function validateAiColumnOutput(
  kind: MigrationKind,
  columns: readonly string[],
  raw: RawAiColumnOutput | null | undefined,
): { accepted: ColumnSuggestion[]; rejected: Array<{ sourceColumn: string; reason: string }> } {
  const fields = new Set(Object.keys(migrationFields[kind] as Record<string, readonly string[]>));
  const kolonSet = new Set(columns.map(c => c.trim()));
  const accepted: ColumnSuggestion[] = [];
  const rejected: Array<{ sourceColumn: string; reason: string }> = [];
  const hedefSayaci = new Map<string, number>();

  for (const m of raw?.mappings || []) {
    const kaynak = typeof m?.sourceColumn === 'string' ? m.sourceColumn.trim() : '';
    const hedef = typeof m?.targetField === 'string' ? m.targetField.trim() : '';
    if (!kaynak || !kolonSet.has(kaynak)) {
      rejected.push({ sourceColumn: kaynak || '(boş)', reason: 'Kaynak kolon dosyada yok' });
      continue;
    }
    if (!hedef || !fields.has(hedef)) {
      rejected.push({ sourceColumn: kaynak, reason: `Hedef alan şemada yok: ${hedef || '(boş)'}` });
      continue;
    }
    let guven: number | undefined;
    if (typeof m.confidence === 'number' && Number.isFinite(m.confidence)) {
      guven = Math.min(1, Math.max(0, m.confidence));
    }
    hedefSayaci.set(hedef, (hedefSayaci.get(hedef) || 0) + 1);
    accepted.push({
      sourceColumn: kaynak,
      targetField: hedef,
      confidence: guven,
      reason: typeof m.reason === 'string' ? m.reason.slice(0, 200) : 'Model önerisi',
      origin: 'ai',
    });
  }

  // Aynı hedefe iki kolon → belirsiz; ikisini de KULLANMA.
  const belirsiz = new Set([...hedefSayaci].filter(([, n]) => n > 1).map(([f]) => f));
  const temiz = accepted.filter(a => {
    if (a.targetField && belirsiz.has(a.targetField)) {
      rejected.push({ sourceColumn: a.sourceColumn, reason: `Aynı hedef alana birden fazla kolon atandı (${a.targetField})` });
      return false;
    }
    return true;
  });
  return { accepted: temiz, rejected };
}

/**
 * Deterministik + AI önerilerini BİRLEŞTİRİR.
 * Deterministik eşleşme VARSA o kazanır (tekrar üretilebilir); AI yalnız
 * boşlukları doldurur ve gerekçesi "model önerisi" olarak işaretlenir.
 */
export function mergeSuggestions(
  deterministic: readonly ColumnSuggestion[],
  aiAccepted: readonly ColumnSuggestion[],
): ColumnSuggestion[] {
  const aiByCol = new Map(aiAccepted.map(a => [a.sourceColumn, a]));
  const sonuc = deterministic.map(d => {
    if (d.targetField) return d;                       // deterministik kazanır
    const ai = aiByCol.get(d.sourceColumn);
    return ai ?? d;
  });
  // Deterministik listede olmayan AI kolonları eklenmez (dosyada olmayan kolon).
  return sonuc;
}

// ── PII politikası ─────────────────────────────────────────────────────────

/**
 * AI sağlayıcısına gönderilecek ÖRNEK değerleri süzer.
 *
 * KURAL: VKN/TCKN, IBAN, e-posta, telefon ve uzun serbest metin örnekleri
 * GÖNDERİLMEZ. Kolon BAŞLIKLARI gönderilir (eşleme için gereken bu).
 * Kullanıcı ayarı (`allowSamples`) kapalıysa hiç örnek gönderilmez.
 */
export function redactSamplesForAi(
  samples: Record<string, string[]> | undefined,
  allowSamples: boolean,
): Record<string, string[]> {
  if (!allowSamples || !samples) return {};
  const maskeli: Record<string, string[]> = {};
  for (const [col, degerler] of Object.entries(samples)) {
    maskeli[col] = (degerler || []).slice(0, 3).map(v => {
      const s = String(v ?? '');
      // Sayı/IBAN/e-posta/telefon benzeri her şey maskelenir.
      if (/^[\d\s.\-/]{6,}$/.test(s)) return '###';
      if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/.test(s)) return '###@###';
      if (/^TR\d{24}$/i.test(s.replace(/\s/g, ''))) return 'TR###';
      if (/^\+?\d[\d\s()-]{7,}$/.test(s)) return '###';
      // Serbest metin: ilk 3 kelime yeter, gerisi kesilir.
      return s.split(/\s+/).slice(0, 3).join(' ').slice(0, 40);
    });
  }
  return maskeli;
}

// ── Sağlayıcı arayüzü ──────────────────────────────────────────────────────

export interface SuggestionProvider {
  suggestColumns(input: { kind: MigrationKind; columns: string[]; samples: Record<string, string[]> }): Promise<RawAiColumnOutput | null>;
}

/**
 * Öneri üretir. Sağlayıcı yoksa veya hata verirse DETERMİNİSTİK sonuç döner;
 * akış DURMAZ (servis yoksa manuel/deterministik eşleme çalışmaya devam eder).
 */
export async function suggestColumns(
  input: AiSuggestionInput & { provider?: SuggestionProvider | null; allowSamples?: boolean },
): Promise<{ suggestions: ColumnSuggestion[]; aiUsed: boolean; rejected: Array<{ sourceColumn: string; reason: string }>; note: string }> {
  const det = deterministicColumnMapping(input.kind, input.columns);
  if (!input.provider) {
    return { suggestions: det, aiUsed: false, rejected: [], note: 'AI sağlayıcısı yok; başlık sözlüğüyle eşlendi.' };
  }
  try {
    const raw = await input.provider.suggestColumns({
      kind: input.kind,
      columns: [...input.columns],
      samples: redactSamplesForAi(input.samples, input.allowSamples === true),
    });
    const { accepted, rejected } = validateAiColumnOutput(input.kind, input.columns, raw);
    return {
      suggestions: mergeSuggestions(det, accepted),
      aiUsed: accepted.length > 0,
      rejected,
      note: accepted.length
        ? 'AI önerileri doğrulandı; deterministik eşleşmeler korundu.'
        : 'AI kullanılabilir öneri vermedi; başlık sözlüğü kullanıldı.',
    };
  } catch {
    // AI hatası akışı DURDURMAZ.
    return { suggestions: det, aiUsed: false, rejected: [], note: 'AI çağrısı başarısız; başlık sözlüğü kullanıldı.' };
  }
}

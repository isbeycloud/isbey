/**
 * İŞBEY CLOUD — MİZAN & E-DEFTER YOL GÖSTERİCİSİ (2027-01-01)
 * ===========================================================
 * Dönem için mizan denkliğini, bilanço denkliğini, yevmiye kayıtlarını,
 * dönem kilidini, e-defter hazırlık durumunu, firma bilgilerinin
 * eksiksizliğini ve anomali taramasını kural tabanlı olarak denetler;
 * her kontrol için adım adım yönlendirme metni üretir.
 *
 * DÜRÜSTLÜK: Bu bir LLM çıktısı DEĞİLDİR. "Yapay zekâ destekli" etiketi,
 * mevcut kural-tabanlı denetim motorunun (hesap denkliği + anomali
 * taraması) dönem bağlamında özetlenmesi anlamına gelir. Sahte ilerleme,
 * sahte "berat gönderildi" iddiası veya gerçekte yapılmamış işlem
 * bildirimi ÜRETİLMEZ; yalnız ölçülebilir durumlar raporlanır.
 *
 * TENANT: tenantId çağıran tarafından token'dan çözülür; bu servis
 * isteğe ait başka bir tenantId KABUL ETMEZ.
 */
import { storage } from '../db/storage';
import type { AccountingAccount } from '../db/schema';
import {
  deriveJournal, trialBalance, balanceSheet, DEFAULT_CHART,
} from './accountingLedger';
import { isRealPeriod, findPeriodLock } from './periodLock';
import { AnomalyService } from './ai/anomalyService';
import { verifyJournalSnapshot } from './journalSnapshot';
import type { JournalEntry, SkippedRecord } from './accountingLedger';

export type GuidanceStatus = 'ok' | 'warning' | 'error' | 'info';

export interface GuidanceCheck {
  id: string;
  title: string;
  status: GuidanceStatus;
  detail: string;
  guide: string;
  /** Yönlendirme düğmesinin açacağı muhasebe sekmesi (istemci içi). */
  actionTab?: 'mizan' | 'fisler' | 'yevmiye' | 'kebir' | 'gelir' | 'bilanco' | 'donemkilit';
}

export interface AccountingGuidance {
  tenantId: string;
  period: string;
  generatedAt: string;
  engine: 'rule-based';
  score: number;
  mizanReady: boolean;
  eDefterReady: boolean;
  blockers: string[];
  summary: string;
  checks: GuidanceCheck[];
  metrics: {
    entryCountInPeriod: number;
    totalDebit: number;
    totalCredit: number;
    balanceDifference: number;
    skippedCount: number;
    anomalyCount: number;
    invalidSnapshotCount: number;
    anomalyScanFailed: boolean;
  };
}

const fmt = (n: number): string =>
  (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** İstemci saat diliminden bağımsız: işletim bölgesi (Europe/Istanbul) dönemi. */
function currentPeriodIstanbul(): string {
  try {
    const s = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const m = /^(\d{4})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}`;
  } catch { /* yedeğe düşülür */ }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function periodBounds(period: string): { from: string; to: string; year: number; month: number } {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${period}-01`,
    to: `${period}-${String(lastDay).padStart(2, '0')}`,
    year, month,
  };
}

export function buildAccountingGuidance(tenantId: string, periodInput?: string): AccountingGuidance {
  const period = periodInput && isRealPeriod(periodInput) ? periodInput : currentPeriodIstanbul();
  const { from, to, year, month } = periodBounds(period);
  const db = storage.getState();

  // Kendi firma hesap planı (varsayılan plan kopyaları her firmaya uygulanır —
  // route katmanındaki accountsOf ile aynı sahiplik kuralı).
  const storedAccounts = (db.accountingAccounts || []).filter((a) => {
    const owner = (a as { tenantId?: string }).tenantId;
    return !owner || owner === tenantId || tenantId === 'tnt-isbey';
  });
  const accounts: AccountingAccount[] = (storedAccounts.length ? storedAccounts : DEFAULT_CHART) as unknown as AccountingAccount[];

  const derived = deriveJournal(db, tenantId);
  // Kapanmış dönemler DONMUŞ snapshot fişleriyle değiştirilir (mizan ekranıyla aynı kural).
  const snaps = (db.accountingJournalSnapshots || []).filter((sn) =>
    (sn.tenantId || '') === tenantId || (!sn.tenantId && tenantId === 'tnt-isbey'));
  const closedPeriods = new Set(snaps.map((sn) => sn.period));
  const frozen: JournalEntry[] = [];
  const invalidSnapshots: string[] = [];
  for (const sn of snaps) {
    if (!verifyJournalSnapshot(sn)) invalidSnapshots.push(sn.period);
    for (const e of sn.entries) frozen.push(e as unknown as JournalEntry);
  }
  const entries: JournalEntry[] = [
    ...frozen,
    ...derived.entries.filter((e) => !closedPeriods.has((e.date || '').slice(0, 7))),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
  // Atlanan kayıtlar: kapanmış dönemlerde DONMUŞ görüntünün skipped listesi esastır;
  // açık dönemlerde türetilmiş liste. Aynı belge iki listede de varsa tek sayılır.
  const snapSkipped: SkippedRecord[] = [];
  for (const sn of snaps) {
    for (const sk of (sn.skipped || [])) snapSkipped.push({ source: sk.source, documentNo: sk.documentNo, reason: sk.reason });
  }
  const snapSkippedKeys = new Set(snapSkipped.map((sk) => `${sk.source}|${sk.documentNo}`));
  const derivedSkipped = (derived.skipped || []).filter((sk) => !snapSkippedKeys.has(`${sk.source}|${sk.documentNo}`));
  const skipped: SkippedRecord[] = [...snapSkipped, ...derivedSkipped];

  // Geçici mizan ve bilanço dönem SONUNA KADAR birikimli hesaplanır
  // (yalnız dönem içi hareketler bilanço denkliğini yanıltır).
  const tb = trialBalance(entries, accounts, undefined, to);
  const bs = balanceSheet(entries, accounts, undefined, to);
  const entriesInPeriod = entries.filter((e) => e.date >= from && e.date <= to);

  const lock = findPeriodLock(db, tenantId, period);

  const tenant = (db.tenants || []).find((t) => t.id === tenantId);
  const firmaOk = Boolean(tenant && String(tenant.title || '').trim() && String(tenant.taxNumber || '').trim());

  const defterRecords = ((db as unknown as { defterRecords?: Array<Record<string, unknown>> }).defterRecords || []);
  const defter = defterRecords.find((r) =>
    (r.customerId === tenantId || (tenant?.taxNumber && r.taxNumber === tenant.taxNumber)) &&
    Number(r.year) === year && Number(r.month) === month);
  const defterStatus = defter ? String(defter.status || '') : '';
  const yevmiyeBerat = defter ? String(defter.yevmiyeBeratStatus || '') : '';
  const kebirBerat = defter ? String(defter.kebirBeratStatus || '') : '';
  const beratError = yevmiyeBerat === 'ERROR' || kebirBerat === 'ERROR';

  let anomalies: Array<{ title?: string; message?: string }> = [];
  let anomalyScanFailed = false;
  try {
    anomalies = AnomalyService.detectAnomalies(tenantId) as Array<{ title?: string; message?: string }>;
  } catch { anomalies = []; anomalyScanFailed = true; }

  const checks: GuidanceCheck[] = [];

  checks.push({
    id: 'donem-goruntusu-butunlugu',
    title: 'Dönem Kapanış Görüntüsü Bütünlüğü (Snapshot Hash)',
    status: invalidSnapshots.length === 0 ? 'ok' : 'error',
    detail: invalidSnapshots.length > 0
      ? `${invalidSnapshots.length} kapanış görüntüsünün hash doğrulaması BAŞARISIZ: ${invalidSnapshots.join(', ')}`
      : (snaps.length > 0 ? `${snaps.length} kapanış görüntüsü hash doğrulamasından geçti` : 'Kapanmış dönem görüntüsü yok'),
    guide: invalidSnapshots.length > 0
      ? '1) Hash doğrulaması geçmeyen dönem görüntüsü mizanı güvenilmez kılar; bu görüntülerle e-defter HAZIRLANAMAZ. 2) Veritabanı bütünlüğünü kontrol edin ve destek ile iletişime geçin; görüntüyü kendiniz düzenlemeyin. 3) Doğrulama geçene kadar mizan/e-defter "hazır" sayılmaz.'
      : 'Kapanış anlık görüntülerinin hash bütünlüğü doğrulandı; donmuş fişler değişmemiş.',
    actionTab: 'donemkilit',
  });

  checks.push({
    id: 'mizan-dengesi',
    title: 'Mizan Dengesi (Borç = Alacak)',
    status: tb.balanced ? 'ok' : 'error',
    detail: tb.balanced
      ? `Borç toplamı ${fmt(tb.totalDebit)} ₺ = Alacak toplamı ${fmt(tb.totalCredit)} ₺`
      : `Borç ${fmt(tb.totalDebit)} ₺, Alacak ${fmt(tb.totalCredit)} ₺ — fark ${fmt(Math.abs(tb.totalDebit - tb.totalCredit))} ₺`,
    guide: tb.balanced
      ? 'Mizan denk. E-defter hazırlığında bu denklik, yevmiye defterinin temel şartıdır.'
      : '1) "Yevmiye" sekmesinde tek taraflı/eksik fişleri bulun. 2) Fişi düzenleyip borç ve alacak toplamlarını eşitleyin. 3) Atlanan kayıtlar bölümündeki belge fişlerini tamamlayın, sonra bu paneli yenileyin.',
    actionTab: 'mizan',
  });

  checks.push({
    id: 'bilanco-denkligi',
    title: 'Bilanço Denkliği (Aktif = Pasif + Öz Kaynak)',
    status: bs.balanced ? 'ok' : 'error',
    detail: bs.balanced
      ? `Fark 0,00 ₺ (Aktif ${fmt(bs.assets.total)} ₺)`
      : `Fark ${fmt(bs.difference)} ₺ — Aktif ${fmt(bs.assets.total)} ₺, Pasif+ÖzKaynak ${fmt(bs.liabilities.total)} ₺`,
    guide: bs.balanced
      ? 'Bilanço denk: dönem sonu invariantı sağlanıyor.'
      : '1) "Bilanço" sekmesinde farkı veren hesap grubunu inceleyin. 2) Eksik yansıtılan gelir/gider veya açılış bakiyelerini kontrol edin. 3) Dönem net kârı öz kaynağa eklenmiştir; fark sürüyorsa açılış kayıtlarını gözden geçirin.',
    actionTab: 'bilanco',
  });

  checks.push({
    id: 'yevmiye-kayitlari',
    title: 'Dönem Yevmiye Kayıtları',
    status: entriesInPeriod.length > 0 ? 'ok' : 'warning',
    detail: entriesInPeriod.length > 0
      ? `${period} döneminde ${entriesInPeriod.length} yevmiye fişi oluşmuş`
      : `${period} döneminde yevmiye fişi yok`,
    guide: entriesInPeriod.length > 0
      ? '"Yevmiye" sekmesinden fiş numaralarının sürekliliğini (atlama/tekrar) kontrol edin; e-defterde yevmiye sıra numarası esastır.'
      : '1) Bu dönemde fatura/gider/kasa hareketi varsa fişlerin üretilmesi gerekir; "Fişler" sekmesinde belgelerin yevmiyeye yansıdığını doğrulayın. 2) Dönemde hiç hareket yoksa bu uyarıyı yok sayabilirsiniz.',
    actionTab: 'yevmiye',
  });

  checks.push({
    id: 'donem-kilidi',
    title: 'Dönem Kilidi ve Kapanışı',
    status: lock ? 'ok' : 'warning',
    detail: lock
      ? `${period} dönemi kilitli — bu döneme artık kayıt girilemez`
      : `${period} dönemi henüz kilitlenmedi (açık)`,
    guide: lock
      ? 'Dönem kapanışı anlık görüntüsü alındı; e-defter bu görüntü üzerinden hazırlanır. Düzeltme gerekirse yalnız kilidi açma yetkisiyle açın.'
      : '1) Dönemdeki tüm belgeler girildikten ve mizan dengelendikten sonra "Dönem Kilitleri" sekmesinden dönemi kapatın. 2) Kilit, yevmiye anlık görüntüsünü sabitleyerek e-defter tutarlılığını korur.',
    actionTab: 'donemkilit',
  });

  if (defter && beratError) {
    checks.push({
      id: 'edefter-hazirlik',
      title: 'E-Defter Hazırlık Kaydı',
      status: 'error',
      detail: `${year}/${String(month).padStart(2, '0')} e-defteri: genel durum ${defterStatus || '—'}, yevmiye beratı: ${yevmiyeBerat || '—'}, kebir beratı: ${kebirBerat || '—'}`,
      guide: '1) Genel durum başarılı görünse de beratlardan biri ERROR durumunda — e-defter GİB onayı ALINMIŞ SAYILMAZ. 2) Hata nedenini e-defter ekranından inceleyin ve kaydı yeniden hazırlayın. 3) Yevmiye ve kebir beratları ayrı ayrı başarılı olmadan dönem tamamlanmış sayılmaz.',
      actionTab: 'donemkilit',
    });
  } else if (!defter) {
    checks.push({
      id: 'edefter-hazirlik',
      title: 'E-Defter Hazırlık Kaydı',
      status: 'warning',
      detail: `${year}/${String(month).padStart(2, '0')} için e-defter hazırlık kaydı yok`,
      guide: '1) Önce mizan dengesini ve dönem kilidini tamamlayın. 2) Dönem kapanışı sonrası e-defter (yevmiye + kebir) hazırlığını başlatın. 3) Berat durumu (imza/GİB onayı) bu panelde izlenir; gönderim onayı ayrıca verilir.',
      actionTab: 'donemkilit',
    });
  } else if (defterStatus === 'ERROR') {
    checks.push({
      id: 'edefter-hazirlik',
      title: 'E-Defter Hazırlık Kaydı',
      status: 'error',
      detail: `${year}/${String(month).padStart(2, '0')} e-defter kaydı HATA durumunda`,
      guide: '1) Hatanın kaynağını e-defter ekranında inceleyin (eksik fiş, dengesiz kayıt veya kimlik bilgisi). 2) Kaynağı giderip kaydı yeniden hazırlayın; hatalı berat GİB\'e gönderilmiş SAYILMAZ.',
      actionTab: 'donemkilit',
    });
  } else if (defterStatus === 'SENT' || defterStatus === 'GIB_APPROVED') {
    checks.push({
      id: 'edefter-hazirlik',
      title: 'E-Defter Hazırlık Kaydı',
      status: 'ok',
      detail: `${year}/${String(month).padStart(2, '0')} e-defteri: ${defterStatus}`,
      guide: 'Berat durumu izlenmektedir. Yevmiye ve kebir beratları GİB onayına kadar bu panelden takip edilir.',
      actionTab: 'donemkilit',
    });
  } else {
    checks.push({
      id: 'edefter-hazirlik',
      title: 'E-Defter Hazırlık Kaydı',
      status: 'info',
      detail: `${year}/${String(month).padStart(2, '0')} e-defter kaydı mevcut — durum: ${defterStatus || 'HAZIRLIK'}`,
      guide: 'Kayıt hazırlık aşamasında. Mizan dengesi ve dönem kilidi tamamlandıktan sonra imza/berat adımına geçin.',
      actionTab: 'donemkilit',
    });
  }

  checks.push({
    id: 'firma-bilgileri',
    title: 'Firma Kimlik Bilgileri (VKN/Unvan)',
    status: firmaOk ? 'ok' : 'error',
    detail: firmaOk
      ? `${String(tenant?.title)} — VKN kayıtlı`
      : 'Firma unvanı veya vergi numarası eksik',
    guide: firmaOk
      ? 'E-defter başlık bilgileri bu bilgilerle oluşturulur; değişiklik olursa kaydı yeniden hazırlayın.'
      : '1) Firma Ayarları ekranından unvan ve vergi numarasını tamamlayın. 2) Eksik kimlik bilgisiyle e-defter başlığı (berat) oluşturulamaz.',
  });

  let anomalyStatus: GuidanceStatus = 'ok';
  let anomalyDetail = 'Mükerrer fatura, KDV uyumsuzluğu, eksik VKN, şüpheli tutar veya eşleşmeyen banka hareketi bulunamadı';
  let anomalyGuide = 'Denetim masası temiz. Yine de dönem kapanışı öncesi son faturaları gözden geçirin.';
  if (anomalyScanFailed) {
    anomalyStatus = 'error';
    anomalyDetail = 'Anomali taraması tamamlanamadı — sonuç BİLİNMİYOR (sıfır anomali sayılmadı)';
    anomalyGuide = '1) Sayfayı yenileyip yeniden denetleyin; tarama hatası sürerse destek ile iletişime geçin. 2) Tarama tamamlanmadan sonuç "temiz" varsayılmamalı ve e-defter hazırlığına geçilmemelidir.';
  } else if (anomalies.length > 0) {
    anomalyStatus = 'warning';
    anomalyDetail = `${anomalies.length} anomali bulundu — ilk: ${String(anomalies[0]?.title || anomalies[0]?.message || '').slice(0, 120)}`;
    anomalyGuide = '1) AI Denetim Masası listesindeki her anomaliyi belgeyle karşılaştırın. 2) Mükerrer/uyumsuz kayıtları düzeltip bu paneli yenileyin. 3) Anomaliler temizlenmeden e-defter hazırlığına geçilmemesi önerilir.';
  }

  checks.push({
    id: 'anomali-taramasi',
    title: 'Anomali Taraması (AI Denetim Masası)',
    status: anomalyStatus,
    detail: anomalyDetail,
    guide: anomalyGuide,
    actionTab: 'mizan',
  });

  checks.push({
    id: 'yansitilamayan-kayitlar',
    title: 'Yevmiyeye Yansıtılamayan Kayıtlar',
    status: skipped.length === 0 ? 'ok' : 'warning',
    detail: skipped.length === 0
      ? 'Tüm kaynak belgeler yevmiye fişine dönüştü'
      : `${skipped.length} kayıt yansıtılamadı — ilk: ${skipped[0].source} ${skipped[0].documentNo} (${skipped[0].reason})`,
    guide: skipped.length === 0
      ? 'Kayıp fiş yok; mizan eksiksizdir.'
      : '1) Listedeki belge fişlerinin eksik alanlarını tamamlayın (hesap, KDV, cari). 2) "Fişler" sekmesinden atlanan belgeleri tek tek açın. 3) Düzeltme sonrası mizanı yenileyin.',
    actionTab: 'fisler',
  });

  const weight: Record<GuidanceStatus, number> = { ok: 1, warning: 0.5, info: 0.5, error: 0 };
  const score = checks.length
    ? Math.round((checks.reduce((s, c) => s + weight[c.status], 0) / checks.length) * 100)
    : 0;

  const mizanReady = tb.balanced && bs.balanced && invalidSnapshots.length === 0;
  const defterCheck = checks.find((c) => c.id === 'edefter-hazirlik');
  const eDefterReady = mizanReady && entriesInPeriod.length > 0 && firmaOk && defterCheck?.status !== 'error' && !anomalyScanFailed;
  const blockers = checks.filter((c) => c.status === 'error').map((c) => c.id);
  const warnings = checks.filter((c) => c.status === 'warning');

  let summary: string;
  if (blockers.length > 0) {
    const first = checks.find((c) => c.status === 'error');
    summary = `Öncelikle ${blockers.length} kritik konuyu giderin. İlk adım: ${first?.title} — ${first?.guide ?? ''}`;
  } else if (eDefterReady) {
    summary = `Mizan denk, bilanço tutuyor ve ${period} dönemi e-defter hazırlığına uygun (hazırlık skoru %${score}). Kalan ${warnings.length} uyarıyı gözden geçirip dönem kilidi ile kapanışı tamamlayın.`;
  } else if (warnings.length > 0) {
    summary = `Kritik engel yok; hazırlık skoru %${score}. ${warnings.length} uyarıyı tamamlarsanız e-defter adımına geçebilirsiniz: ${warnings.map((w) => w.title).join(', ')}.`;
  } else {
    summary = `Tüm kontroller olumlu (skor %${score}). Dönem kilidini kapatıp e-defter hazırlığını başlatabilirsiniz.`;
  }

  return {
    tenantId,
    period,
    generatedAt: new Date().toISOString(),
    engine: 'rule-based',
    score,
    mizanReady,
    eDefterReady,
    blockers,
    summary,
    checks,
    metrics: {
      entryCountInPeriod: entriesInPeriod.length,
      totalDebit: tb.totalDebit,
      totalCredit: tb.totalCredit,
      balanceDifference: bs.difference,
      skippedCount: skipped.length,
      anomalyCount: anomalies.length,
      invalidSnapshotCount: invalidSnapshots.length,
      anomalyScanFailed,
    },
  };
}

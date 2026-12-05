/**
 * AKTARIM: NORMALİZASYON, YÖN, CARİ EŞLEME, MAHSUP (2026-12-05)
 * ============================================================
 * Sahte/sentetik veri; ağa ÇIKMAZ, canlı mali kayıt OLUŞMAZ.
 *
 * Ölçülen sözleşmeler
 * -------------------
 *  N1  Tarih biçimleri + takvimde olmayan tarih reddi.
 *  N2  Türkçe/İngilizce sayı, parantez/eksi, binlik-ondalık ayrımı.
 *  N3  IBAN normalizasyonu + mod-97 doğrulaması.
 *  N4  VKN/TCKN kontrol hanesi (gerçek numaralarla).
 *  N5  Ünvan benzerliği KESİN KİMLİK DEĞİL.
 *  Y1  Borç/alacak yönü: satış/alış/tahsilat/ödeme/iade/ters kayıt.
 *  Y2  Virman ve açılış yön ÜRETMEZ (çağıran belirler).
 *  Y3  Cari TİPİNDEN yön çıkarılmaz (BOTH cari).
 *  E1  Cari eşleme: VKN > kaynak kimlik > IBAN > belge > ünvan.
 *  E2  Ortak IBAN / çoklu aday → otomatik seçim YOK.
 *  E3  Aynı VKN iki kartta → kullanıcı seçmeli.
 *  E4  Tenant izolasyonu: başka firmanın carisi eşleşmez.
 *  E5  Aynı adlı iki banka hesabı OTOMATİK BİRLEŞMEZ.
 *  M1  Kısmi ödeme.
 *  M2  Tek ödeme → çok fatura.
 *  M3  Fatura → çok ödeme (kalan doğru).
 *  M4  Aşırı mahsup engeli (toplam > işlem).
 *  M5  Avans / belgesiz ödeme.
 *  M6  Fazla ödeme.
 *  M7  Komisyon kesintili net tahsilat.
 *  M8  Döviz: kur yoksa mahsup YOK.
 *  M9  Aynı belge iki kez mahsup edilmez.
 *  M10 İdempotency anahtarı.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferMatchingTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferMatchingTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const { parseDate, parseAmount, normalizeIban, normalizeTaxId, nameSimilarity } =
  await import('../services/transfer/normalize');
const { directionFor, cashDirectionFor, matchCustomer, matchMoneyAccount } =
  await import('../services/transfer/matching');
const { planAllocation, allocationKey, filterAlreadyAllocated } =
  await import('../services/transfer/allocation');

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

// ── N1: tarih ─────────────────────────────────────────────────────────────
bekle('N1 ISO', parseDate('2026-12-05').value === '2026-12-05');
bekle('N1 DD.MM.YYYY', parseDate('05.12.2026').value === '2026-12-05');
bekle('N1 D/M/YYYY', parseDate('5/12/2026').value === '2026-12-05');
bekle('N1 DD-MM-YYYY', parseDate('05-12-2026').value === '2026-12-05');
bekle('N1 DDMMYYYY', parseDate('05122026').value === '2026-12-05');
bekle('N1 Excel seri', parseDate(46000).ok === true, parseDate(46000).value || '');
bekle('N1 takvimde olmayan (31.02)', parseDate('31.02.2026').ok === false);
bekle('N1 13. ay reddi', parseDate('13.13.2026').ok === false);
bekle('N1 boş tarih reddi', parseDate('').ok === false);
bekle('N1 çöp metin reddi', parseDate('yarın').ok === false);

// ── N2: tutar ─────────────────────────────────────────────────────────────
bekle('N2 TR "1.234,56"', parseAmount('1.234,56').minor === 123456);
bekle('N2 EN "1,234.56"', parseAmount('1,234.56').minor === 123456);
bekle('N2 "1234,5"', parseAmount('1234,5').minor === 123450);
bekle('N2 "1.234" binlik', parseAmount('1.234').minor === 123400);
bekle('N2 "1234.56" ondalık', parseAmount('1234.56').minor === 123456);
bekle('N2 parantez negatif', parseAmount('(1.234,56)', { allowNegative: true }).minor === -123456);
bekle('N2 eksi negatif', parseAmount('-1.234,56', { allowNegative: true }).minor === -123456);
bekle('N2 negatif izin yoksa red', parseAmount('-5').ok === false);
bekle('N2 "1.234,56 TL"', parseAmount('1.234,56 TL').minor === 123456);
bekle('N2 boş = 0', parseAmount('').minor === 0);
bekle('N2 kuruş birikimi yok (0.1+0.2)', parseAmount('0,10').minor + parseAmount('0,20').minor === 30);
bekle('N2 çöp metin red', parseAmount('abc').ok === false);

// ── N3: IBAN ──────────────────────────────────────────────────────────────
const ib = normalizeIban('tr33 0006 1005 1978 6457 8413 26');
bekle('N3 normalize', ib.value === 'TR330006100519786457841326');
bekle('N3 mod-97 geçerli', ib.checksumValid === true);
bekle('N3 bozuk checksum', normalizeIban('TR330006100519786457841327').checksumValid === false);
bekle('N3 kısa TR IBAN red', normalizeIban('TR3300061005197864578413').ok === false);
bekle('N3 boş IBAN red', normalizeIban('').ok === false);

// ── N4: VKN/TCKN ──────────────────────────────────────────────────────────
bekle('N4 gerçek VKN geçerli', normalizeTaxId('1681136628').ok === true);
bekle('N4 gerçek TCKN geçerli', normalizeTaxId('10000000146').ok === true);
bekle('N4 bozuk VKN red', normalizeTaxId('1681136629').ok === false);
bekle('N4 9 hane red', normalizeTaxId('123456789').ok === false);
bekle('N4 VKN türü', normalizeTaxId('1681136628').kind === 'VKN');

// ── N5: isim benzerliği ───────────────────────────────────────────────────
bekle('N5 benzer ünvan yüksek', nameSimilarity('ACME TEKNOLOJİ A.Ş.', 'Acme Teknoloji') > 0.5);
bekle('N5 farklı ünvan düşük', nameSimilarity('ACME TEKNOLOJİ', 'BETA GIDA') < 0.2);

// ── Y1/Y2: yön ────────────────────────────────────────────────────────────
bekle('Y1 satış faturası → DEBIT', directionFor('SALES_INVOICE') === 'DEBIT');
bekle('Y1 satış iadesi → CREDIT', directionFor('SALES_RETURN') === 'CREDIT');
bekle('Y1 alış faturası → CREDIT', directionFor('PURCHASE_INVOICE') === 'CREDIT');
bekle('Y1 alış iadesi → DEBIT', directionFor('PURCHASE_RETURN') === 'DEBIT');
bekle('Y1 tahsilat → CREDIT', directionFor('COLLECTION') === 'CREDIT');
bekle('Y1 ödeme → DEBIT', directionFor('PAYMENT') === 'DEBIT');
bekle('Y1 tahsilat iadesi → DEBIT', directionFor('COLLECTION_REFUND') === 'DEBIT');
bekle('Y1 ödeme iadesi → CREDIT', directionFor('PAYMENT_REFUND') === 'CREDIT');
bekle('Y2 virman yön ÜRETMEZ', directionFor('TRANSFER') === null);
bekle('Y2 açılış yön ÜRETMEZ', directionFor('OPENING_BALANCE') === null);
bekle('Y2 bilinmeyen yön ÜRETMEZ (sessiz borç yok)', directionFor('UNKNOWN') === null);
bekle('Y1 kasa: tahsilat IN', cashDirectionFor('COLLECTION') === 'IN');
bekle('Y1 kasa: ödeme OUT', cashDirectionFor('PAYMENT') === 'OUT');
bekle('Y2 kasa: virman nötr', cashDirectionFor('TRANSFER') === null);

// ── E1–E4: cari eşleme ────────────────────────────────────────────────────
const T = 'tnt-tr-a', T2 = 'tnt-tr-b';
const cari = (id: string, ek: Partial<any> = {}) => ({
  id, tenantId: T, code: id.toUpperCase(), title: `Firma ${id}`, taxNumber: '', nationalId: '', iban: '',
  type: 'BOTH', currency: 'TRY', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: '', updatedAt: '', ...ek,
});
const db: any = {
  customers: [
    cari('c1', { taxNumber: '1681136628', title: 'ACME TEKNOLOJİ A.Ş.' }),
    cari('c2', { title: 'BETA GIDA LTD.', iban: 'TR330006100519786457841326' }),
    cari('c3', { title: 'GAMA SANAYİ', iban: 'TR330006100519786457841326' }), // c2 ile AYNI IBAN
    cari('c4', { taxNumber: '1681136628', title: 'ACME KOPYA' }),              // c1 ile AYNI VKN
    { ...cari('x1'), tenantId: T2, title: 'ACME TEKNOLOJİ A.Ş.' },             // BAŞKA FİRMA
  ],
  bankAccounts: [
    { id: 'b1', tenantId: T, name: 'Ziraat TL', iban: 'TR120001000123456789012345', currency: 'TRY', accountNo: '12345' },
    { id: 'b2', tenantId: T, name: 'İş Bankası TL', iban: 'TR120001000123456789012345', currency: 'TRY', accountNo: '99999' },
    { id: 'b3', tenantId: T, name: 'Kasa TL', iban: '', currency: 'TRY', accountNo: '' },
    { id: 'b4', tenantId: T, name: 'Aynı Ad', iban: '', currency: 'TRY', accountNo: '' },
    { id: 'b5', tenantId: T, name: 'Aynı Ad', iban: '', currency: 'TRY', accountNo: '' },
  ],
  cashRegisters: [{ id: 'k1', tenantId: T, name: 'Merkez Kasa', currency: 'TRY' }],
  currentTransactions: [],
};

{
  // c4 aynı VKN'e sahip → çoklu aday (E3)
  const r = matchCustomer(db, { tenantId: T, taxId: '1681136628' });
  bekle('E3 aynı VKN iki kartta → OTOMATİK SEÇİM YOK', r.matched === null && r.ambiguous.length === 2, r.reason);

  // Tek VKN eşleşmesi için c4'ü geçici çıkar
  const dbTek = { ...db, customers: db.customers.filter((c: any) => c.id !== 'c4') };
  const r2 = matchCustomer(dbTek, { tenantId: T, taxId: '1681136628' });
  bekle('E1 VKN eşleşmesi kesin (TAX_ID)', r2.matched?.customer.id === 'c1' && r2.tier === 'TAX_ID');

  const r3 = matchCustomer(dbTek, { tenantId: T, iban: 'TR330006100519786457841326' });
  bekle('E2 ortak IBAN → OTOMATİK SEÇİM YOK', r3.matched === null && r3.ambiguous.length === 2, r3.reason);

  const r4 = matchCustomer(dbTek, { tenantId: T, sourceCustomerId: 'c2' });
  bekle('E1 kaynak kimlik eşleşmesi', r4.matched?.customer.id === 'c2' && r4.tier === 'SOURCE_ID');

  const r5 = matchCustomer(dbTek, { tenantId: T, title: 'ACME TEKNOLOJİ A.Ş.' });
  bekle('N5/E1 ünvan benzerliği KESİN eşleşme YAPMAZ', r5.matched === null && r5.tier === 'NAME_AMOUNT_DATE', r5.reason);
  bekle('E1 ünvan benzerliği aday olarak döner', r5.ambiguous.length >= 1);

  const r6 = matchCustomer(dbTek, { tenantId: T2, taxId: '1681136628' });
  bekle('E4 başka firmanın carisi EŞLEŞMEZ (tenant izolasyonu)',
    r6.matched === null || r6.matched.customer.tenantId === T2, JSON.stringify(r6.matched?.customer?.tenantId));

  const r7 = matchCustomer(dbTek, { tenantId: T, title: 'TAMAMEN ALAKASIZ İSİM XYZ' });
  bekle('E1 alakasız ünvan eşleşmez', r7.tier === 'NONE');

  // E5: banka hesabı
  const b1 = matchMoneyAccount(db, { tenantId: T, iban: 'TR120001000123456789012345', kind: 'BANK' });
  bekle('E5 ortak IBAN iki banka hesabında → OTOMATİK BİRLEŞTİRME YOK',
    b1.matched === null && b1.ambiguous.length === 2, b1.reason);
  const b3 = matchMoneyAccount(db, { tenantId: T, name: 'Aynı Ad', currency: 'TRY', kind: 'BANK' });
  bekle('E5 aynı ADLI iki hesap → kullanıcı seçmeli', b3.matched === null && b3.ambiguous.length === 2, b3.reason);
  const k1 = matchMoneyAccount(db, { tenantId: T, name: 'Merkez Kasa', currency: 'TRY', kind: 'CASH' });
  bekle('E5 kasa eşleşmesi', k1.matched?.id === 'k1');
}

// ── M1–M10: mahsup ────────────────────────────────────────────────────────
const belge = (id: string, openMinor: number, date = '2026-10-01', currency = 'TRY') =>
  ({ id, documentNo: `F-${id}`, openMinor, date, currency });
const odeme = (amountMinor: number, ek: Partial<any> = {}) =>
  ({ transactionId: 'tx-1', tenantId: T, currency: 'TRY', amountMinor, date: '2026-11-01', ...ek });

{
  // M1 kısmi
  const p1 = planAllocation(odeme(40000), [belge('d1', 100000)]);
  bekle('M1 kısmi ödeme', p1.lines.length === 1 && p1.lines[0].amountMinor === 40000 && !p1.lines[0].closesDocument);
  bekle('M1 kalan mahsup edilmedi', p1.allocatedMinor === 40000 && p1.unallocatedMinor === 0);

  // M2 tek ödeme → çok fatura
  const p2 = planAllocation(odeme(150000), [belge('d1', 100000), belge('d2', 80000, '2026-10-05')]);
  bekle('M2 tek ödeme iki faturaya dağılır', p2.lines.length === 2 && p2.lines[0].closesDocument && p2.lines[1].amountMinor === 50000);

  // M3 fatura → çok ödeme
  const acik = belge('d3', 100000);
  const o1 = planAllocation(odeme(30000, { transactionId: 'tx-a' }), [acik]);
  const kalan = acik.openMinor - o1.allocatedMinor;
  const o2 = planAllocation(odeme(30000, { transactionId: 'tx-b' }), [{ ...acik, openMinor: kalan }]);
  bekle('M3 iki ödeme sonrası kalan doğru', kalan === 70000 && o2.allocatedMinor === 30000 && kalan - o2.allocatedMinor === 40000);

  // M4 aşırı mahsup
  const p4 = planAllocation(odeme(50000), [belge('d1', 30000), belge('d2', 30000)]);
  bekle('M4 dağıtılan toplam işlem tutarını AŞMAZ', p4.allocatedMinor <= 50000, `dağıtılan=${p4.allocatedMinor}`);

  // M5 avans
  const p5 = planAllocation(odeme(25000), []);
  bekle('M5 belge yoksa AVANS', p5.advance === true && p5.allocatedMinor === 0 && p5.unallocatedMinor === 25000);

  // M6 fazla ödeme
  const p6 = planAllocation(odeme(120000), [belge('d1', 100000)]);
  bekle('M6 fazla ödeme bildirilir', p6.overpayment === true && p6.unallocatedMinor === 20000);

  // M7 komisyon kesintili
  const p7 = planAllocation(odeme(98000, { commissionMinor: 2000 }), [belge('d1', 100000)]);
  bekle('M7 komisyonlu net tahsilat: hesaba geçen 98.000 dağıtılır',
    p7.allocatedMinor === 98000 && p7.unallocatedMinor === 0, `dağıtılan=${p7.allocatedMinor}`);

  // M8 döviz, kur yok
  const p8 = planAllocation(odeme(50000, { currency: 'TRY' }), [belge('d1', 100000, '2026-10-01', 'USD')]);
  bekle('M8 kur yoksa USD belgeye MAHSUP YOK', p8.allocatedMinor === 0 && p8.errors.length > 0, p8.errors.join('; '));

  // M9 aynı belge iki kez
  const p9 = planAllocation(odeme(20000), [belge('d1', 30000), belge('d1', 30000)]);
  bekle('M9 aynı belge iki kez mahsup EDİLMEZ', p9.lines.length === 1, `satır=${p9.lines.length}`);

  // M10 idempotency
  const key1 = allocationKey('tx-1', 'd1');
  const filtre = filterAlreadyAllocated([{ documentId: 'd1' }, { documentId: 'd2' }], new Set([key1]), 'tx-1');
  bekle('M10 idempotency: işlenmiş belge ATLANIR', filtre.skipped.length === 1 && filtre.kept.length === 1);
  bekle('M10 anahtar işlem+belge içerir', key1 === 'alloc:tx-1:d1');

  // Ek: para birimi karışık toplama YOK
  const p11 = planAllocation(odeme(100000, { currency: 'TRY' }), [belge('d1', 50000, '2026-10-01', 'USD'), belge('d2', 100000)]);
  bekle('M11 farklı para birimi TOPLANMAZ (yalnız TRY belge)', p11.lines.every(l => l.currency === 'TRY'));
}

console.log(`\nAktarım eşleme/mahsup: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) console.log('Başarısızlar:\n- ' + basarisiz.join('\n- '));

import { randomUUID } from 'node:crypto';

/**
 * HIZLI BELGE MODELLERİ — e-SMM + e-Müstahsil / e-Gider Pusulası (2026-12-31)
 * ============================================================================
 * Alan kanıtları:
 *  - e-SMM üst gövde: HizliWebApp.Services.InputReceiptModel
 *    { AppType, DestinationIdentifier, EMail, Smm, LocalId, UpdateDocument,
 *      IsDraft, IsDraftSend, IsPreview } (üçüncü taraf DTO dokümanı).
 *    AppType 6 = e-SMM (CancelDocument sözleşmesi, docs/41).
 *  - e-Müstahsil gövde: satıcının KENDİ örnek dosyası
 *    (econnect.../Gerekliler/SendCreditNoteModel.txt) —
 *    [{ mustahsil: { mustahsilBaslik, aliciBilgileri, mustahsilKalem, ... } }]
 *    Mustahsil_Tipi "MUSTAHSILMAKBUZ", Senaryo "EARSIVBELGE",
 *    tarihler "gg.aa.yyyy" + "ss:dd" biçiminde, Gönderim_Sekli "KAGIT"
 *    (örnekteki) yerine gerçek gönderimde "ELEKTRONIK".
 *  - Gider pusulasında Mustahsil_Tipi, GİB UBL tip kodlarıyla SATIS/IADE.
 *
 * Tutar kuralları (mevcut İŞBEY fatura mantığıyla aynı):
 *  - e-SMM: KDV = net × KDV%; tevkifat = KDV × tevkifat% (KDV üzerinden).
 *  - e-Müstahsil/Gider: GV stopajı (0003) = matrah × stopaj% (tutar üzerinden);
 *    ödenecek = matrah − stopaj. Vergi dahil tutar matrahın kendisidir
 *    (satıcı örneğinde MalHizmet = VergiHaric = VergiDahil = Odenecek, stopaj 0).
 */

export interface HizliDocumentPartyInput {
  taxNumber: string;
  title: string;
  taxOffice?: string;
  email?: string;
  phone?: string;
  city?: string;
  district?: string;
  postalCode?: string;
  address?: string;
}

export interface HizliDocumentInput {
  customer: HizliDocumentPartyInput;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  /** e-SMM'de KDV üzerinden tevkifat %; müstahsil/giderde matrah üzerinden stopaj %. */
  withholdingRate?: number;
  date: string; // YYYY-MM-DD
  documentKind?: 'MUSTAHSIL' | 'GIDER';
  expenseTypeCode?: 'SATIS' | 'IADE';
}

export interface HizliDocumentContext {
  senderIdentifier: string;
  localId?: string;
  time?: string; // HH:MM
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function toTrDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : isoDate;
}

export function validateHizliDocumentInput(body: any): { ok: boolean; message?: string; normalized?: HizliDocumentInput } {
  const b = body && typeof body === 'object' ? body : {};
  const customer = b.customer && typeof b.customer === 'object' ? b.customer : null;
  if (!customer) return { ok: false, message: 'Belge için cari (müşteri/üretici) zorunludur.' };
  const taxNumber = String(customer.taxNumber || '').replace(/\D/g, '');
  if (!/^\d{10,11}$/.test(taxNumber)) return { ok: false, message: 'Cari VKN/TCKN 10 veya 11 haneli sayı olmalıdır.' };
  const title = String(customer.title || '').trim();
  if (!title) return { ok: false, message: 'Cari unvanı/adı zorunludur.' };
  const description = String(b.description || '').trim();
  if (!description || description.length > 200) return { ok: false, message: 'Belge açıklaması (mal/hizmet) zorunludur (en fazla 200 karakter).' };
  const quantity = Number(b.quantity);
  const unitPrice = Number(b.unitPrice);
  if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, message: 'Geçerli bir miktar girin.' };
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return { ok: false, message: 'Geçerli bir birim fiyat girin.' };
  const vatRate = b.vatRate === undefined ? 20 : Number(b.vatRate);
  if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100) return { ok: false, message: 'KDV oranı %0-%100 arasında olmalıdır.' };
  const withholdingRate = b.withholdingRate === undefined || b.withholdingRate === '' ? 0 : Number(b.withholdingRate);
  if (!Number.isFinite(withholdingRate) || withholdingRate < 0 || withholdingRate > 100) return { ok: false, message: 'Kesinti oranı %0-%100 arasında olmalıdır.' };
  const date = String(b.date || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    return { ok: false, message: 'Belge tarihi YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  }
  const documentKind = b.documentKind === 'GIDER' ? 'GIDER' : 'MUSTAHSIL';
  const expenseTypeCode = b.expenseTypeCode === 'IADE' ? 'IADE' : 'SATIS';
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  return {
    ok: true,
    normalized: {
      customer: {
        taxNumber, title,
        taxOffice: str(customer.taxOffice), email: str(customer.email), phone: str(customer.phone),
        city: str(customer.city), district: str(customer.district), postalCode: str(customer.postalCode), address: str(customer.address, 500),
      },
      description, quantity, unitPrice, vatRate, withholdingRate, date, documentKind, expenseTypeCode,
    },
  };
}

function totals(input: HizliDocumentInput) {
  const net = round2(input.quantity * input.unitPrice);
  const vat = round2(net * input.vatRate / 100);
  const withholding = round2(input.withholdingRate && input.withholdingRate > 0 ? vat * input.withholdingRate / 100 : 0);
  return { net, vat, withholding, payable: round2(net + vat - withholding) };
}

function aliciBilgileri(c: HizliDocumentPartyInput) {
  return {
    AliciRef: '', Tckn: c.taxNumber, Unvani: c.title, Kisi_Adi: '', Kisi_Soyadi: '',
    Vergi_Dairesi: c.taxOffice || '', Adres_No: '', Ulke_Kodu: 'TR', Ulke_Adi: 'TÜRKİYE',
    Il: c.city || '', Ilce: c.district || '', Internet_Sitesi: '', E_Posta: c.email || '',
    Telefon: c.phone || '', Faks: '', Posta_Kodu: c.postalCode || '', Semt: '',
    Cadde: c.address || '', Bina: '', Bina_No: '', Daire_No: '',
  };
}

/** e-SMM: InputReceiptModel[] (AppType 6). */
export function buildReceiptPayload(input: HizliDocumentInput, ctx: HizliDocumentContext) {
  const { net, vat, withholding, payable } = totals(input);
  const time = ctx.time || new Date().toTimeString().slice(0, 5);
  const vatTax = {
    VergiMatrahi: net, VergiOrani: input.vatRate, VergiTutari: vat,
    VergiKodu: '0015', VergiAciklama: 'KDV', VergiIstisnaKodu: '', VergiIstisnaSebebi: '',
  };
  const taxes = input.vatRate > 0 ? [vatTax] : [];
  if (withholding > 0) {
    taxes.push({
      VergiMatrahi: net, VergiOrani: input.withholdingRate || 0, VergiTutari: withholding,
      VergiKodu: '0003', VergiAciklama: 'KDV TEVKİFATI', VergiIstisnaKodu: '', VergiIstisnaSebebi: '',
    });
  }
  return [{
    AppType: 6,
    DestinationIdentifier: input.customer.taxNumber,
    EMail: input.customer.email || '',
    Smm: {
      baslik: {
        SubeKodu: 0, AliciRef: '', MakbuzRef: '', ErpRef: '', ETTN: '', MakbuzNo: '',
        GonderimSekli: 'ELEKTRONIK', XSLT_Adi: 'general',
        DuzenlemeTarihi: toTrDate(input.date), DuzenlemeSaati: time,
        ParaBirimi: 'TRY', Kur: 1, ToplamTutar: net, OdenecekTutar: payable,
        Gonderildi: false, OnEk: '', UpdateDocument: false, Manuel_Toplam: false,
      },
      alici: {
        AliciRef: '', VKN_TCKN: input.customer.taxNumber, FirmaAdi: input.customer.title,
        KisiAdi: '', KisiSoyadi: '', Vergi_Dairesi: input.customer.taxOffice || '',
        Adres_No: '', Ulke_Kodu: 'TR', Ulke_Adi: 'TÜRKİYE', Il: input.customer.city || '', Ilce: input.customer.district || '',
        Internet_Sitesi: '', E_Posta: input.customer.email || '', Telefon: input.customer.phone || '', Faks: '',
        Posta_Kodu: input.customer.postalCode || '', Semt: '', Cadde: input.customer.address || '',
        Bina: '', Bina_No: '', Daire_No: '', ManuelCityAndSubdivision: false,
      },
      kalemler: [{
        KalemRef: '', SiraNo: 1, Satici_Mal_Kodu: '', Alici_Mal_Kodu: '',
        Mal_Adi: input.description, Mal_Aciklamasi: '', Satir_Notu: '',
        BrutTutari: net, NetUcret: net, NetTahsilat: payable, KalemVergiler: taxes,
      }],
      okcBilgileri: [],
      vergiler: taxes,
      aciklamalar: [{ Aciklama: '' }],
      'SatıcıFirmaVknTckn': ctx.senderIdentifier,
    },
    LocalId: ctx.localId || randomUUID(),
    UpdateDocument: false, IsDraft: false, IsDraftSend: false, IsPreview: false,
  }];
}

/** e-Müstahsil / e-Gider Pusulası: satıcı örnek gövdesiyle aynı zarf. */
export function buildCreditNotePayload(input: HizliDocumentInput, ctx: HizliDocumentContext) {
  const net = round2(input.quantity * input.unitPrice);
  const stopaj = round2(input.withholdingRate && input.withholdingRate > 0 ? net * input.withholdingRate / 100 : 0);
  const time = ctx.time || new Date().toTimeString().slice(0, 5);
  const stopajTax = {
    VergiKodu: '0003', VergiAciklama: 'GV STOPAJI', Matrah: net,
    Oran: input.withholdingRate || 0, Tutar: stopaj, IstisnaKodu: '', IstisnaAciklama: '',
  };
  return [{
    mustahsil: {
      mustahsilBaslik: {
        SubeKodu: 0, OnEk: '', UpdateDocument: false, MustahsilRef: '', AliciRef: '', ErpRef: '',
        Tckn: input.customer.taxNumber, Alici_Adi: input.customer.title,
        Gonderim_Sekli: 'ELEKTRONIK', ETTN: '', Mustahsil_No: '',
        Mustahsil_Tarihi: toTrDate(input.date), Mustahsil_Zamani: time,
        Senaryo: 'EARSIVBELGE',
        Mustahsil_Tipi: input.documentKind === 'GIDER' ? (input.expenseTypeCode || 'SATIS') : 'MUSTAHSILMAKBUZ',
        XSLT_Adi: 'general', Siparis_No: '', Siparis_Tarih: '', Teslim_Tarih: '',
        Para_Birimi: 'TRY', Doviz_Kuru: 1, MalHizmetTutari: net, ToplamIskonto: 0,
        VergiHaricTutar: net, VergiDahilTutar: net, ToplamMasraf: 0,
        OdenecekTutar: round2(net - stopaj), Manuel_Toplam: false,
      },
      aliciBilgileri: aliciBilgileri(input.customer),
      aliciTanitici: [],
      saticiTanitici: [],
      mustahsilKalem: [{
        KalemRef: '', SiraNo: 1, Satici_Mal_Kodu: '', Alici_Mal_Kodu: '',
        Mal_Adi: input.description, Mal_Aciklamasi: '', Satir_Notu: '',
        Miktar: input.quantity, Birim: 'C62', ManuelMustahsilBirim: '',
        Birim_Fiyat: input.unitPrice, Tutari: net,
        kalemTanitici: [], kalemVergiler: stopaj > 0 ? [stopajTax] : [], indirimArtirimlar: [],
      }],
      aciklamalar: [{ Aciklama: '' }],
      indirimArtirim: [],
      toplamVergiler: stopaj > 0 ? [stopajTax] : [],
    },
  }];
}

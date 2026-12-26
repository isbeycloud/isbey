import { formatUnitLabel } from '../../utils/unitDisplay';
import React from 'react';
import type { Company, DocumentTemplateSettings } from '../../types';

/**
 * 2026-12-21 — TEKLİF (QUOTE) HAZIR ŞABLONLARI + PROFORMA
 * ===========================================================================
 * Fatura şablonlarıyla (InvoiceTemplates.tsx) aynı aile: 5 hazır düzen
 * (classic / modern / corporate / compact / professional) + proforma.
 * - `settings?.invoiceTemplate` (yani Ayarlar → Fatura Tasarımı'nda seçilen
 *   tema) burada da geçerlidir: aynı tasarım kimliği teklifte de uygulanır.
 * - Tüm şirket bilgileri `company` prop'undan gelir; İŞBEY sabiti, uydurma
 *   IBAN ya da sabit KDV oranı YOKTUR (eski teklif şablonunda bunlar sabitti).
 * - KDV dağılımı kalemlerden hesaplanır; %20 sabit tablo YOKTUR.
 * - Teklif alanları: quoteNo, date, validUntil, customerTitle, customerCode,
 *   notes, termsAndConditions, paymentTerms, deliveryTerms, subTotal,
 *   totalDiscount, totalVat, grandTotal, items[].
 * - Para birimi gösterimi: payload.currency veya TRY.
 * ===========================================================================
 */

export interface QuoteTemplateProps {
  payload: any;
  company?: Company;
  settings?: DocumentTemplateSettings;
}

const nf = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 3 }) : '0');

/** Kalemlerden KDV oranı dağılımı (sabit %20 yerine gerçek oranlar). */
function vatBreakdown(items: any[]): Array<{ rate: number; base: number; vat: number }> {
  const rows = new Map<number, { rate: number; base: number; vat: number }>();
  for (const it of items || []) {
    const rate = Number(it.vatRate) || 0;
    const base = Number(it.lineTotal) || 0;
    const vat = Number(it.vatAmount) || 0;
    const row = rows.get(rate) || { rate, base: 0, vat: 0 };
    row.base += base; row.vat += vat; rows.set(rate, row);
  }
  return [...rows.values()].sort((a, b) => a.rate - b.rate);
}

/** Belge başlığı: SATIŞ teklifi mi, ALIŞ teklifi mi (tedarikçiden). */
const quoteLabel = (payload: any) => payload?.type === 'PURCHASE_QUOTE' ? 'FİYAT TEKLİFİ (ALIŞ)' : 'FİYAT TEKLİFİ';

/** 2026-12-26: logo önceliği — bu teklife özel logo > firma logosu (tasarım logosu PrintModal'da company.logoUrl'a çözülür). */
const quoteLogoOf = (payload: any, company?: Company) =>
  (typeof payload?.quoteLogoDataUrl === 'string' && payload.quoteLogoDataUrl ? payload.quoteLogoDataUrl : company?.logoUrl) || undefined;
const hideLogoOf = (settings?: DocumentTemplateSettings) => settings?.showLogo === false;

const CompanyBlock: React.FC<{ company?: Company; color?: string; align?: 'left' | 'right'; light?: boolean; hideLogo?: boolean; logoUrl?: string }> = ({ company, color = '#111827', align = 'left', light, hideLogo, logoUrl }) => (
  <div style={{ textAlign: align }}>
    {!hideLogo && logoUrl && <img src={logoUrl} alt="Firma logosu" style={{ height: '44px', maxWidth: '180px', objectFit: 'contain', marginBottom: '6px', background: light ? '#fff' : 'transparent', padding: light ? '4px 8px' : 0, borderRadius: light ? '4px' : 0 }} />}
    <div style={{ fontSize: '18px', fontWeight: 800, color: light ? '#fff' : color }}>{company?.title || company?.name || 'FİRMA ADI'}</div>
    {company?.address && <div style={{ fontSize: '10.5px', color: light ? 'rgba(255,255,255,.85)' : '#475569', marginTop: '2px' }}>{company.address}{company.district ? ` · ${company.district}` : ''}{company.city ? ` / ${company.city}` : ''}</div>}
    <div style={{ fontSize: '10.5px', color: light ? 'rgba(255,255,255,.85)' : '#475569' }}>
      {company?.phone ? `Tel: ${company.phone}` : ''}{company?.email ? ` · ${company.email}` : ''}{company?.website ? ` · ${company.website}` : ''}
    </div>
    {(company?.taxOffice || company?.taxNumber) && <div style={{ fontSize: '10.5px', color: light ? 'rgba(255,255,255,.85)' : '#64748b' }}>
      {company.taxOffice ? `${company.taxOffice} V.D.` : ''}{company.taxNumber ? ` · VKN/TCKN: ${company.taxNumber}` : ''}
    </div>}
  </div>
);

const QuoteMeta: React.FC<{ payload: any; color?: string; light?: boolean }> = ({ payload, light }) => (
  <div style={{ textAlign: 'right', fontSize: '11px', color: light ? '#fff' : '#334155', lineHeight: 1.7 }}>
    <div><strong>Teklif No:</strong> {payload.quoteNo || '—'}</div>
    <div><strong>Tarih:</strong> {payload.date || '—'}</div>
    <div><strong>Geçerlilik:</strong> {payload.validUntil || '—'}</div>
    {payload.paymentTerms && <div><strong>Ödeme:</strong> {payload.paymentTerms}</div>}
    {payload.deliveryTerms && <div><strong>Teslim:</strong> {payload.deliveryTerms}</div>}
  </div>
);

const CustomerBox: React.FC<{ payload: any; color?: string; bordered?: boolean }> = ({ payload, color = '#0066cc', bordered = true }) => (
  <div style={{ border: bordered ? '1px solid #e2e8f0' : 'none', borderRadius: '6px', padding: '10px 14px', background: bordered ? '#f8fafc' : 'transparent', marginBottom: '16px' }}>
    <div style={{ fontSize: '9.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color, marginBottom: '3px' }}>Teklif Verilen</div>
    <div style={{ fontSize: '13px', fontWeight: 700 }}>{payload.customerTitle || '—'}{payload.customerCode ? ` (${payload.customerCode})` : ''}</div>
    {payload.notes && <div style={{ fontSize: '10.5px', color: '#475569', marginTop: '2px' }}>Konu: {payload.notes}</div>}
  </div>
);

const ItemsTable: React.FC<{ payload: any; accent?: string; compact?: boolean; zebra?: boolean; showImage?: boolean }> = ({ payload, accent = '#0066cc', compact, zebra, showImage }) => {
  const pad = compact ? '5px 6px' : '8px 10px';
  const showDisc = (payload.items || []).some((it: any) => Number(it.discount1) > 0);
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: compact ? '10px' : '11px', marginBottom: '16px' }}>
      <thead>
        <tr style={{ background: '#f1f5f9', borderBottom: `2px solid ${accent}`, textAlign: 'left', fontSize: '9.5px', textTransform: 'uppercase', color: '#475569' }}>
          <th style={{ padding: pad, width: '26px' }}>#</th>
          {showImage && <th style={{ padding: pad, width: '52px' }}>Resim</th>}
          <th style={{ padding: pad }}>Ürün / Hizmet</th>
          <th style={{ padding: pad, textAlign: 'center', width: '60px' }}>Miktar</th>
          <th style={{ padding: pad, textAlign: 'center', width: '48px' }}>Birim</th>
          <th style={{ padding: pad, textAlign: 'right', width: '86px' }}>Birim Fiyat</th>
          {showDisc && <th style={{ padding: pad, textAlign: 'center', width: '44px' }}>İsk.</th>}
          <th style={{ padding: pad, textAlign: 'center', width: '44px' }}>KDV</th>
          <th style={{ padding: pad, textAlign: 'right', width: '96px' }}>Tutar</th>
        </tr>
      </thead>
      <tbody>
        {(payload.items || []).map((it: any, idx: number) => (
          <tr key={idx} style={{ borderBottom: '1px solid #e2e8f0', background: zebra && idx % 2 ? '#f8fafc' : undefined }}>
            <td style={{ padding: pad, color: '#94a3b8' }}>{idx + 1}</td>
            {showImage && <td style={{ padding: pad, textAlign: 'center' }}>{it.imageUrl ? <img src={it.imageUrl} alt="" style={{ width: '34px', height: '34px', objectFit: 'contain' }} /> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>}
            <td style={{ padding: pad }}>
              <span style={{ fontWeight: 600 }}>{it.productName}</span>
              {it.productCode && <span style={{ fontSize: '9.5px', color: '#94a3b8', marginLeft: '6px' }}>({it.productCode})</span>}
            </td>
            <td style={{ padding: pad, textAlign: 'center' }}>{qty(it.quantity)}</td>
            <td style={{ padding: pad, textAlign: 'center' }}>{formatUnitLabel(it.unit, '')}</td>
            <td style={{ padding: pad, textAlign: 'right' }}>{nf.format(Number(it.unitPrice) || 0)} ₺</td>
            {showDisc && <td style={{ padding: pad, textAlign: 'center' }}>%{Number(it.discount1) || 0}</td>}
            <td style={{ padding: pad, textAlign: 'center' }}>%{Number(it.vatRate) || 0}</td>
            <td style={{ padding: pad, textAlign: 'right', fontWeight: 700 }}>{nf.format(Number(it.lineGrandTotal) || 0)} ₺</td>
          </tr>
        ))}
        {(!payload.items || !payload.items.length) && <tr><td colSpan={(showDisc ? 8 : 7) + (showImage ? 1 : 0)} style={{ padding: '14px', textAlign: 'center', color: '#94a3b8' }}>Kalem yok</td></tr>}
      </tbody>
    </table>
  );
};

const Totals: React.FC<{ payload: any; accent?: string; light?: boolean }> = ({ payload, accent = '#0066cc' }) => (
  <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', overflow: 'hidden', fontSize: '11px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9' }}>
      <span style={{ color: '#64748b' }}>Ara Toplam</span>
      <strong>{nf.format(Number(payload.subTotal) || 0)} ₺</strong>
    </div>
    {Number(payload.totalDiscount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9', color: '#dc2626' }}>
      <span>Toplam İskonto</span><strong>-{nf.format(Number(payload.totalDiscount) || 0)} ₺</strong>
    </div>}
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9' }}>
      <span style={{ color: '#64748b' }}>KDV Toplamı</span>
      <strong>{nf.format(Number(payload.totalVat) || 0)} ₺</strong>
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: accent, color: '#fff', fontSize: '13px', fontWeight: 800 }}>
      <span>GENEL TOPLAM</span><span>{nf.format(Number(payload.grandTotal) || 0)} ₺</span>
    </div>
  </div>
);

const TermsBox: React.FC<{ payload: any; compact?: boolean }> = ({ payload, compact }) => {
  // 2026-12-26: şart/ödeme/teslim/dahil olmayan alanlarından biri doluysa içerik
  // TermsSections'ta ayrı kutular olarak basılır; aynı metni burada tekrar basma.
  const hasStructured = [payload.termsAndConditions, payload.paymentTerms, payload.deliveryTerms, payload.exclusions].some(v => typeof v === 'string' && v.trim());
  if (hasStructured) return null;
  return (
  <div style={{ border: '1px dashed #cbd5e1', borderRadius: '6px', padding: compact ? '8px 10px' : '10px 12px', background: '#f8fafc', fontSize: compact ? '9.5px' : '10.5px', color: '#475569', whiteSpace: 'pre-wrap' }}>
    <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: '3px' }}>Şartlar & Koşullar</div>
    {payload.termsAndConditions || '1. Fiyatlarımıza KDV dahildir.\n2. Teklif 15 gün geçerlidir.'}
  </div>
  );
};

/** 2026-12-26: Örnek teklifteki gibi AYRI kutular — Teklifle ilgili bilgiler /
 *  Ödeme Bilgileri / Dahil Olmayanlar + müşteri onay kutusu. Alanlar boşsa kutu basılmaz.
 *  Eski kayıtların `termsAndConditions` metni aynen "Teklifle ilgili bilgiler" altında basılır. */
const bulletLines = (text: unknown): string[] =>
  String(text || '').split(/\r?\n/).map(t => t.trim().replace(/^[•\-\*]\s*/, '')).filter(Boolean);

const TermsSections: React.FC<{ payload: any; accent: string; compact?: boolean }> = ({ payload, accent, compact }) => {
  const info = bulletLines(payload.termsAndConditions);
  const payment = [payload.paymentTerms, payload.deliveryTerms].flatMap(v => bulletLines(v));
  const exclusions = bulletLines(payload.exclusions);
  if (!info.length && !payment.length && !exclusions.length) return null;
  const box = (title: string, lines: string[]) => (
    <div key={title} style={{ border: '1px solid #e2e8f0', borderRadius: '6px', overflow: 'hidden' }}>
      <div style={{ background: '#e5e7eb', color: '#1f2937', fontWeight: 700, fontSize: compact ? '10px' : '11px', padding: compact ? '5px 9px' : '7px 10px' }}>{title}</div>
      <ul style={{ margin: 0, padding: compact ? '6px 10px 6px 24px' : '8px 12px 8px 26px', fontSize: compact ? '9.5px' : '10.5px', color: '#374151', lineHeight: 1.6 }}>
        {lines.map((line, i) => <li key={i}>{line}</li>)}
      </ul>
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '8px' }}>
      {info.length > 0 && box('Teklifle ilgili bilgiler', info)}
      {payment.length > 0 && box('Ödeme Bilgileri', payment)}
      {exclusions.length > 0 && box('DAHİL OLMAYAN ÜRÜN, HİZMET ve BEDELLER', exclusions)}
    </div>
  );
};

/** Örnek teklifteki onay kutusu: "<TeklifNo> Nolu Teklif Onayı" + kaşe/imza alanı. */
const ApprovalBox: React.FC<{ payload: any; accent: string }> = ({ payload, accent }) => (
  <div style={{ border: '1px solid #e2e8f0', borderRadius: '6px', overflow: 'hidden' }}>
    <div style={{ background: '#e5e7eb', color: '#1f2937', fontWeight: 700, fontSize: '11px', padding: '7px 10px' }}>{payload.quoteNo || '—'} Nolu Teklif Onayı</div>
    <div style={{ padding: '10px 12px', fontSize: '11px', color: '#374151' }}>
      <div style={{ fontWeight: 700 }}>{payload.customerTitle || ''}</div>
      <div style={{ color: '#6b7280' }}>Kaşe / İmza</div>
      <div style={{ borderBottom: `1px solid ${accent}`, marginTop: '34px', width: '70%' }} />
    </div>
  </div>
);

const Signatures: React.FC<{ company?: Company; payload: any; compact?: boolean }> = ({ company, payload, compact }) => (
  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '40px', marginTop: compact ? '24px' : '34px', paddingTop: '12px', borderTop: '1px solid #e2e8f0' }}>
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Teklif Veren</div>
      <div style={{ marginTop: compact ? '26px' : '36px', fontSize: '11px', fontWeight: 700 }}>{company?.title || company?.name || ''}</div>
      <div style={{ fontSize: '9.5px', color: '#94a3b8' }}>(Yetkili İmza / Kaşe)</div>
    </div>
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Onaylayan Müşteri</div>
      <div style={{ marginTop: compact ? '26px' : '36px', fontSize: '11px', fontWeight: 700 }}>{payload.customerTitle || ''}</div>
      <div style={{ fontSize: '9.5px', color: '#94a3b8' }}>(Kaşe / İmza)</div>
    </div>
  </div>
);

const Page: React.FC<{ children: React.ReactNode; padding?: string }> = ({ children, padding = '18mm' }) => (
  <div style={{ width: '210mm', minHeight: '297mm', padding, fontSize: '11px', fontFamily: 'Inter, Arial, sans-serif', color: '#111827', boxSizing: 'border-box', background: '#fff' }}>{children}</div>
);

/* 1 ─ KLASİK: resmi, çizgilerle ayrılmış, Times New Roman */
export const ClassicQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#111827';
  return (
    <Page padding="18mm">
      <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: `2px solid ${accent}`, paddingBottom: '12px', marginBottom: '16px' }}>
        <CompanyBlock company={company} color={accent} logoUrl={quoteLogoOf(payload, company)} hideLogo={hideLogoOf(settings)} />
        <div style={{ textAlign: 'right' }}>
          <div style={{ display: 'inline-block', border: `1.5px solid ${accent}`, color: accent, fontWeight: 800, padding: '4px 12px', fontSize: '12px', letterSpacing: '.5px' }}>{quoteLabel(payload)}</div>
          <div style={{ marginTop: '6px' }}><QuoteMeta payload={payload} /></div>
        </div>
      </div>
      <CustomerBox payload={payload} color={accent} />
      <ItemsTable payload={payload} accent={accent} />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '16px', marginBottom: '8px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} />
    </Page>
  );
};

/* 2 ─ MODERN: renkli aksan çubuğu, yumuşak kutu başlığı */
export const ModernQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#0ea5e9';
  return (
    <Page padding="18mm">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px' }}>
        <div>
          <div style={{ width: '36px', height: '4px', background: accent, borderRadius: '2px', marginBottom: '8px' }} />
          <CompanyBlock company={company} logoUrl={quoteLogoOf(payload, company)} hideLogo={hideLogoOf(settings)} />
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '24px', fontWeight: 800, color: accent, letterSpacing: '-0.5px' }}>TEKLİF</div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>{quoteLabel(payload)}</div>
          <div style={{ marginTop: '6px' }}><QuoteMeta payload={payload} /></div>
        </div>
      </div>
      <CustomerBox payload={payload} color={accent} />
      <ItemsTable payload={payload} accent={accent} zebra />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '16px', marginBottom: '8px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} />
    </Page>
  );
};

/* 3 ─ KURUMSAL: renkli üst bant, çift sütun müşteri/künye, banka ödeme bilgisi */
export const CorporateQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#1e40af';
  return (
    <Page padding="16mm">
      <div style={{ background: accent, color: '#fff', borderRadius: '8px', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <CompanyBlock company={company} light logoUrl={quoteLogoOf(payload, company)} hideLogo={hideLogoOf(settings)} />
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '15px', fontWeight: 900, letterSpacing: '1px' }}>{quoteLabel(payload)}</div>
          <div style={{ fontSize: '11px', opacity: 0.9 }}>No: {payload.quoteNo || '—'}</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px', marginBottom: '16px' }}>
        <CustomerBox payload={payload} color={accent} />
        <div style={{ border: '1px solid #e2e8f0', borderRadius: '6px', padding: '10px 14px', background: '#f8fafc', marginBottom: '16px' }}>
          <QuoteMeta payload={payload} />
        </div>
      </div>
      <ItemsTable payload={payload} accent={accent} />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '16px', marginBottom: '8px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
          {settings?.headerNote && <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px' }}>{settings.headerNote}</div>}
          {settings?.footerNotes && <div style={{ fontSize: '10px', color: '#64748b', marginTop: '4px' }}>{settings.footerNotes}</div>}
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} />
    </Page>
  );
};

/* 4 ─ KOMPAKT: çok kalemli teklifler için sıkı düzen */
export const CompactQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#334155';
  return (
    <Page padding="11mm">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `2px solid ${accent}`, paddingBottom: '6px', marginBottom: '8px' }}>
        <div>
          {!hideLogoOf(settings) && quoteLogoOf(payload, company) && <img src={quoteLogoOf(payload, company)} alt="Firma logosu" style={{ height: '26px', maxWidth: '110px', objectFit: 'contain', verticalAlign: 'middle', marginRight: '8px' }} />}
          <span style={{ fontSize: '15px', fontWeight: 800 }}>{company?.title || company?.name || ''}</span>
          <span style={{ fontSize: '9.5px', color: '#64748b', marginLeft: '10px' }}>{company?.phone ? `Tel: ${company.phone}` : ''}{company?.taxNumber ? ` · VKN: ${company.taxNumber}` : ''}</span>
        </div>
        <div style={{ fontSize: '11px', fontWeight: 700 }}>{quoteLabel(payload)} · #{payload.quoteNo || '—'}</div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', background: '#f1f5f9', borderRadius: '4px', padding: '5px 9px', marginBottom: '8px', fontSize: '10px' }}>
        <div><strong>Müşteri:</strong> {payload.customerTitle || '—'}{payload.customerCode ? ` (${payload.customerCode})` : ''}</div>
        <div><strong>Tarih:</strong> {payload.date || '—'} · <strong>Geçerlilik:</strong> {payload.validUntil || '—'}</div>
      </div>
      <ItemsTable payload={payload} accent={accent} compact />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '12px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} compact />
          <TermsBox payload={payload} compact />
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} compact />
    </Page>
  );
};

/* 5 ─ PROFESYONEL / RESMİ EVRAK: KDV dağılım tablosu + açıklamalı bloklar */
export const ProfessionalQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#0066cc';
  const breakdown = vatBreakdown(payload.items || []);
  return (
    <Page padding="18mm">
      <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: `3px solid ${accent}`, paddingBottom: '12px', marginBottom: '14px' }}>
        <CompanyBlock company={company} color={accent} logoUrl={quoteLogoOf(payload, company)} hideLogo={hideLogoOf(settings)} />
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '18px', fontWeight: 900, color: accent }}>{quoteLabel(payload)}</div>
          <div style={{ marginTop: '4px' }}><QuoteMeta payload={payload} /></div>
        </div>
      </div>
      <CustomerBox payload={payload} color={accent} />
      <ItemsTable payload={payload} accent={accent} zebra />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '16px', marginBottom: '10px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
          {breakdown.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '6px', padding: '8px 10px', marginTop: '8px', fontSize: '10px' }}>
              <div style={{ fontWeight: 700, color: accent, marginBottom: '3px' }}>KDV DAĞILIMI</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ color: '#64748b', textAlign: 'left' }}>
                  <th style={{ padding: '2px 4px' }}>Oran</th><th style={{ padding: '2px 4px', textAlign: 'right' }}>Matrah</th><th style={{ padding: '2px 4px', textAlign: 'right' }}>KDV</th>
                </tr></thead>
                <tbody>{breakdown.map(r => (
                  <tr key={r.rate}><td style={{ padding: '2px 4px' }}>%{r.rate}</td><td style={{ padding: '2px 4px', textAlign: 'right' }}>{nf.format(r.base)} ₺</td><td style={{ padding: '2px 4px', textAlign: 'right' }}>{nf.format(r.vat)} ₺</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} />
    </Page>
  );
};

/* 6 ─ ÖRNEK TEKLİF (2026-12-26): Kullanıcının gönderdiği teklif örneğindeki düzen —
 * sol üstte logo, ortada firma bilgileri, altında gri proje başlığı ve künye bandı,
 * Resim kolonlu kalem tablosu, toplamlar tabloda; ikinci sayfada şart/ödeme/onay kutuları.
 * Firma adı/logo/iletişim company'den gelir; örnekteki firma ve şart metinleri SABİT DEĞİLDİR. */
export const ReferenceQuoteTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#111827';
  const logo = quoteLogoOf(payload, company);
  const hasImage = (payload.items || []).some((it: any) => it.imageUrl);
  const band = (common: React.CSSProperties): React.CSSProperties => ({ background: '#d9d9d9', color: '#1f2937', fontWeight: 700, padding: '8px 12px', fontSize: '12px', ...common });
  return (
    <Page padding="14mm">
      {/* Üst: logo (sol) + firma bilgileri (orta) */}
      <div style={{ display: 'grid', gridTemplateColumns: '190px 1fr 60px', gap: '12px', alignItems: 'center', marginBottom: '18px' }}>
        <div>
          {!hideLogoOf(settings) && logo
            ? <img src={logo} alt="Firma logosu" style={{ maxWidth: '180px', maxHeight: '110px', objectFit: 'contain' }} />
            : <div style={{ height: '10px' }} />}
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#111827' }}>{(company?.title || company?.name || 'FİRMA ADI').toLocaleUpperCase('tr-TR')}</div>
          {company?.phone && <div style={{ fontSize: '11.5px', color: '#374151', marginTop: '3px' }}>{company.phone}{company?.gsm ? ` | ${company.gsm}` : ''}</div>}
          {(company?.email || company?.website) && (
            <div style={{ fontSize: '11.5px', color: '#374151' }}>
              {company.email}{company.email && company.website ? ' | ' : ''}{company.website}
            </div>
          )}
          {(company?.address || company?.city) && (
            <div style={{ fontSize: '11.5px', color: '#374151' }}>
              {company.address}{company.district ? ` ${company.district}` : ''}{company.city ? `/${company.city}` : ''}
            </div>
          )}
          {(company?.taxOffice || company?.taxNumber) && (
            <div style={{ fontSize: '10.5px', color: '#6b7280' }}>
              {company.taxOffice ? `${company.taxOffice} V.D.` : ''}{company.taxNumber ? ` · VKN/TCKN: ${company.taxNumber}` : ''}
            </div>
          )}
        </div>
        <div />
      </div>

      {/* Proje / teklif başlığı bandı */}
      <div style={band({ borderRadius: '4px 4px 0 0', textTransform: 'uppercase' })}>
        {payload.customerTitle || '—'}{payload.notes ? ` » ${payload.notes}` : ''}
      </div>
      {/* Künye bandı */}
      <div style={{ background: '#e5e7eb', color: '#374151', fontSize: '10.5px', padding: '7px 12px', borderRadius: '0 0 4px 4px', marginBottom: '14px', display: 'flex', flexWrap: 'wrap', gap: '6px 26px' }}>
        <span>TEKLİF NO: <strong>{payload.quoteNo || '—'}</strong></span>
        {payload.preparedBy && <span>HAZIRLAYAN: <strong>{payload.preparedBy}</strong></span>}
        <span>TARİH: <strong>{payload.date || '—'}</strong></span>
        <span>GEÇERLİLİK: <strong>{payload.validUntil || '—'}</strong></span>
      </div>

      <ItemsTable payload={payload} accent={accent} showImage={hasImage} />

      {/* Toplamlar */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '18px' }}>
        <div style={{ width: '300px', fontSize: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
            <span style={{ color: '#6b7280' }}>Ara Toplam:</span>
            <strong>{nf.format(Number(payload.subTotal) || 0)} ₺</strong>
          </div>
          {Number(payload.totalDiscount) > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#b91c1c' }}>
              <span>İskonto:</span><strong>-{nf.format(Number(payload.totalDiscount) || 0)} ₺</strong>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
            <span style={{ color: '#6b7280' }}>KDV:</span>
            <strong>{nf.format(Number(payload.totalVat) || 0)} ₺</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0 0', borderTop: `2px solid ${accent}`, fontSize: '14px', fontWeight: 800 }}>
            <span>Toplam:</span><span>{nf.format(Number(payload.grandTotal) || 0)} ₺</span>
          </div>
        </div>
      </div>

      {/* Şart / Ödeme / Dahil olmayanlar — sol; onay kutusu — sağ */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '16px', alignItems: 'start' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
        </div>
        <div>
          <ApprovalBox payload={payload} accent={accent} />
          {settings?.footerNotes && <div style={{ fontSize: '10px', color: '#6b7280', marginTop: '8px' }}>{settings.footerNotes}</div>}
        </div>
      </div>
    </Page>
  );
};

/* PROFORMA FATURA — tekliften üretilen, mali değeri olmayan "proforma" belge.
 * Muhasebeleşmez, stok/cari hareketi doğurmaz; GİB belgesi DEĞİLDİR.
 * Bu yüzden üzerinde açık bir "PROFORMA – MALİ DEĞERİ YOKTUR" bandı taşır. */
export const ProformaTemplate: React.FC<QuoteTemplateProps> = ({ payload, company, settings }) => {
  const accent = settings?.primaryColor || '#0f766e';
  return (
    <Page padding="18mm">
      <div style={{ border: `1.5px dashed ${accent}`, color: accent, textAlign: 'center', fontWeight: 800, fontSize: '10.5px', letterSpacing: '.6px', padding: '5px', borderRadius: '4px', marginBottom: '12px' }}>
        PROFORMA FATURA — MALİ DEĞERİ YOKTUR · GİB BELGESİ DEĞİLDİR · MUHASEBELEŞMEZ
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: `2px solid ${accent}`, paddingBottom: '12px', marginBottom: '14px' }}>
        <CompanyBlock company={company} color={accent} logoUrl={quoteLogoOf(payload, company)} hideLogo={hideLogoOf(settings)} />
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '20px', fontWeight: 900, color: accent }}>PROFORMA FATURA</div>
          <div style={{ marginTop: '4px' }}><QuoteMeta payload={payload} /></div>
        </div>
      </div>
      <CustomerBox payload={payload} color={accent} />
      <ItemsTable payload={payload} accent={accent} zebra />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '16px', marginBottom: '10px' }}>
        <div>
          <TermsSections payload={payload} accent={accent} />
          <TermsBox payload={payload} />
        </div>
        <Totals payload={payload} accent={accent} />
      </div>
      <Signatures company={company} payload={payload} />
    </Page>
  );
};

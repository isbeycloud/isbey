import { fiscalInvoice } from '../fiscalInvoice';
import { normalizeExportFields } from '../invoiceExportFields';
import { Invoice, Tenant, Customer } from '../../db/schema';
import { taxTotalsXml } from './invoiceTaxXml';
import { resolveHizliUnitCode } from '../../../src/utils/unitDisplay';
import { randomUUID } from 'node:crypto';

export interface UblInvoiceBuildParams {
  invoice: Invoice;
  tenant: Tenant;
  customer: Customer;
  uuid: string;
  profile?: 'TEMELFATURA' | 'TICARIFATURA' | 'EARSIVFATURA' | 'IHRACAT' | 'KAMU' | string;
  xsltIdentifier?: string;
  xsltContent?: string;
}

export class UblInvoiceBuilder {
  /**
   * GİB Standart UBL-TR 2.1 e-Fatura / e-Arşiv XML Oluşturucu
   */
  public static buildXml(params: UblInvoiceBuildParams): string {
    const { tenant, customer, uuid, profile, xsltIdentifier, xsltContent } = params;
    const invoice = fiscalInvoice(params.invoice);

    const issueDate = invoice.date || new Date().toISOString().slice(0, 10);
    const issueTime = new Date().toTimeString().slice(0, 8);
    const effectiveProfile = profile || invoice.invoiceProfile || 'TEMELFATURA';
    const rawInvoiceType = invoice.invoiceCategory || 'SATIS';
    const invoiceType = rawInvoiceType === 'KONAKLAMA' ? 'KONAKLAMAVERGISI' : rawInvoiceType;
    const currency = invoice.currency || 'TRY';

    // Gönderici VKN / TCKN
    const senderVkn = tenant.taxNumber || '1111111111';
    const isSenderTckn = senderVkn.length === 11;
    const senderTitle = tenant.title || tenant.name || 'İŞBEY SaaS Firma';
    const senderCity = tenant.city || 'İstanbul';
    const senderDistrict = tenant.district || 'Merkez';
    const senderTaxOffice = tenant.taxOffice || 'Vergi Dairesi';

    // Alıcı VKN / TCKN
    const receiverVkn = customer.taxNumber || '11111111111';
    const isReceiverTckn = receiverVkn.length === 11;
    const receiverTitle = customer.title || `${customer.firstName || ''} ${customer.lastName || ''}`.trim() || 'Müşteri';
    const receiverCity = customer.city || 'İstanbul';
    const receiverDistrict = customer.district || 'Merkez';
    const receiverTaxOffice = customer.taxOffice || 'Vergi Dairesi';

    // Satır XML'leri
    let linesXml = '';
    const items = (invoice.items || []).map(item => {
      const lineTotal = item.lineTotal ?? (item.quantity || 1) * (item.unitPrice || 0);
      const vatRate = item.vatRate ?? 20;
      return { ...item, lineTotal, vatRate, vatAmount: item.vatAmount ?? lineTotal * vatRate / 100 };
    });
    items.forEach((item, index) => {
      const lineId = index + 1;
      const unitCode = this.mapUnitToUbl(item.unit);
      const qty = item.quantity || 1;
      const unitPrice = item.unitPrice || 0;

      linesXml += `
  <cac:InvoiceLine>
    <cbc:ID>${lineId}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${unitCode}">${qty}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${currency}">${item.lineTotal.toFixed(2)}</cbc:LineExtensionAmount>
    ${taxTotalsXml([item], currency)}
    <cac:Item>
      <cbc:Name><![CDATA[${item.productName || 'Ürün'}]]></cbc:Name>
      <cac:SellersItemIdentification>
        <cbc:ID>${item.productCode || `STK-${lineId}`}</cbc:ID>
      </cac:SellersItemIdentification>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${currency}">${params.invoice.fiscalCurrency === 'TRY' ? unitPrice.toFixed(6) : unitPrice.toFixed(2)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`;
    });

    const subTotal = invoice.subTotal || 0;
    const totalVat = invoice.totalVat || 0;
    const payableAmount = invoice.grandTotal ?? subTotal + totalVat - (invoice.totalWithholding ?? 0);
    const taxInclusiveAmount = payableAmount + (invoice.totalWithholding ?? invoice.withholdingAmount ?? 0);

    const xsltFilename = xsltContent ? 'fatura.xslt' : xsltIdentifier;
    const xsltPi = xsltFilename && /^[a-z0-9_.-]+$/i.test(xsltFilename)
      ? `<?xml-stylesheet type="text/xsl" href="${xsltFilename}"?>\n`
      : '';
    const xsltAttachment = xsltContent ? `
  <cac:AdditionalDocumentReference>
    <cbc:ID>${randomUUID()}</cbc:ID>
    <cbc:IssueDate>${issueDate}</cbc:IssueDate>
    <cbc:DocumentType>Xslt</cbc:DocumentType>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="application/xml" encodingCode="Base64" characterSetCode="UTF-8" filename="fatura.xslt">${Buffer.from(xsltContent, 'utf8').toString('base64')}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>` : '';
    // K1 (2026-12-31): İhracat profilinde gümrük beyannamesi referansı.
    const fields = normalizeExportFields(params.invoice.customsDeclarationNo, params.invoice.buyerCountryCode);
    const customsNo = fields.customsDeclarationNo?.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const countryCode = effectiveProfile === 'IHRACAT' ? fields.buyerCountryCode : undefined;
    const countryName = countryCode
      ? new Intl.DisplayNames(['tr'], { type: 'region' }).of(countryCode) || countryCode
      : 'Türkiye';
    const customsAttachment = effectiveProfile === 'IHRACAT' && customsNo ? `
  <cac:AdditionalDocumentReference>
    <cbc:ID>${customsNo}</cbc:ID>
    <cbc:IssueDate>${issueDate}</cbc:IssueDate>
    <cbc:DocumentType>Gümrük Beyannamesi</cbc:DocumentType>
  </cac:AdditionalDocumentReference>` : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
${xsltPi}<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
         xmlns:ubltr="urn:oasis:names:specification:ubl:schema:xsd:TurkishCustomization"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>${effectiveProfile}</cbc:ProfileID>
  <cbc:ID>${invoice.invoiceNo || (invoice as any).invoiceNumber || 'GIB2026000000001'}</cbc:ID>
  <cbc:CopyIndicator>false</cbc:CopyIndicator>
  <cbc:UUID>${uuid}</cbc:UUID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:IssueTime>${issueTime}</cbc:IssueTime>
  <cbc:InvoiceTypeCode>${invoiceType}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>${params.invoice.fiscalCurrency === 'TRY' && params.invoice.currency !== 'TRY' ? `<cbc:Note>Muhasebe kaydı ${params.invoice.currency}; 1 ${params.invoice.currency} = ${Number(params.invoice.exchangeRate)} TRY.</cbc:Note>` : ''}
  <cbc:LineCountNumeric>${(invoice.items || []).length}</cbc:LineCountNumeric>${customsAttachment}${xsltAttachment}
  
  <!-- Gönderici (Satıcı) Bilgileri -->
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeID="${isSenderTckn ? 'TCKN' : 'VKN'}">${senderVkn}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName>
        <cbc:Name><![CDATA[${senderTitle}]]></cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        <cbc:CityName>${senderCity}</cbc:CityName>
        <cbc:CitySubdivisionName>${senderDistrict}</cbc:CitySubdivisionName>
        <cac:Country>
          <cbc:Name>Türkiye</cbc:Name>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cac:TaxScheme>
          <cbc:Name>${senderTaxOffice}</cbc:Name>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>

  <!-- Alıcı (Müşteri) Bilgileri -->
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeID="${isReceiverTckn ? 'TCKN' : 'VKN'}">${receiverVkn}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName>
        <cbc:Name><![CDATA[${receiverTitle}]]></cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        <cbc:CityName>${receiverCity}</cbc:CityName>
        <cbc:CitySubdivisionName>${receiverDistrict}</cbc:CitySubdivisionName>
        <cac:Country>
          ${countryCode ? `<cbc:IdentificationCode>${countryCode}</cbc:IdentificationCode>` : ''}
          <cbc:Name>${countryName.replace(/&/g, '&amp;')}</cbc:Name>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cac:TaxScheme>
          <cbc:Name>${receiverTaxOffice}</cbc:Name>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>

  <!-- Vergi Özeti -->
  ${taxTotalsXml(items, currency, totalVat)}

  <!-- Parasal Toplamlar -->
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${currency}">${subTotal.toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${currency}">${subTotal.toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currency}">${taxInclusiveAmount.toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currency}">${payableAmount.toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>

  <!-- Kalem Satırları -->
  ${linesXml}
</Invoice>`;
  }

  /**
   * UN/ECE Standart Birim Kod Eşleştirmesi
   */
  public static mapUnitToUbl(unitName?: string): string {
    if (!unitName) return 'C62'; // Adet
    const measured = resolveHizliUnitCode(unitName);
    if (measured && ['KGM', 'GRM', 'MTR', 'CMT'].includes(measured)) return measured;
    const u = unitName.toLowerCase().trim();
    if (u.includes('adet') || u.includes('tane') || u.includes('piece')) return 'C62';
    if (u.includes('kg') || u.includes('kilo')) return 'KGM';
    if (u.includes('gram') || u.includes('gr')) return 'GRM';
    if (u.includes('litre') || u.includes('lt')) return 'LTR';
    if (u.includes('metre') || u.includes('mt')) return 'MTR';
    if (u.includes('kutu') || u.includes('box')) return 'BX';
    if (u.includes('paket') || u.includes('pack')) return 'PK';
    if (u.includes('ton')) return 'TNE';
    if (u.includes('gün') || u.includes('day')) return 'DAY';
    if (u.includes('saat') || u.includes('hour')) return 'HUR';
    return 'C62';
  }
}

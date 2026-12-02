import type { InvoiceItem } from '../../db/schema';
import { findExemption, findWithholding } from '../../../src/utils/invoiceTaxes';

type ItemTax = Pick<InvoiceItem, 'lineTotal' | 'vatRate' | 'vatAmount' | 'exemptionReasonCode' | 'withholdingCode' | 'withholdingRate' | 'withholdingAmount'>;

const xmlText = (value: string) => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[char] ?? char));

export function taxTotalsXml(items: ItemTax[], currency: string, totalVat?: number) {
  const vatGroups = new Map<string, { rate: number; base: number; tax: number; reason?: string }>();
  const withholdingGroups = new Map<string, { rate: number; base: number; tax: number; code: string }>();
  for (const item of items) {
    const key = `${item.vatRate}:${item.exemptionReasonCode ?? ''}`;
    const vat = vatGroups.get(key) ?? { rate: Number(item.vatRate) || 0, base: 0, tax: 0, reason: item.exemptionReasonCode };
    const vatAmount = Number(item.vatAmount) || 0;
    vat.base += Number(item.lineTotal) || 0;
    vat.tax += vatAmount;
    vatGroups.set(key, vat);
    if (item.withholdingCode && item.withholdingRate && item.withholdingAmount) {
      const holdingKey = `${item.withholdingCode}:${item.withholdingRate}`;
      const group = withholdingGroups.get(holdingKey) ?? { rate: item.withholdingRate * 100, base: 0, tax: 0, code: item.withholdingCode };
      group.base += vatAmount;
      group.tax += Number(item.withholdingAmount) || 0;
      withholdingGroups.set(holdingKey, group);
    }
  }
  const money = (tag: string, value: number) => `<cbc:${tag} currencyID="${xmlText(currency)}">${value.toFixed(2)}</cbc:${tag}>`;
  const subtotal = (base: number, tax: number, rate: number, code: string, name: string, reason?: string) => {
    const reasonName = findExemption(reason)?.Adi;
    return `<cac:TaxSubtotal>
      ${money('TaxableAmount', base)}${money('TaxAmount', tax)}<cbc:Percent>${rate}</cbc:Percent>
      <cac:TaxCategory>${reason ? `<cbc:TaxExemptionReasonCode>${xmlText(reason)}</cbc:TaxExemptionReasonCode>` : ''}
        ${reasonName ? `<cbc:TaxExemptionReason>${xmlText(reasonName)}</cbc:TaxExemptionReason>` : ''}
        <cac:TaxScheme><cbc:Name>${xmlText(name)}</cbc:Name><cbc:TaxTypeCode>${xmlText(code)}</cbc:TaxTypeCode></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`;
  };
  const vatTax = totalVat ?? [...vatGroups.values()].reduce((sum, group) => sum + group.tax, 0);
  const vatXml = `<cac:TaxTotal>${money('TaxAmount', vatTax)}${[...vatGroups.values()].map(group =>
    subtotal(group.base, group.tax, group.rate, '0015', 'KDV', group.reason)).join('')}</cac:TaxTotal>`;
  if (!withholdingGroups.size) return vatXml;

  const withheld = [...withholdingGroups.values()];
  return vatXml + `<cac:WithholdingTaxTotal>${money('TaxAmount', withheld.reduce((sum, group) => sum + group.tax, 0))}
    ${withheld.map(group => subtotal(group.base, group.tax, group.rate, group.code, findWithholding(group.code)?.Adi ?? 'KDV Tevkifatı')).join('')}
  </cac:WithholdingTaxTotal>`;
}

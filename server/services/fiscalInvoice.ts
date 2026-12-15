import type { Invoice } from '../db/schema';
import { fiscalInvoice } from '../../src/utils/fiscalInvoice';
export { fiscalInvoice } from '../../src/utils/fiscalInvoice';
import { roundInvoiceMoney } from '../../src/utils/invoiceTaxes';

/** Provider model projection uses the same line and tax totals as UBL/preview. */
export function fiscalHizliModel(invoice: Invoice, model: any) {
  const official=fiscalInvoice(invoice);
  if(official===invoice)return structuredClone(model);
  if(model.invoiceLines.length!==official.items.length)throw new Error('Resmi belge satırları kayıtla eşleşmiyor.');
  const copy=structuredClone(model),h=copy.invoiceheader;
  h.DocumentCurrencyCode='TRY';h.CalculationRate=1;h.Note=official.notes;
  h.LineExtensionAmount=official.subTotal;h.AllowanceTotalAmount=official.totalDiscount;
  h.TaxExclusiveAmount=official.subTotal;h.TaxInclusiveAmount=roundInvoiceMoney(official.grandTotal+(official.totalWithholding||0));h.PayableAmount=official.grandTotal;
  for(const key of ['ChargeTotalAmount','PayableRoundingAmount'])if(h[key])h[key]=roundInvoiceMoney(h[key]*invoice.exchangeRate!);
  copy.invoiceLines.forEach((line:any,index:number)=>{
    const item=official.items[index];line.Price_Amount=item.unitPrice;line.Price_Total=item.lineTotal;line.Allowance_Amount=item.discountAmount;
    for(const tax of line.lineTaxes || []){
      if(tax.Tax_Code!=='0015' && !tax.Tevkifat_Code)throw new Error('Bu ek vergi için TL resmi belge dönüşümü desteklenmiyor.');
      tax.Tax_Base=item.lineTotal;tax.Tax_Amnt=item.vatAmount;
      if(tax.Tevkifat_Code)tax.Tevkifat_Amnt=item.withholdingAmount||0;
    }
  });
  const taxes=new Map<string,any>();
  for(const line of copy.invoiceLines)for(const tax of line.lineTaxes || []) {
    const key=`${tax.Tax_Code}:${tax.Tax_Perc}:${tax.Tax_Exem_Code||''}`;
    const group=taxes.get(key)||{Tax_Code:tax.Tax_Code,Tax_Name:tax.Tax_Name,Tax_Perc:tax.Tax_Perc,Tax_Base:0,Tax_Amnt:0,Tax_Exem_Code:tax.Tax_Exem_Code};
    group.Tax_Base=roundInvoiceMoney(group.Tax_Base+tax.Tax_Base);group.Tax_Amnt=roundInvoiceMoney(group.Tax_Amnt+tax.Tax_Amnt);taxes.set(key,group);
  }
  h.Taxes=[...taxes.values()];
  return copy;
}

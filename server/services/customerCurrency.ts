import type { CurrentTransaction, Customer, DatabaseState } from '../db/schema';
import { normalizeCurrency } from '../../src/utils/financeCurrency';
import { isOwnedBy } from '../security/tenantOwnership';

export function transactionCurrency(state: DatabaseState, customer: Customer, row: CurrentTransaction) {
  const tenantId=customer.tenantId || 'tnt-isbey';
  const invoice=row.relatedInvoiceId ? state.invoices.find(i=>i.id===row.relatedInvoiceId && i.customerId===customer.id && isOwnedBy(i,tenantId)) : undefined;
  return normalizeCurrency(row.currency || invoice?.currency || customer.currency);
}
export function customerCurrencyTotals(state: DatabaseState, customer: Customer, rows: CurrentTransaction[]) {
  const totals=new Map<string,{currency:string;totalDebit:number;totalCredit:number;balance:number}>();
  for(const row of rows){
    if(!isOwnedBy(row,customer.tenantId || 'tnt-isbey'))continue;
    const currency=transactionCurrency(state,customer,row);
    const total=totals.get(currency)||{currency,totalDebit:0,totalCredit:0,balance:0};
    total.totalDebit+=Math.round(Number(row.debit||0)*100);total.totalCredit+=Math.round(Number(row.credit||0)*100);
    totals.set(currency,total);
  }
  return [...totals.values()].map(total=>({...total,totalDebit:total.totalDebit/100,totalCredit:total.totalCredit/100,balance:(total.totalDebit-total.totalCredit)/100}));
}

import { allowsExemption, allowsWithholding, invoiceExemptionCodes, invoiceWithholdingCodes, zeroVatReason } from '../../utils/invoiceTaxes';
import type { InvoiceLineTaxSelection } from '../../utils/invoiceTaxes';

interface Props {
  category: string;
  line: InvoiceLineTaxSelection;
  row: number;
  onChange: (selection: Pick<InvoiceLineTaxSelection, 'exemptionReasonCode' | 'withholdingCode'>) => void;
}

export function InvoiceLineTaxSelect({ category, line, row, onChange }: Props) {
  if (allowsWithholding(category) && line.vatRate > 0) {
    return (
      <select className="form-select" aria-label={`${row}. satır tevkifat kodu`}
        value={line.withholdingCode ?? ''} onChange={event => onChange({ withholdingCode: event.target.value || undefined })}>
        <option value="">Tevkifat yok</option>
        <optgroup label="Kısmi tevkifat">
          {invoiceWithholdingCodes.filter(code => code.Orani < 100).map(code =>
            <option key={code.Kodu} value={code.Kodu}>{code.Kodu} · {code.Adi}</option>
          )}
        </optgroup>
        <optgroup label="İsteğe bağlı tam tevkifat">
          {invoiceWithholdingCodes.filter(code => code.Orani === 100).map(code =>
            <option key={code.Kodu} value={code.Kodu}>{code.Kodu} · {code.Adi}</option>
          )}
        </optgroup>
      </select>
    );
  }

  if (allowsExemption(category) || line.vatRate === 0) {
    return (
      <select className="form-select" aria-label={`${row}. satır KDV istisna ve gerekçe kodu`}
        value={line.exemptionReasonCode ?? ''} onChange={event => onChange({ exemptionReasonCode: event.target.value || undefined })}>
        <option value="">{line.vatRate === 0 ? '%0 KDV gerekçesi seçin' : 'Standart KDV'}</option>
        {allowsExemption(category) && invoiceExemptionCodes.map(code =>
          <option key={code.Kodu} value={code.Kodu}>{code.Kodu} · {code.Adi}</option>
        )}
        {line.vatRate === 0 && <option value={zeroVatReason.Kodu}>{zeroVatReason.Kodu} · {zeroVatReason.Adi}</option>}
      </select>
    );
  }

  return null;
}

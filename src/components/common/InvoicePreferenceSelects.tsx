import { useId } from 'react';
import type { InvoiceFormOptions, InvoicePreferenceSelection } from '../../types';

interface Props {
  options: InvoiceFormOptions;
  selection: InvoicePreferenceSelection;
  onChange: (selection: InvoicePreferenceSelection) => void;
  seriesPlaceholder: string;
}

export function InvoicePreferenceSelects({ options, selection, onChange, seriesPlaceholder }: Props) {
  const id = useId();
  return (
    <>
      <div className="form-group">
        <label className="form-label" htmlFor={`${id}-series`}>Fatura Serisi</label>
        <select id={`${id}-series`} className="form-select" value={selection.invoiceSeriesId}
          onChange={e => onChange({ ...selection, invoiceSeriesId: e.target.value })}>
          <option value="">{seriesPlaceholder}</option>
          {options.invoiceSeries.map(series => (
            <option key={series.id} value={series.id}>{series.name} ({series.prefix}){series.nextPreview ? ` · ${series.nextPreview}` : ''}</option>
          ))}
        </select>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor={`${id}-design`}>Fatura Şablonu (A4)</label>
        <select id={`${id}-design`} className="form-select" value={selection.invoiceDesignId}
          onChange={e => onChange({ ...selection, invoiceDesignId: e.target.value })}>
          <option value="">Firma varsayılanı</option>
          {options.invoiceDesigns.map(design => <option key={design.id} value={design.id}>{design.name}</option>)}
        </select>
      </div>
    </>
  );
}

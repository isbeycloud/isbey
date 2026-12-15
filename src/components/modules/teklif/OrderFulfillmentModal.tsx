import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import { useEffect, useState } from 'react';
import type { Order, OrderFulfillment, Warehouse } from '../../../types';
import { Modal } from '../../common/Modal';
import { QuantityInput } from '../../common/QuantityInput';
import { api } from '../../../services/api';
import { formatUnitLabel } from '../../../utils/unitDisplay';
import { validQuantity } from '../../../utils/quantityUnits';
import { useToast } from '../../../context/ToastContext';

interface Props {
  order: Order;
  warehouses: Warehouse[];
  preferredWarehouse: string;
  canShip: boolean;
  canInvoice: boolean;
  canInvoiceWaybills: boolean;
  onClose: () => void;
  onSaved: () => void;
}

const number = (quantity: number) => quantity.toLocaleString('tr-TR', { maximumFractionDigits: 3 });

export function OrderFulfillmentModal({ order, warehouses, preferredWarehouse, canShip, canInvoice, canInvoiceWaybills, onClose, onSaved }: Props) {
  const { showToast } = useToast();
  const [data, setData] = useState<OrderFulfillment>();
  const [warehouseId, setWarehouseId] = useState(() => {
    const id = preferredWarehouse || order.warehouseId;
    return defaultWarehouseId(warehouses, id);
  });
  const [quantities, setQuantities] = useState<Record<number, number | string>>({});
  const [selectedWaybills, setSelectedWaybills] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [needsReason, setNeedsReason] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    void api.getOrderFulfillment(order.id).then(result => {
      if (!current) return;
      setData(result.fulfillment);
      setQuantities({});
      setSelectedWaybills([]);
      setError('');
    }).catch(e => {
      if (current) { setData(undefined); setError(e.message); }
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [order.id, version]);

  const lines = data?.lines ?? [];
  const editable = data && !['PENDING', 'CANCELLED'].includes(data.status);
  const remaining = editable ? lines.filter(row => row.remaining > 0) : [];
  const pendingWaybills = data?.waybills.filter(w => !w.billed) ?? [];
  const picked = remaining.filter(row => quantities[row.line] !== undefined);
  const valid = picked.length > 0 && picked.every(row => {
    const quantity = Number(quantities[row.line]);
    return validQuantity(quantity, row.unit, true) && quantity <= row.remaining;
  });

  async function submit(action: 'SHIP' | 'INVOICE') {
    if (!valid || !data || !warehouseId || busy || loading) return;
    const input = { warehouseId, expectedRevision: data.revision, lines: picked.map(row => ({ line: row.line, quantity: Number(quantities[row.line]) })), zeroTotalReason: reason || undefined };
    setBusy(true);
    setError('');
    try {
      const docNo = action === 'SHIP'
        ? (await api.convertOrderToWaybill(order.id, input)).waybill.waybillNo
        : (await api.convertOrderToInvoice(order.id, input)).invoice.invoiceNo;
      showToast(`${docNo} numaralı ${action === 'SHIP' ? 'irsaliye' : 'fatura'} oluşturuldu.`, 'success');
      setLoading(true);
      setVersion(v => v + 1);
      setReason('');
      setNeedsReason(false);
      onSaved();
    } catch (e) {
      const error = e as Error & { code?: string };
      if (error.code === 'ZERO_TOTAL_REASON_REQUIRED') setNeedsReason(true);
      setError(error.message || 'İşlem tamamlanamadı.');
    } finally { setBusy(false); }
  }

  async function billWaybills() {
    if (busy || !selectedWaybills.length) return;
    setBusy(true);
    setError('');
    try {
      const result = selectedWaybills.length === 1
        ? await api.convertWaybillToInvoice(selectedWaybills[0])
        : await api.bulkWaybillToInvoice(selectedWaybills);
      showToast(`${result.data.invoice.invoiceNo} numaralı fatura oluşturuldu.`, 'success');
      setLoading(true);
      setVersion(v => v + 1);
      onSaved();
    } catch (e) { setError((e as Error).message || 'İrsaliye faturalanamadı.'); }
    finally { setBusy(false); }
  }

  return <Modal isOpen onClose={() => { if (!busy) onClose(); }} title={`Sipariş İşlemleri · ${order.orderNo}`} size="large">
    {loading && <p role="status">Sipariş miktarları yükleniyor…</p>}
    {error && <div role="alert" style={{ marginBottom: 12 }}>
      <p>{error}</p><button className="btn btn-secondary btn-sm" disabled={busy || loading} onClick={() => setVersion(v => v + 1)}>Güncel miktarları getir</button>
    </div>}
    {data && !loading && <>
      <p><strong>{order.customerTitle}</strong></p>
      {remaining.length > 0 && (canShip || canInvoice) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end', marginBottom: 12 }}>
        <label className="form-label">İşlem deposu
          <select className="form-select" value={warehouseId} onChange={e => setWarehouseId(e.target.value)} disabled={busy}>
            <option value="">Depo seçin</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setQuantities(Object.fromEntries(remaining.map(row => [row.line, row.remaining])))}>Kalanların Tümünü Seç</button>
        {!!picked.length && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setQuantities({})}>Seçimi Temizle</button>}
      </div>}
      <div style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead><tr><th>Ürün</th><th>Sipariş</th><th>İrsaliyeli</th><th>Faturalanan</th><th>Kalan</th><th>İşlem miktarı</th></tr></thead>
          <tbody>{lines.map(row => {
            const chosen = quantities[row.line] !== undefined;
            return <tr key={row.line}>
              <th scope="row">{row.label} <small>{formatUnitLabel(row.unit)}</small></th>
              <td>{number(row.ordered)}</td><td>{number(row.shipped)}</td><td>{number(row.billed)}</td><td>{number(row.remaining)}</td>
              <td>{editable && row.remaining > 0 && (canShip || canInvoice) && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" aria-label={`${row.label} seç · ${row.line + 1}`} checked={chosen} disabled={busy} onChange={e => {
                  const checked = e.target.checked;
                  setQuantities(previous => {
                    const next = { ...previous };
                    if (checked) next[row.line] = row.remaining; else delete next[row.line];
                    return next;
                  });
                }} />
                {chosen && <QuantityInput unit={row.unit} label={`İşlem miktarı · ${row.line + 1}`} value={quantities[row.line]} allowFractional
                  disabled={busy} onChange={value => setQuantities(prev => ({ ...prev, [row.line]: value }))} />}
              </div>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {remaining.length > 0 && (canShip || canInvoice) && <div style={{ marginTop: 12 }}>
        {picked.length > 0 && !valid && <p role="status">Her seçim için kalan miktarı aşmayan geçerli bir miktar girin.</p>}
        {needsReason && <label className="form-label">Sıfır tutarlı fatura gerekçesi
          <textarea className="form-input" maxLength={1000} disabled={busy} value={reason} onChange={e => setReason(e.target.value)} />
        </label>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {canShip && <button type="button" className="btn btn-primary" disabled={!valid || !warehouseId || busy} onClick={() => void submit('SHIP')}>Seçilenleri Sevk Et</button>}
          {canInvoice && <button type="button" className="btn btn-secondary" disabled={!valid || !warehouseId || busy} onClick={() => void submit('INVOICE')}>Seçilenleri Faturala</button>}
        </div>
      </div>}
      {!!data.waybills.length && <section style={{ marginTop: 16 }}>
        <h3>Sipariş İrsaliyeleri</h3>
        <ul>{data.waybills.map(w => <li key={w.id}>
          {canInvoiceWaybills && !w.billed && <input type="checkbox" aria-label={`${w.number} irsaliyesini seç`} disabled={busy}
            checked={selectedWaybills.includes(w.id)} onChange={e => {
              const checked = e.target.checked;
              setSelectedWaybills(ids => checked ? [...ids, w.id] : ids.filter(id => id !== w.id));
            }} />} {w.number} · {w.billed ? w.invoiceNo || 'Faturalandı' : 'Fatura bekliyor'}
        </li>)}</ul>
        {canInvoiceWaybills && !!pendingWaybills.length && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {pendingWaybills.length > 1 && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setSelectedWaybills(pendingWaybills.map(w => w.id))}>Tüm İrsaliyeleri Seç</button>}
          <button type="button" className="btn btn-secondary btn-sm" disabled={!selectedWaybills.length || busy} onClick={() => void billWaybills()}>Seçili İrsaliyeleri Faturala</button>
        </div>}
      </section>}
      {!!data.invoices.length && <section style={{ marginTop: 16 }}><h3>Siparişten Kesilen Faturalar</h3>
        <ul>{data.invoices.map(invoice => <li key={invoice.id}>{invoice.number}</li>)}</ul>
      </section>}
    </>}
  </Modal>;
}

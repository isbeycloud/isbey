import { useState } from 'react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import type { Warehouse } from '../../../types';

export function WarehouseCreateModal({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: (warehouse: Warehouse) => void;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  return <Modal isOpen onClose={() => { if (!saving) onClose(); }} title="Depo Ekle" size="small">
    <form onSubmit={async event => {
      event.preventDefault();
      if (saving || !name.trim() || !code.trim()) return;
      setSaving(true); setError('');
      try {
        const { warehouse } = await api.createWarehouse({ name, code, address });
        onCreated(warehouse);
      } catch (err) { setError((err as Error).message); }
      finally { setSaving(false); }
    }}>
      <label className="form-group">Depo adı
        <input className="form-input" value={name} maxLength={100} required disabled={saving} onChange={e => setName(e.target.value)} />
      </label>
      <label className="form-group">Depo kodu
        <input className="form-input" value={code} maxLength={30} required disabled={saving} onChange={e => setCode(e.target.value)} />
      </label>
      <label className="form-group">Adres
        <textarea className="form-input" value={address} maxLength={250} rows={2} disabled={saving} onChange={e => setAddress(e.target.value)} />
      </label>
      {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>Vazgeç</button>
        <button type="submit" className="btn btn-primary" disabled={saving || !name.trim() || !code.trim()}>{saving ? 'Kaydediliyor…' : 'Depoyu Kaydet'}</button>
      </div>
    </form>
  </Modal>;
}

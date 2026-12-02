import React, { useState, useEffect } from 'react';
import { HizliWsConnectionForm } from './HizliWsConnectionForm';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import type { CompanyHizliIntegration, ExternalCustomer, Tenant } from '../../../types';
import { normalizeTaxIdentifier } from '../../../utils/taxIdentifiers';
import { Link2, Search } from 'lucide-react';

interface MatchCompanyModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: ExternalCustomer | null;
  onSuccess: () => void;
}

export const MatchCompanyModal: React.FC<MatchCompanyModalProps> = ({
  isOpen,
  onClose,
  customer,
  onSuccess,
}) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();

  const [companies, setCompanies] = useState<Tenant[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [matchError, setMatchError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [linked, setLinked] = useState<CompanyHizliIntegration>();

  useEffect(() => {
    if (!isOpen || !customer?.id) return;
    let current = true;
    setLoading(true);
    setLinked(undefined);
    setCompanies([]);
    setLoadError('');
    setMatchError('');
    setSelectedCompanyId('');
    api.getCompanies().then(res => {
      if (!current) return;
      setCompanies(res.companies || []);
      // 2026-12-02 (birlestirme): origin/main'in "VKN eşleşirse ön-seç"
      // davranışı korunur — ama normalize edilmiş karşılaştırmayla.
      const identifier = normalizeTaxIdentifier(customer?.taxNumber);
      const eslesenler = identifier
        ? (res.companies || []).filter(c => !c.isArchived && normalizeTaxIdentifier(c.taxNumber) === identifier)
        : [];
      if (eslesenler.length === 1) setSelectedCompanyId(eslesenler[0].id);
    }).catch(error => {
      if (current) setLoadError(error instanceof Error ? error.message : 'İŞBEY firmaları yüklenemedi.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [isOpen, customer?.id, customer?.taxNumber]);

  if (!customer) return null;

  const identifier = normalizeTaxIdentifier(customer.taxNumber);
  const matches = identifier ? companies.filter(company => !company.isArchived && normalizeTaxIdentifier(company.taxNumber) === identifier) : [];
  // Seçim: kullanıcı listeden seçtiyse O; seçmediyse VKN tek eşleşme veriyorsa o.
  const secili = selectedCompanyId ? companies.find(c => c.id === selectedCompanyId && !c.isArchived) : undefined;
  const match = secili || (matches.length === 1 ? matches[0] : undefined);
  // ⚠️ 2026-12-02 (birleştirme): VKN ile TAM OLARAK bir firma eşleşiyorsa
  // liste GÖSTERİLMEZ; yalnız eşleşen firma gösterilir (önceki davranış ve
  // `06-customer-management-hub.spec.ts` sözleşmesi). Kullanıcı yalnızca
  // eşleşme yoksa/çoksa seçim yapar — yanlış firmaya bağlama riski artmaz.
  const arama = search.trim().toLowerCase();
  const tumAktifler = companies.filter(c => !c.isArchived);
  const listelenen = matches.length === 1 ? [] : (arama
    ? tumAktifler.filter(c => (c.name || '').toLowerCase().includes(arama)
        || (c.companyCode || '').toLowerCase().includes(arama) || (c.taxNumber || '').includes(arama))
    : tumAktifler);

  const handleMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!match || loading || submitting) return;

    setSubmitting(true);
    setMatchError('');
    try {
      const res = await api.matchHizliCompany({
        customerId: customer.id,
        companyId: match.id,
      });

      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
        onSuccess();
        if (res.hizliIntegration && !res.hizliIntegration.webServiceConfigured) setLinked(res.hizliIntegration);
        else onClose();
      }
    } catch (error) {
      setMatchError(error instanceof Error ? error.message : 'Eşleştirme yapılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Hızlı Bilişim Müşterisini İŞBEY Firmasıyla Eşleştir"
      size="medium"
    >
      {linked ? <div style={{ display: 'grid', gap: 12 }}>
        <HizliWsConnectionForm integration={linked} taxNumber={customer.taxNumber} management onSaved={setLinked} />
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {linked.webServiceConfigured ? 'Tamam' : 'Müşteri ayarlardan tamamlasın'}
          </button>
        </div>
      </div> : (
      <form onSubmit={handleMatch} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Müşteri Kartı */}
        <div style={{
          background: 'var(--bg-surface-secondary)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          fontSize: '13px',
        }}>
          <div style={{ fontWeight: 700, color: 'var(--primary)' }}>
            Hızlı Bilişim: {customer.companyName}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            VKN: <strong>{customer.taxNumber}</strong> · Yetkili: {customer.contactName} · Tel: {customer.phone}
          </div>
        </div>

        {loading ? <p role="status">VKN/TCKN ile firma aranıyor…</p>
          : loadError ? <p role="alert">{loadError}</p>
          : <div style={{ display: 'grid', gap: 8 }}>
            {matches.length === 0 && <p role="status">Bu VKN/TCKN ile kayıtlı İŞBEY firması bulunamadı. Aşağıdan seçebilirsiniz.</p>}
            {matches.length > 1 && <p role="status">Aynı VKN/TCKN ile birden fazla firma var. Doğru firmayı seçin.</p>}
            {match && matches.length === 1 && <div className="card-panel" style={{ padding: 12 }}>
              <div className="form-label">VKN/TCKN ile bulunan İŞBEY firması</div>
              <strong>{match.name}</strong> · {match.companyCode}
            </div>}
            <div style={{ position: 'relative' }}>
              <input
                type="search"
                className="form-input"
                placeholder="Firma adı, kod (ISB-XXXX) veya VKN ara…"
                aria-label="İŞBEY firması ara"
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{ paddingLeft: 32 }}
              />
              <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
            </div>
            <div role="radiogroup" aria-label="Eşleştirilecek İŞBEY firması"
              style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border-color)',
                borderRadius: 6, background: 'var(--bg-surface-secondary)', display: 'flex', flexDirection: 'column', gap: 2, padding: 4 }}>
              {listelenen.length === 0 && <p style={{ padding: 8, fontSize: 12 }}>Aramayla eşleşen firma yok.</p>}
              {listelenen.map(c => {
                const seciliMi = match?.id === c.id;
                const vknEslesiyor = !!identifier && normalizeTaxIdentifier(c.taxNumber) === identifier;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={seciliMi}
                    onClick={() => setSelectedCompanyId(c.id)}
                    style={{ textAlign: 'left', padding: '8px 10px', borderRadius: 4, cursor: 'pointer',
                      background: seciliMi ? 'rgba(26,86,219,0.1)' : 'transparent',
                      border: `1px solid ${seciliMi ? 'var(--primary)' : 'transparent'}`,
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                  >
                    <span>
                      <span style={{ display: 'block', fontSize: 12.5, fontWeight: seciliMi ? 700 : 500,
                        color: seciliMi ? 'var(--primary)' : 'var(--text-main)' }}>{c.name}</span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>
                        {c.companyCode} · VKN: {c.taxNumber}
                      </span>
                    </span>
                    {vknEslesiyor && <span className="badge badge-success" style={{ fontSize: 10 }}>VKN Eşleşti</span>}
                  </button>
                );
              })}
            </div>
          </div>}
        {matchError && <p role="alert" style={{ color: 'var(--danger-text)' }}>{matchError}</p>}

        {/* Butonlar */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '10px' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            İptal
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting || loading || !match} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Link2 size={15} />
            <span>{submitting ? 'Eşleştiriliyor...' : 'Mevcut Firmayla Eşleştir'}</span>
          </button>
        </div>
      </form>
      )}
    </Modal>
  );
};

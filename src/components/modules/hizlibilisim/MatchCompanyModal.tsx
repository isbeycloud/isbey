import React, { useState, useEffect } from 'react';
import { HizliWsConnectionForm } from './HizliWsConnectionForm';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import type { CompanyHizliIntegration, ExternalCustomer, Tenant } from '../../../types';
import { normalizeTaxIdentifier } from '../../../utils/taxIdentifiers';
import { Link2 } from 'lucide-react';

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
    api.getCompanies().then(res => {
      if (current) setCompanies(res.companies || []);
    }).catch(error => {
      if (current) setLoadError(error instanceof Error ? error.message : 'İŞBEY firmaları yüklenemedi.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [isOpen, customer?.id]);

  if (!customer) return null;

  const identifier = normalizeTaxIdentifier(customer.taxNumber);
  const matches = identifier ? companies.filter(company => !company.isArchived && normalizeTaxIdentifier(company.taxNumber) === identifier) : [];
  const match = matches.length === 1 ? matches[0] : undefined;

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
          : match ? <div className="card-panel" style={{ padding: 12 }}>
            <div className="form-label">VKN/TCKN ile bulunan İŞBEY firması</div>
            <strong>{match.name}</strong> · {match.companyCode}
          </div>
          : <p role="status">{matches.length > 1 ? 'Aynı VKN/TCKN ile birden fazla firma var. Firma kayıtlarını kontrol edin.' : 'Bu VKN/TCKN ile kayıtlı İŞBEY firması bulunamadı.'}</p>}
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

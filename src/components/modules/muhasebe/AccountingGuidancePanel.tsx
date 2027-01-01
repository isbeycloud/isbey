/**
 * Mizan & E-Defter Yol Göstericisi paneli (2027-01-01).
 * Sunucudaki kural-tabanlı denetim motorunun (accountingGuidance) çıktısını
 * adım adım yönlendirmeyle gösterir. "Yapay zekâ destekli" etiketi dürüsttür:
 * motor kural tabanlıdır (denklik hesapları + anomali taraması + şablon özet);
 * sahte ilerleme veya gönderim iddiası üretilmez.
 */
import React, { useEffect, useState } from 'react';
import { Sparkles, CheckCircle2, AlertTriangle, XCircle, Info, ArrowRight, RefreshCw } from 'lucide-react';
import { api } from '../../../services/api';
import type { AccountingGuidance, GuidanceStatus } from '../../../types/accounting';

interface Props {
  initialPeriod?: string;
  refreshKey?: number;
  onGoTab: (tab: string) => void;
}

const VALID_PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const STATUS_META: Record<GuidanceStatus, { label: string; color: string; bg: string; Icon: typeof CheckCircle2 }> = {
  ok: { label: 'Tamam', color: 'var(--success-text, #166534)', bg: 'var(--success-bg, #dcfce7)', Icon: CheckCircle2 },
  warning: { label: 'Dikkat', color: 'var(--warning-text, #92400e)', bg: 'var(--warning-bg, #fef3c7)', Icon: AlertTriangle },
  error: { label: 'Engel', color: 'var(--danger-text, #991b1b)', bg: 'var(--danger-bg, #fee2e2)', Icon: XCircle },
  info: { label: 'Bilgi', color: 'var(--info-text, #1e40af)', bg: 'var(--info-bg, #dbeafe)', Icon: Info },
};

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-surface)', border: '1px solid var(--border-color)',
  borderRadius: 'var(--radius-lg, 10px)', padding: '16px 20px', marginBottom: '16px',
};
const inputStyle: React.CSSProperties = {
  padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)',
  background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)',
};

export const AccountingGuidancePanel: React.FC<Props> = ({ initialPeriod, refreshKey, onGoTab }) => {
  const [period, setPeriod] = useState<string>(
    initialPeriod && VALID_PERIOD.test(initialPeriod) ? initialPeriod : currentPeriod(),
  );
  const [data, setData] = useState<AccountingGuidance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setData(null);
    setError('');
    void api.getAccountingGuidance(period).then(resp => {
      if (!current) return;
      if (resp.guidance.period !== period) {
        setError('Seçilen dönemle yanıt uyuşmuyor. Lütfen tekrar deneyin.');
        return;
      }
      setData(resp.guidance);
    }).catch(() => {
      if (current) setError('Yol gösterici yüklenemedi. Lütfen tekrar deneyin.');
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [period, refreshKey, retry]);

  return (
    <section aria-label="Mizan ve e-defter yol göstericisi" style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', padding: '8px', borderRadius: 'var(--radius-md, 8px)', background: 'var(--info-bg)', color: 'var(--info)' }}>
          <Sparkles size={18} />
        </span>
        <div style={{ flex: 1, minWidth: '220px' }}>
          <div style={{ fontWeight: 700, fontSize: 'var(--fs-base, 13px)', color: 'var(--text-main)' }}>
            Mizan &amp; E-Defter Yol Göstericisi
          </div>
          <div style={{ fontSize: 'var(--fs-2xs, 10px)', color: 'var(--text-muted)' }}>
            Yapay zekâ destekli · kural tabanlı denetim motoru (mizan denkliği, bilanço, anomali taraması)
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
          Dönem
          <input
            type="month"
            aria-label="Yol gösterici dönemi"
            value={period}
            onChange={(e) => setPeriod(VALID_PERIOD.test(e.target.value) ? e.target.value : currentPeriod())}
            style={inputStyle}
          />
        </label>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setRetry(n => n + 1)}
          disabled={loading}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
        >
          <RefreshCw size={14} /> {loading ? 'Denetleniyor…' : 'Yeniden Denetle'}
        </button>
      </div>

      {error && (
        <div role="alert" style={{ marginTop: '12px', padding: '10px 12px', borderRadius: 'var(--radius-md, 8px)', background: 'var(--danger-bg)', color: 'var(--danger-text)', fontSize: 'var(--fs-sm, 12px)' }}>
          {error}
        </div>
      )}

      {!error && !data && loading && (
        <div style={{ marginTop: '16px', color: 'var(--text-muted)', fontSize: 'var(--fs-sm, 12px)' }}>
          Mizan ve e-defter hazırlığı denetleniyor…
        </div>
      )}

      {data && data.period === period && (
        <>
          <p style={{ margin: '14px 0 0', fontSize: 'var(--fs-sm, 12px)', lineHeight: 1.6, color: 'var(--text-main)' }}>
            {data.summary}
          </p>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, background: data.mizanReady ? 'var(--success-bg, #dcfce7)' : 'var(--danger-bg, #fee2e2)', color: data.mizanReady ? 'var(--success-text, #166534)' : 'var(--danger-text, #991b1b)' }}>
              Mizan hazır: {data.mizanReady ? 'EVET' : 'HAYIR'}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, background: data.eDefterReady ? 'var(--success-bg, #dcfce7)' : 'var(--warning-bg, #fef3c7)', color: data.eDefterReady ? 'var(--success-text, #166534)' : 'var(--warning-text, #92400e)' }}>
              E-deftere hazır: {data.eDefterReady ? 'EVET' : 'HAZIRLIK SÜRÜYOR'}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, background: 'var(--info-bg)', color: 'var(--info-text, #1e40af)' }}>
              Hazırlık skoru: %{data.score}
            </span>
            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, background: 'var(--bg-surface-secondary)', color: 'var(--text-muted)' }}>
              {data.period} · {data.metrics.entryCountInPeriod} fiş
            </span>
          </div>

          <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0 }}>
            {data.checks.map((check) => {
              const meta = STATUS_META[check.status];
              const Icon = meta.Icon;
              return (
                <li key={check.id} style={{ display: 'flex', gap: '10px', padding: '10px 0', borderTop: '1px solid var(--border-light)', alignItems: 'flex-start' }}>
                  <span style={{ display: 'inline-flex', padding: '3px 8px', borderRadius: '999px', background: meta.bg, color: meta.color, fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                    <Icon size={12} /> {meta.label}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-main)' }}>{check.title}</div>
                    <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-main)', marginTop: '2px' }}>{check.detail}</div>
                    <div style={{ fontSize: 'var(--fs-2xs, 11px)', color: 'var(--text-muted)', marginTop: '2px', lineHeight: 1.55 }}>{check.guide}</div>
                  </div>
                  {check.actionTab && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onGoTab(check.actionTab as string)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}
                    >
                      Git <ArrowRight size={12} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div style={{ marginTop: '10px', fontSize: 'var(--fs-2xs, 10px)', color: 'var(--text-muted)' }}>
            Denetim zamanı: {new Date(data.generatedAt).toLocaleString('tr-TR')} · Motor: kural tabanlı (LLM değildir); berat gönderimi bu panelden başlatılmaz.
          </div>
        </>
      )}
    </section>
  );
};

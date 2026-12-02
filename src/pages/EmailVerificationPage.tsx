import React, { useEffect, useRef, useState } from 'react';
import { Mail, ShieldCheck, ArrowRight, RotateCw, ArrowLeft, AlertTriangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

/**
 * ÜYELİK E-POSTA DOĞRULAMA EKRANI (2026-12-01)
 * =============================================
 * Kayıt sonrası açılır; kullanıcı e-postasına gelen 6 haneli kodu girer.
 * KOD DOĞRULANMADAN OTURUM AÇILMAZ — token bu ekrandaki başarılı yanıttan
 * sonra yazılır (bkz. AuthContext.verifyEmailCode).
 *
 * TASARIM NOTLARI
 * - Kod girişi tek bir 6 haneli alan değil, 6 AYRI kutu: yapıştırma tek
 *   hamlede çalışsın ve otomatik ilerleme olsun. Erişilebilirlik için her
 *   kutu `aria-label` taşır ve tek `form` içinde gönderilir.
 * - Yeniden gönderim 60 sn bekleme gösterir; sunucu 429 dönerse kalan süre
 *   SUNUCUDAN gelen `retryAfterSeconds` ile senkronlanır (istemci sayacı tek
 *   başına yeterli değildir).
 * - Hata mesajları sunucudan AYNEN taşınır; "kod yanlış" ile "süre doldu"
 *   ayrımı kullanıcıya kaybolmadan ulaşır.
 */
interface EmailVerificationPageProps {
  verificationId?: string;
  email?: string;
  delivery?: string;
  deliveryMessage?: string;
  onVerified: () => void;
  onLoginClick: () => void;
  onBackToRegister: () => void;
}

const CODE_LENGTH = 6;

export const EmailVerificationPage: React.FC<EmailVerificationPageProps> = ({
  verificationId: initialId, email, delivery, deliveryMessage,
  onVerified, onLoginClick, onBackToRegister,
}) => {
  const { verifyEmailCode, resendEmailCode } = useAuth();
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(''));
  const [verificationId, setVerificationId] = useState(initialId);
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  // Yeniden gönderim sayacı — her saniye azalır, 0'da durur.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    // İlk kutuya odaklan — kullanıcı ekrana geldiğinde yazmaya hazır olsun.
    inputs.current[0]?.focus();
  }, []);

  const code = digits.join('');

  const setDigit = (index: number, value: string) => {
    const cleaned = value.replace(/\D/g, '');
    if (!cleaned) {
      setDigits(prev => prev.map((d, i) => (i === index ? '' : d)));
      return;
    }
    // Yapıştırma: birden fazla hane geldiyse dağıt.
    setDigits(prev => {
      const next = [...prev];
      for (let k = 0; k < cleaned.length && index + k < CODE_LENGTH; k++) {
        next[index + k] = cleaned[k];
      }
      return next;
    });
    const advance = Math.min(CODE_LENGTH - 1, index + cleaned.length);
    inputs.current[advance]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputs.current[index - 1]?.focus();
    }
    if (e.key === 'ArrowLeft' && index > 0) inputs.current[index - 1]?.focus();
    if (e.key === 'ArrowRight' && index < CODE_LENGTH - 1) inputs.current[index + 1]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setError(`Lütfen ${CODE_LENGTH} haneli kodu eksiksiz girin.`);
      return;
    }
    setIsLoading(true);
    setError('');
    setInfo('');
    try {
      const res = await verifyEmailCode({ verificationId, code });
      if (res.success) {
        onVerified();
      } else {
        setError(res.message || 'Kod doğrulanamadı.');
        if (typeof res.attemptsLeft === 'number') setAttemptsLeft(res.attemptsLeft);
        setDigits(Array(CODE_LENGTH).fill(''));
        inputs.current[0]?.focus();
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || isResending) return;
    setIsResending(true);
    setError('');
    setInfo('');
    try {
      const res = await resendEmailCode({ verificationId, email });
      if (res.success) {
        if (res.verificationId) setVerificationId(res.verificationId);
        setInfo(res.message || 'Yeni kod gönderildi.');
        setAttemptsLeft(null);
        setDigits(Array(CODE_LENGTH).fill(''));
        setCooldown(60);
      } else {
        setError(res.message || 'Kod gönderilemedi.');
        if (typeof res.retryAfterSeconds === 'number') setCooldown(res.retryAfterSeconds);
      }
    } finally {
      setIsResending(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: '46px',
    height: '56px',
    textAlign: 'center',
    fontSize: '24px',
    fontWeight: 700,
    fontFamily: 'Consolas, monospace',
    borderRadius: '10px',
    background: 'var(--bg-surface-secondary)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-main)',
    outline: 'none',
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div style={{ width: '100%', maxWidth: '460px', background: 'var(--bg-surface)', borderRadius: '16px', padding: '32px', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldCheck size={20} color="#fff" />
          </div>
          <h1 style={{ margin: 0, fontSize: '20px', color: 'var(--text-main)' }}>E-posta doğrulama</h1>
        </div>

        <p style={{ margin: '0 0 6px', fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.6 }}>
          <Mail size={14} style={{ verticalAlign: '-2px', marginRight: '6px' }} />
          {email ? <><strong>{email}</strong> adresine 6 haneli bir kod gönderdik.</> : 'E-posta adresinize 6 haneli bir kod gönderdik.'}
        </p>
        <p style={{ margin: '0 0 18px', fontSize: '12px', color: 'var(--text-muted)' }}>
          Kod 15 dakika geçerlidir. Doğrulama tamamlanana kadar hesabınız kullanılamaz.
        </p>

        {/* Dürüst teslim durumu: mail gerçekten gitmediyse "gönderildi" demeyiz. */}
        {delivery && delivery !== 'SENT' && (
          <div style={{ marginBottom: '16px', padding: '10px 14px', borderRadius: '8px', background: 'var(--warning-bg, #fff4e5)', border: '1px solid var(--warning-border, #f0c78a)', fontSize: '12px', color: 'var(--text-main)', lineHeight: 1.5 }}>
            <strong><AlertTriangle size={13} style={{ verticalAlign: '-2px', marginRight: '5px' }} />E-posta hemen gönderilemedi.</strong>
            <br />{deliveryMessage || 'Aşağıdaki "Kodu yeniden gönder" düğmesini kullanabilirsiniz.'}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'space-between', marginBottom: '16px' }}>
            {digits.map((d, i) => (
              <input
                key={i}
                ref={el => { inputs.current[i] = el; }}
                value={d}
                onChange={e => setDigit(i, e.target.value)}
                onKeyDown={e => handleKeyDown(i, e)}
                inputMode="numeric"
                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                maxLength={CODE_LENGTH}
                aria-label={`Doğrulama kodu ${i + 1}. hane`}
                style={inputStyle}
                onFocus={e => { e.currentTarget.style.borderColor = 'var(--primary)'; }}
                onBlur={e => { e.currentTarget.style.borderColor = 'var(--border-color)'; }}
              />
            ))}
          </div>

          {error && (
            <div role="alert" style={{ marginBottom: '12px', padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg, #fdecec)', border: '1px solid var(--danger-border, #f0b4b4)', fontSize: '13px', color: 'var(--text-main)' }}>
              {error}
              {attemptsLeft !== null && attemptsLeft > 0 && <><br /><span style={{ fontSize: '12px' }}>Kalan deneme: {attemptsLeft}</span></>}
              {attemptsLeft === 0 && <><br /><span style={{ fontSize: '12px' }}>Yeni kod isteyin.</span></>}
            </div>
          )}

          {info && (
            <div role="status" style={{ marginBottom: '12px', padding: '10px 14px', borderRadius: '8px', background: 'var(--success-bg, #eaf7ee)', border: '1px solid var(--success-border, #b9e2c7)', fontSize: '13px', color: 'var(--text-main)' }}>
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading || code.length !== CODE_LENGTH}
            style={{
              width: '100%', padding: '13px', borderRadius: '9999px', border: 'none',
              background: isLikelyDisabled(isLoading, code) ? 'var(--border-color)' : 'var(--primary)',
              color: '#fff', fontSize: '14px', fontWeight: 700,
              cursor: isLikelyDisabled(isLoading, code) ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
            }}
          >
            {isLoading ? 'Doğrulanıyor…' : 'Doğrula ve devam et'}
            {!isLoading && <ArrowRight size={16} />}
          </button>
        </form>

        <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '13px' }}>
          <button
            type="button"
            onClick={handleResend}
            disabled={isResending || cooldown > 0}
            style={{ background: 'none', border: 'none', color: cooldown > 0 ? 'var(--text-muted)' : 'var(--primary)', cursor: cooldown > 0 ? 'default' : 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600 }}
          >
            <RotateCw size={14} />
            {isResending ? 'Gönderiliyor…' : cooldown > 0 ? `Tekrar gönder (${cooldown} sn)` : 'Kodu yeniden gönder'}
          </button>
          <button
            type="button"
            onClick={onLoginClick}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0, fontSize: '13px' }}
          >
            Giriş ekranı
          </button>
        </div>

        <button
          type="button"
          onClick={onBackToRegister}
          style={{ marginTop: '18px', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px' }}
        >
          <ArrowLeft size={12} /> Kayıt formuna dön
        </button>
      </div>
    </div>
  );
};

/** Düğme devre dışı görünümü — tek yerde tutulur ki renk ve imleç ayrışmasın. */
function isLikelyDisabled(isLoading: boolean, code: string): boolean {
  return isLoading || code.length !== CODE_LENGTH;
}

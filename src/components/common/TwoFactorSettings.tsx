import { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import type { TwoFactorChallenge } from '../../types/twoFactorAuth';

export function TwoFactorSettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { refreshProfile } = useAuth();
  const [status, setStatus] = useState<{ enabled: boolean; email: string; mailReady: boolean } | null>(null);
  const [challenge, setChallenge] = useState<(TwoFactorChallenge & { purpose: 'ENABLE' | 'DISABLE' }) | null>(null);
  const [password, setPassword] = useState(''), [code, setCode] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const load = async () => { try { setStatus(await api.getTwoFactorSettings()); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Güvenlik ayarları okunamadı.'); } };
  useEffect(() => { let active = true; api.getTwoFactorSettings().then(s => { if (active) setStatus(s); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); onBusyChange?.(true); setError(''); setNotice('');
    try { const result = await api.startTwoFactorSettings(password); if (!mounted.current) return; setPassword(''); setCode(''); setChallenge(result); }
    catch (e) { setError(e instanceof Error ? e.message : 'Doğrulama başlatılamadı.'); }
    finally { if (mounted.current) { setBusy(false); onBusyChange?.(false); } }
  };
  const confirm = async (e: React.FormEvent) => {
    e.preventDefault(); if (!challenge) return; setBusy(true); onBusyChange?.(true); setError('');
    const previousToken = localStorage.getItem('isbey_token');
    try {
      const result = await api.confirmTwoFactorSettings({ challengeId: challenge.challengeId, code, purpose: challenge.purpose });
      if (!mounted.current || localStorage.getItem('isbey_token') !== previousToken) return;
      localStorage.setItem('isbey_token', result.token);
      setCode(''); setChallenge(null); setNotice(result.message);
      await refreshProfile(); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Doğrulama tamamlanamadı.'); }
    finally { if (mounted.current) { setBusy(false); onBusyChange?.(false); } }
  };
  return <section aria-label="İki aşamalı doğrulama ayarları" className="account-membership" style={{ marginTop: 24, paddingTop: 20, borderTop: '1px solid var(--border-color)' }}>
    <h3>İki aşamalı doğrulama</h3>
    <p>Aynı tarayıcı ve IP adresinde yeniden kod istenmez. Yeni tarayıcıda veya IP adresinde giriş kodu e-postanıza ve WhatsApp bağlantısı hazırsa kayıtlı telefonunuza gönderilir. Açma ve kapatma için mevcut şifreniz ve e-posta kodu gerekir.</p>
    <p aria-live="polite" data-testid="two-factor-state">Durum: {status ? status.enabled ? 'Etkin' : 'Kapalı' : 'Kontrol ediliyor…'}{status?.email ? ` · ${status.email}` : ''}</p>
    {status && !status.mailReady && <p className="account-note">E-posta gönderim ayarları hazır görünmüyor. Kod gönderilemezse ayar değiştirilmez ve girişte güvenlik adımı atlanmaz.</p>}
    {error && <p role="alert" className="account-error">{error}</p>}
    {notice && <p role="status" className="account-success">{notice}</p>}
    {!status ? <button className="btn btn-secondary" onClick={load}>Güvenlik ayarlarını tekrar yükle</button> : challenge ? <form onSubmit={confirm} style={{ display: 'grid', gap: 12 }}>
      <p>{challenge.email} adresinize gönderilen kodu girin. Kod 5 dakika geçerlidir. {challenge.purpose === 'ENABLE' ? 'Onaylanınca diğer oturumlar yeniden giriş yapmalıdır.' : 'Onaylanınca giriş kodu gereksinimi kapatılacak.'}</p>
      <label>Güvenlik ayarı doğrulama kodu<input className="form-input" autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} disabled={busy} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>
      <div className="account-form-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setChallenge(null); setCode(''); }}>Vazgeç</button><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Doğrulanıyor…' : challenge.purpose === 'ENABLE' ? 'İki Aşamalı Doğrulamayı Aç' : 'İki Aşamalı Doğrulamayı Kapat'}</button></div>
    </form> : <form onSubmit={start} style={{ display: 'grid', gap: 12 }}>
      <label>Güvenlik ayarı için mevcut şifreniz<input className="form-input" type="password" autoComplete="current-password" maxLength={72} required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} /></label>
      <button type="submit" className="btn btn-secondary" disabled={busy}>{busy ? 'Gönderiliyor…' : status.enabled ? 'Kapatmak İçin Kod Gönder' : 'Etkinleştirme Kodu Gönder'}</button>
    </form>}
  </section>;
}

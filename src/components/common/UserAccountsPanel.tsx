import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mail, KeyRound, Pencil, RefreshCw, ArrowLeft, X } from 'lucide-react';
import { api, ApiError } from '../../services/api';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { FirmMembershipEditor } from './FirmMembershipEditor';
import { RolesPermissionsView } from '../modules/RolesPermissionsView';
import type { UserAccountProfile, UserAccountReadiness } from '../../types/userAccounts';
import './UserAccountsPanel.css';
import { TwoFactorSettings } from './TwoFactorSettings';

type Mode = 'PROFILE' | 'PASSWORD' | 'EMAIL';
const mailLabels = { PENDING: 'Gönderim işleniyor', SENT: 'E-posta sunucusu kabul etti', FAILED: 'Gönderim başarısız', UNKNOWN: 'Gönderim doğrulanamadı' };
export function UserAccountEditor({ initial, readiness, initialMode = 'PROFILE', companyId, emailOnly = false, onClose, onChanged, onBusyChange }: { initial: UserAccountProfile; readiness: UserAccountReadiness; initialMode?: Mode; companyId?: string; emailOnly?: boolean; onClose: () => void; onChanged: (user: UserAccountProfile) => void; onBusyChange?: (value: boolean) => void }) {
 const { user: actor, refreshProfile, logout } = useAuth();
 const [account, setAccount] = useState(initial), [mode, setMode] = useState<Mode>(emailOnly ? 'EMAIL' : initialMode);
 const [profile, setProfile] = useState({ username: initial.username, fullName: initial.fullName, email: initial.email, phone: initial.phone, department: initial.department, branch: initial.branch });
 const [actingPassword, setActingPassword] = useState(''), [newPassword, setNewPassword] = useState(''), [confirmPassword, setConfirmPassword] = useState('');
 const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loginRequired, setLoginRequired] = useState(false), [showMembership, setShowMembership] = useState(false);
 const saving = useRef(false), mounted = useRef(true), requestIds = useRef({ PROFILE: crypto.randomUUID(), PASSWORD: crypto.randomUUID(), EMAIL: crypto.randomUUID() });
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
 const allowed = mode === 'PROFILE' ? account.canEdit : mode === 'PASSWORD' ? account.canSetPassword : account.canSend && readiness.ready;
 const submit = async (event: React.FormEvent) => {
  event.preventDefault(); if (saving.current || !allowed) return;
  if (!actingPassword) { setError('İşlem için kendi mevcut şifrenizi girin.'); return; }
  if (mode === 'PASSWORD' && (Array.from(newPassword).length < 12 || new TextEncoder().encode(newPassword).length > 72 || newPassword !== confirmPassword)) { setError('Yeni şifre en az 12 karakter olmalı; iki şifre aynı olmalıdır. En fazla 72 UTF-8 baytı kullanılabilir.'); return; }
  saving.current = true; setBusy(true); onBusyChange?.(true); setError(''); setNotice('');
  const base = { expectedRevision: account.revision, actingPassword, requestId: requestIds.current[mode] };
  try {
   const result = mode === 'PROFILE' ? await api.updateUserAccountProfile(account.id, { ...base, ...profile }, companyId) : mode === 'PASSWORD' ? await api.setUserAccountPassword(account.id, { ...base, newPassword, confirmPassword }, companyId) : await api.sendUserAccountPasswordEmail(account.id, base, companyId);
   if (!result.success) throw Error('Hesap işlemi tamamlanamadı.'); if (!mounted.current) return;
   if (mode === 'PROFILE') {
    const { username, fullName, email, phone, department, branch } = result.user;
    setProfile({ username, fullName, email, phone, department, branch });
   }
   setAccount(result.user); setActingPassword(''); setNewPassword(''); setConfirmPassword(''); requestIds.current[mode] = crypto.randomUUID();
   const requiresLogin = 'requiresLogin' in result && result.requiresLogin === true;
   setLoginRequired(requiresLogin); setNotice(requiresLogin ? 'Hesabınız güncellendi. Güvenlik nedeniyle yeniden giriş yapın.' : mode === 'EMAIL' ? 'Şifre belirleme e-postasını gönderim sunucusu kabul etti. Kullanıcı gelen ve spam klasörünü kontrol edebilir.' : mode === 'PASSWORD' ? 'Yeni şifre kaydedildi. Kullanıcının önceki oturumları geçersiz kılındı.' : 'İletişim bilgileri kaydedildi.');
   onChanged(result.user); if (!requiresLogin && actor?.id === account.id && mode === 'PROFILE') await refreshProfile();
  } catch(e) {
   if (mounted.current) {
    if (mode === 'EMAIL' && e instanceof ApiError && e.code === 'PASSWORD_EMAIL_REJECTED') requestIds.current.EMAIL = crypto.randomUUID();
    setError(e instanceof Error ? e.message : 'Hesap işlemi tamamlanamadı.');
   }
  }
  finally { saving.current = false; if (mounted.current) { setBusy(false); onBusyChange?.(false); } }
 };
 return <section className="user-account-editor" aria-label="Kullanıcı hesabını düzenle">
  <div className="account-editor-heading"><div><h3>{account.fullName || account.username}</h3><p>@{account.username} · {account.email || 'E-posta tanımlanmamış'}</p></div><button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}><ArrowLeft size={15} /> Geri</button></div>
  {notice && <p role="status" className="account-success">{notice}</p>}
  {loginRequired ? <button className="btn btn-primary" onClick={() => { logout(); window.location.assign('/'); }}>Yeniden Giriş Yap</button> : <>
   {!emailOnly && <div className="account-tabs" aria-label="Hesap işlemleri">{([['PROFILE', 'İletişim Bilgileri', Pencil], ['PASSWORD', 'Yeni Şifre Belirle', KeyRound], ['EMAIL', 'Şifre E-postası', Mail]] as const).map(([id, label, Icon]) => <button key={id} type="button" className={`btn ${mode === id ? 'btn-primary' : 'btn-secondary'}`} disabled={busy} aria-pressed={mode === id} onClick={() => { setMode(id); setActingPassword(''); setNewPassword(''); setConfirmPassword(''); setError(''); setNotice(''); }}><Icon size={15} /> {label}</button>)}</div>}
   {account.restrictionReason && <p className="account-note">{account.restrictionReason}</p>}
   {error && <p role="alert" className="account-error">{error} Girdileriniz korunuyor. Hesap değiştiyse yeniden yükleyin; doğrulanamayan e-posta gönderiminde önce alıcının gelen kutusunu kontrol edin.</p>}
   <form onSubmit={submit}>
    <fieldset disabled={busy || !allowed}>
     {mode === 'PROFILE' && <><p className="account-note">Kullanıcı adı, ad soyad ve iletişim bilgileri ortak hesaba aittir. Değişiklikler hesabın bağlı olduğu tüm firmalarda görünür.</p><div className="account-form-grid">
      <label>Kullanıcı adı<input required maxLength={64} value={profile.username} onChange={e => setProfile({ ...profile, username: e.target.value })} autoComplete="off" spellCheck={false} /></label>
      <label>Ad soyad<input required maxLength={120} value={profile.fullName} onChange={e => setProfile({ ...profile, fullName: e.target.value })} autoComplete="name" /></label>
      <label>E-posta<input required={!!account.email} type="email" maxLength={254} value={profile.email} onChange={e => setProfile({ ...profile, email: e.target.value })} autoComplete="email" /></label>
      <label>Telefon<input type="tel" maxLength={40} value={profile.phone} onChange={e => setProfile({ ...profile, phone: e.target.value })} autoComplete="tel" /></label>
      <label>Departman<input maxLength={80} value={profile.department} onChange={e => setProfile({ ...profile, department: e.target.value })} /></label>
      <label>Şube<input maxLength={80} value={profile.branch} onChange={e => setProfile({ ...profile, branch: e.target.value })} /></label>
     </div></>}
     {mode === 'PASSWORD' && <><p className="account-note">Şifre en az 12 karakter olmalıdır. En fazla 72 UTF-8 baytı kullanılabilir. Boşluklar şifrenin parçasıdır. Kaydedildiğinde önceki oturumlar sonlandırılır.</p><div className="account-form-grid"><label>Yeni şifre<input type="password" required minLength={12} maxLength={72} value={newPassword} onChange={e => setNewPassword(e.target.value)} autoComplete="new-password" /></label><label>Yeni şifre tekrar<input type="password" required minLength={12} maxLength={72} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" /></label></div></>}
     {mode === 'EMAIL' && <div className="account-mail-preview"><h4>Şifre belirleme bağlantısı</h4><p><strong>Alıcı</strong> {account.email || 'E-posta tanımlanmamış'}</p><p>Bağlantı 30 dakika geçerli ve tek kullanımlıktır. Kullanıcı yeni şifresini kendisi belirler.</p><p>Yeni bağlantı oluşturulduğunda önceki bağlantı geçersiz olur.</p></div>}
     <label className="account-acting-password">İşlem için kendi mevcut şifreniz<input type="password" required maxLength={72} value={actingPassword} onChange={e => setActingPassword(e.target.value)} autoComplete="current-password" /></label>
    </fieldset>
    {mode === 'EMAIL' && <p role={readiness.ready ? 'status' : 'note'} className="account-note">{readiness.message}</p>}
    {mode === 'EMAIL' && account.lastMail && <p className="account-note">Son gönderim: {mailLabels[account.lastMail.status]} · {new Date(account.lastMail.updatedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</p>}
    <div className="account-form-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Vazgeç</button><button type="submit" className="btn btn-primary" disabled={busy || !allowed}>{busy ? 'İşleniyor…' : mode === 'PROFILE' ? 'Bilgileri Kaydet' : mode === 'PASSWORD' ? 'Yeni Şifreyi Kaydet' : 'Şifre Bağlantısını E-postala'}</button></div>
   </form>
   {!emailOnly && actor?.id === account.id && <TwoFactorSettings onBusyChange={onBusyChange} />}
   {!emailOnly && actor?.id !== account.id && <div className="account-membership"><button className="btn btn-secondary" onClick={() => setShowMembership(!showMembership)}>{showMembership ? 'Firma Yetkilerini Gizle' : 'Firma Yetkilerini Aç'}</button>{showMembership && <FirmMembershipEditor userId={account.id} initialTenantId={companyId} />}</div>}
  </>}
 </section>;
}

export function UserAccountsPanel({ initialSection = 'accounts' }: { initialSection?: 'accounts' | 'roles' }) {
 const { activeTenant } = useApp();
 const { user, canAccessModule } = useAuth();
 const [section, setSection] = useState(initialSection);
 const canManageRoles = canAccessModule('roles-permissions');
 return <>
  {canManageRoles && <nav className="account-tabs" aria-label="Kullanıcı hesapları bölümleri" style={{ padding: '12px 16px' }}>
   <button type="button" className={`btn ${section === 'accounts' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={section === 'accounts'} onClick={() => setSection('accounts')}>Hesaplar</button>
   <button type="button" className={`btn ${section === 'roles' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={section === 'roles'} onClick={() => setSection('roles')}>Roller ve Yetkiler</button>
  </nav>}
  {section === 'roles' && canManageRoles ? <RolesPermissionsView /> : <UserAccountsContent key={`${activeTenant?.id}:${user?.id}`} />}
 </>;
}
function UserAccountsContent() {
 const [users, setUsers] = useState<UserAccountProfile[]>([]), [readiness, setReadiness] = useState<UserAccountReadiness>({ ready: false, message: 'E-posta yapılandırması kontrol ediliyor.' }), [loading, setLoading] = useState(true), [error, setError] = useState(''), [selected, setSelected] = useState<UserAccountProfile | null>(null), [search, setSearch] = useState('');
 const mounted = useRef(true), generation = useRef(0);
 const load = async () => { const n = ++generation.current; setLoading(true); setError(''); try { const result = await api.getUserAccounts(); if (!mounted.current || n !== generation.current) return; if (!result.success) throw Error('Kullanıcı hesapları alınamadı.'); setUsers(result.users); setReadiness(result.mailReadiness); } catch(e) { if (mounted.current && n === generation.current) { setUsers([]); setError(e instanceof Error ? e.message : 'Kullanıcı hesapları alınamadı.'); } } finally { if (mounted.current && n === generation.current) setLoading(false); } };
 useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; generation.current++; }; }, []);
 return <section className="user-accounts-panel" aria-label="Kullanıcı hesapları" data-testid="user-accounts-panel">
  {selected ? <UserAccountEditor key={selected.id} initial={selected} readiness={readiness} onClose={() => setSelected(null)} onChanged={next => { setUsers(old => old.map(u => u.id === next.id ? next : u)); }} /> : <>
   <header className="account-panel-heading"><div><h2>Kullanıcı Hesapları</h2><p>Aktif firmanın kullanıcı iletişim bilgileri ve şifre yönetimi.</p></div><button className="btn btn-secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={15} /> Yenile</button></header>
   <p className="account-note">{readiness.message}</p>
   {error ? <p role="alert" className="account-error">{error} <button className="btn btn-secondary" onClick={() => void load()}>Tekrar Dene</button></p> : loading ? <p role="status">Kullanıcı hesapları yükleniyor…</p> : <>
    <label className="account-search">Kullanıcı ara<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Ad, kullanıcı adı veya e-posta" /></label>
    <div className="account-table-wrap"><table><thead><tr><th>Kullanıcı</th><th>İletişim</th><th>Durum / gönderim</th><th>İşlem</th></tr></thead><tbody>{users.filter(u => `${u.fullName} ${u.username} ${u.email}`.toLocaleLowerCase('tr-TR').includes(search.toLocaleLowerCase('tr-TR'))).map(u => <tr key={u.id}><td><strong>{u.fullName}</strong><small>@{u.username}</small></td><td>{u.email || 'E-posta tanımlanmamış'}<small>{u.phone || 'Telefon tanımlanmamış'}</small><small>{[u.department, u.branch].filter(Boolean).join(' · ')}</small></td><td>{u.active ? 'Aktif' : 'Pasif'}<small>{u.lastMail ? mailLabels[u.lastMail.status] : 'Gönderim kaydı yok'}</small>{u.restrictionReason && <small>{u.restrictionReason}</small>}</td><td><button className="btn btn-primary btn-sm" onClick={() => setSelected(u)}>Hesabı Aç</button></td></tr>)}</tbody></table></div>
    {!users.length && <p className="account-empty">Bu firmada görüntülenebilir kullanıcı bulunmuyor.</p>}
   </>}
  </>}
 </section>;
}

export function UserAccountDialog({ userId, isOpen, onClose, initialMode = 'PROFILE', companyId, emailOnly = false }: { userId?: string; isOpen: boolean; onClose: () => void; initialMode?: Mode; companyId?: string; emailOnly?: boolean }) {
 const { activeTenant } = useApp(); const { user } = useAuth();
 if (!isOpen) return null;
 return <UserAccountDialogContent key={`${activeTenant?.id}:${user?.id}:${companyId || ''}:${userId || 'me'}:${emailOnly}`} userId={userId} onClose={onClose} initialMode={initialMode} companyId={companyId} emailOnly={emailOnly} />;
}
function RecentLogins() {
 const [logins, setLogins] = useState<Awaited<ReturnType<typeof api.getRecentLogins>>['logins']>();
 const [error, setError] = useState(false);
 const [open, setOpen] = useState(false);
 useEffect(() => {
  if (!open) return;
  let active = true;
  setError(false);
  api.getRecentLogins().then(result => { if (active) setLogins(result.logins); })
    .catch(() => { if (active) setError(true); });
  return () => { active = false; };
 }, [open]);
 return <details onToggle={event => setOpen(event.currentTarget.open)} style={{ marginTop: 16 }}>
  <summary style={{ fontWeight: 600, cursor: 'pointer' }}>Son başarılı girişlerim</summary>
  <p style={{ color: 'var(--text-muted)' }}>Bu firmadaki son 10 başarılı girişiniz gösterilir.</p>
  {error ? <span role="alert">Giriş kayıtları alınamadı. Kapatıp yeniden açın.</span>
    : !logins ? <span>Yükleniyor…</span> : !logins.length ? <span>Giriş kaydı yok.</span>
    : logins.map(row => <div key={row.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', borderTop: '1px solid var(--border-light)', padding: '7px 0' }}>
      <code style={{ overflowWrap: 'anywhere' }}>{row.ipAddress}</code>
      <time dateTime={row.timestamp}>{new Date(row.timestamp).toLocaleString('tr-TR')}</time>
    </div>)}
 </details>;
}

function UserAccountDialogContent({ userId, onClose, initialMode, companyId, emailOnly }: { userId?: string; onClose: () => void; initialMode: Mode; companyId?: string; emailOnly: boolean }) {
 const [account, setAccount] = useState<UserAccountProfile | null>(null), [readiness, setReadiness] = useState<UserAccountReadiness>({ ready: false, message: '' }), [error, setError] = useState('');
 const ref = useRef<HTMLDivElement>(null);
 const [dialogBusy, setDialogBusy] = useState(false);
 useEffect(() => { let cancelled = false; const previous = document.activeElement as HTMLElement | null;
  const load = async () => { try { const result = userId ? await api.getUserAccount(userId, companyId) : await api.getMyUserAccount(); if (cancelled) return; setAccount(result.user); setReadiness(result.mailReadiness); } catch(e) { if (!cancelled) setError(e instanceof Error ? e.message : 'Hesap bilgisi alınamadı.'); } };
  void load(); ref.current?.focus(); return () => { cancelled = true; previous?.focus(); };
 }, [userId, companyId]);
 const title = emailOnly ? 'Şifre Bağlantısı Gönder' : 'Kullanıcı Hesabı';
 return createPortal(<div className="modal-overlay user-account-overlay">
  <div className="modal-dialog user-account-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!dialogBusy) onClose(); } if (e.key === 'Tab') { const all = Array.from(ref.current?.querySelectorAll<HTMLElement>('input:not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled),summary') || []), first = all[0], last = all.at(-1); if (!first) { e.preventDefault(); ref.current?.focus(); } else if (document.activeElement === ref.current || !ref.current?.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); } else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }}>
   <div className="modal-header"><h3>{title}</h3>{!account && <button className="btn btn-secondary" aria-label="Hesap penceresini kapat" onClick={onClose}><X size={18} /></button>}</div>
   <div className="modal-body">
    {error ? <p role="alert" className="account-error">{error}</p> : account ? <UserAccountEditor key={account.id} initial={account} readiness={readiness} initialMode={initialMode} companyId={companyId} emailOnly={emailOnly} onClose={onClose} onChanged={setAccount} onBusyChange={setDialogBusy} /> : <p role="status">Hesap bilgileri yükleniyor…</p>}
    {!userId && !emailOnly && <RecentLogins />}
   </div>
  </div>
 </div>, document.body);
}

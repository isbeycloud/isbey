import { lazy, StrictMode, Suspense, useState } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import './index.css'
import { LandingPage } from './pages/LandingPage'
import { CustomerPublicScreen } from './components/modules/client/CustomerPublicScreen'

const App = lazy(() => import('./App'))
// 2026-12-31 (E7): Paylaşılan müşteri ekranı imzalı bağlantıyla açılır.
const customerScreenToken = window.location.pathname.startsWith('/customer-screen/')
  ? decodeURIComponent(window.location.pathname.slice('/customer-screen/'.length).split('/')[0] || '')
  : '';
const publicLanding = window.location.pathname === '/' && !localStorage.getItem('isbey_token')

function Bootstrap() {
  const [screen, setScreen] = useState<'LANDING' | 'LOGIN' | 'REGISTER' | 'APP'>(publicLanding ? 'LANDING' : 'APP')
  if (customerScreenToken) return <CustomerPublicScreen token={customerScreenToken} />
  if (screen === 'LANDING') return <LandingPage onLoginClick={() => setScreen('LOGIN')} onRegisterClick={() => setScreen('REGISTER')} />
  return <Suspense fallback={<div role="status" style={{ padding: 32, textAlign: 'center' }}>Çalışma alanınız yükleniyor…</div>}><App initialAuthScreen={screen === 'APP' ? 'LANDING' : screen} /></Suspense>
}

// 2026-12-31: PWA — service worker yalnız üretim derlemesinde kaydedilir.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

const root = document.getElementById('root')!
const content = <StrictMode><Bootstrap /></StrictMode>
if (publicLanding && root.hasChildNodes()) hydrateRoot(root, content)
else createRoot(root).render(content)

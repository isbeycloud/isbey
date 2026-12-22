import React, { createContext, useContext, useState, useCallback } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastContextType {
  showToast: (message: string, type?: ToastType) => void;
  addToast: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const showToast = useCallback((message: string, type: ToastType = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    setToasts(prev => {
      // Aynı mesaj zaten görünüyorsa yığmak yerine yenilenir (hata spam'i olmaz).
      const without = prev.filter(t => t.message !== message);
      return [...without, { id, message, type }];
    });

    // 2026-12-22: HATA toast'ı kendiliğinden KAPANMAZ — kullanıcı görene ve
    // kapatana kadar ekranda kalır ("hata mesajları görünmüyor" şikâyeti).
    // Başarı/bilgi toast'ları kısa ömürlüdür; uyarı biraz daha uzun kalır.
    if (type !== 'error') {
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, type === 'warning' ? 7000 : 4000);
    }
  }, []);

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const getIcon = (type: ToastType) => {
    switch (type) {
      case 'success': return <CheckCircle2 size={18} className="toast-icon-success" color="#10b981" />;
      case 'error': return <XCircle size={18} className="toast-icon-error" color="#ef4444" />;
      case 'warning': return <AlertTriangle size={18} className="toast-icon-warning" color="#f59e0b" />;
      case 'info': return <Info size={18} className="toast-icon-info" color="#0ea5e9" />;
    }
  };

  return (
    <ToastContext.Provider value={{ showToast, addToast: showToast }}>
      {children}
      <div className="toast-container" role="region" aria-label="Bildirimler">
        {toasts.map(t => (
          <div
            key={t.id}
            className={`toast-item toast-${t.type}`}
            role={t.type === 'error' ? 'alert' : 'status'}
            aria-live={t.type === 'error' ? 'assertive' : 'polite'}
            style={t.type === 'error' ? {
              borderLeft: '4px solid var(--danger)',
              background: 'var(--bg-surface)',
              boxShadow: '0 10px 30px rgba(220,38,38,0.25)',
              border: '1px solid var(--danger)',
            } : t.type === 'warning' ? { borderLeft: '4px solid var(--warning)' } : undefined}
          >
            {getIcon(t.type)}
            <span style={{ flex: 1, fontSize: '13px', fontWeight: 500, whiteSpace: 'pre-wrap' }}>{t.message}</span>
            <button
              onClick={() => removeToast(t.id)}
              aria-label="Bildirimi kapat"
              title="Kapat"
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px' }}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
};

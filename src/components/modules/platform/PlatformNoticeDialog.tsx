import { useState } from 'react';
import { api } from '../../../services/api';
import type { PlatformNotice } from '../../../types/platformNotices';
import { Modal } from '../../common/Modal';
import './PlatformNotices.css';

export function PlatformNoticeDialog({ notice, close, read }: { notice: PlatformNotice; close: () => void; read: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const dismiss = () => { if (!pending) close(); };
  const mark = async () => {
    setPending(true);
    try { await api.markPlatformNoticeRead(notice.id); read(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Bildirim durumu kaydedilemedi.'); setPending(false); }
  };
  return <Modal isOpen title={notice.title} onClose={dismiss} footer={notice.read
    ? <button className="btn btn-secondary" onClick={close}>Kapat</button>
    : <><button className="btn btn-secondary" onClick={dismiss} disabled={pending}>Daha sonra</button>
      <button className="btn btn-primary" onClick={() => void mark()} disabled={pending}>{pending ? 'Kaydediliyor…' : 'Okudum'}</button></>}>
    <p className="notice-content">{notice.content}</p>
    {error && <p role="alert">{error}</p>}
  </Modal>;
}

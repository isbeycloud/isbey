import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../../services/api';
import type { Waybill } from '../../../types';
import { Modal } from '../../common/Modal';
import { downloadDocumentXml, renderDocumentVisual } from '../../../utils/documentVisual';

export const WaybillViewerModal: React.FC<{ waybill: Pick<Waybill, 'id' | 'waybillNo'> | null; onClose: () => void }> = ({ waybill, onClose }) => {
  const [html, setHtml] = useState('');
  const [xml, setXml] = useState('');
  const [previewNote, setPreviewNote] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const waybillId = waybill?.id;
  useEffect(() => {
    setHtml(''); setXml(''); setError(''); setPreviewNote('');
    if (!waybillId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    api.getErpWaybillVisual(waybillId, signal).then(async response => {
      if (signal.aborted) return;
      setXml(response.xml);
      const rendered = await renderDocumentVisual(response, { signal });
      if (signal.aborted) return;
      setHtml(rendered.html);
      setPreviewNote(response.xmlSource === 'erp' ? 'ERP kaydından önizleme'
        : rendered.source === 'embedded' ? 'Özgün XML ve belgenin gömülü XSLT’si' : 'Özgün XML · Standart XSLT');
    }).catch(err => { if (!signal.aborted) setError(err.message || 'İrsaliye görünümü yüklenemedi.'); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [waybillId, retry]);
  return <Modal isOpen={!!waybill} onClose={onClose} title={`İrsaliye — ${waybill?.waybillNo || ''}`} size="large">
    <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
      <button className="btn btn-secondary" disabled={!xml || loading} onClick={() => downloadDocumentXml(xml, waybill!.waybillNo)}>UBL XML</button>
      <button className="btn btn-secondary" disabled={!html || loading} onClick={() => frame.current?.contentWindow?.print()}>Yazdır</button>
    </div>
    {previewNote && <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>{previewNote}</p>}
    {loading ? <p role="status">İrsaliye XSLT ile hazırlanıyor...</p> : error ? <div role="alert"><p>{error}</p>
      <button className="btn btn-secondary" onClick={() => setRetry(value => value + 1)}>Yeniden dene</button></div>
      : html ? <iframe ref={frame} title="İrsaliye XSLT Önizleme" srcDoc={html} sandbox="allow-same-origin allow-modals"
        style={{ width: '100%', height: '70vh', border: 0, background: 'var(--bg-surface)' }} /> : null}
  </Modal>;
};

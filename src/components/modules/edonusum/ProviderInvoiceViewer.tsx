import { useEffect, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import type { ElectronicDocumentSection, HizliProviderDocumentRow } from '../../../data/hizliBilisimNavigation';
import { api, type DocumentVisualResponse } from '../../../services/api';
import { downloadDocumentFile, downloadDocumentXml, renderDocumentVisual } from '../../../utils/documentVisual';
import { Modal } from '../../common/Modal';

export function ProviderInvoiceViewer({ section, row, onClose }: {
  section: ElectronicDocumentSection;
  row: HizliProviderDocumentRow;
  onClose: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [visual, setVisual] = useState<DocumentVisualResponse>();
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  const title = visual?.documentNumber || row.number || row.uuid;

  useEffect(() => {
    const controller = new AbortController();
    setVisual(undefined);
    setHtml('');
    setError('');
    setReady(false);
    void api.getHizliProviderInvoiceVisual(section, row.uuid, controller.signal).then(async response => {
      if (controller.signal.aborted) return;
      setVisual(response);
      const rendered = await renderDocumentVisual(response, { signal: controller.signal });
      if (!controller.signal.aborted) setHtml(rendered.html);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Fatura görüntülenemedi.');
    });
    return () => controller.abort();
  }, [section, row.uuid, retry]);

  return <Modal isOpen size="full" title={`Fatura ${title}`} onClose={onClose} footer={<>
    <button type="button" className="btn btn-secondary" disabled={!visual} onClick={() => visual && downloadDocumentXml(visual.xml, title)}><Download size={15} /> XML İndir</button>
    <button type="button" className="btn btn-secondary" disabled={!html} onClick={() => downloadDocumentFile(html, title, 'html')}>Görünümü İndir</button>
    <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} /> Yazdır</button>
  </>}>
    {error ? <div role="alert">{error} <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetry(value => value + 1)}>Tekrar dene</button></div>
      : html ? <iframe ref={frame} title={`Fatura görünümü ${title}`} srcDoc={html} sandbox="allow-same-origin allow-modals"
        onLoad={() => setReady(true)} style={{ width: '100%', height: 'min(70vh, 900px)', border: '1px solid var(--border-color)' }} />
      : <p role="status">Faturanın özgün XML dosyası alınıyor…</p>}
  </Modal>;
}

import { useEffect, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { electronicDocumentSections, type ElectronicDocumentSection, type HizliProviderDocumentRow } from '../../../data/hizliBilisimNavigation';
import { api, type DocumentVisualResponse } from '../../../services/api';
import type { ParsedUblDocument, ParsedUblParty } from '../../../types';
import { downloadDocumentFile, downloadDocumentXml, renderDocumentVisual } from '../../../utils/documentVisual';
import { Modal } from '../../common/Modal';

const tabs = { xslt: 'XSLT Görünümü', detail: 'Belge Detayı', xml: 'Özgün XML' } as const;
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 8 });

export function ProviderDocumentViewer({ section, row, onClose, onDocumentLoad }: {
  section: ElectronicDocumentSection;
  row: HizliProviderDocumentRow;
  onClose: () => void;
  onDocumentLoad?: (document: ParsedUblDocument) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [visual, setVisual] = useState<DocumentVisualResponse>();
  const [rendered, setRendered] = useState<Awaited<ReturnType<typeof renderDocumentVisual>>>();
  const [tab, setTab] = useState<keyof typeof tabs>('xslt');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  const title = visual?.documentNumber || row.number || row.uuid;
  const documentType = electronicDocumentSections[section].type === 'DESPATCH' ? 'İrsaliye' : 'Fatura';

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setVisual(undefined);
    setRendered(undefined);
    setError('');
    setReady(false);
    void api.getHizliProviderDocumentVisual(section, row.uuid, signal).then(async response => {
      if (signal.aborted) return;
      setVisual(response);
      if (response.document) onDocumentLoad?.(response.document);
      const result = await renderDocumentVisual(response, { signal });
      if (!signal.aborted) setRendered(result);
    }).catch(reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Belge görüntülenemedi.');
    });
    return () => controller.abort();
  }, [section, row.uuid, retry, onDocumentLoad]);

  return <Modal isOpen size="full" title={`${documentType} ${title}`} onClose={onClose} footer={<>
    <button type="button" className="btn btn-secondary" disabled={!visual} onClick={() => visual && downloadDocumentXml(visual.xml, title)}><Download size={15} /> XML İndir</button>
    <button type="button" className="btn btn-secondary" disabled={!rendered} onClick={() => rendered && downloadDocumentFile(rendered.html, title, 'html')}>Görünümü İndir</button>
    {tab === 'xslt' && <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} /> Yazdır</button>}
  </>}>
    <div className="provider-viewer">
      <nav className="provider-viewer-tabs" aria-label="Belge görünümü">
        {Object.entries(tabs).map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
          className={`btn btn-sm ${tab === key ? 'btn-primary' : 'btn-secondary'}`}
          disabled={key !== 'xslt' && !visual} onClick={() => { if (key !== tab) setReady(false); setTab(key as keyof typeof tabs); }}>{label}</button>)}
      </nav>
      {tab === 'xslt' && (error ? <div role="alert" className="provider-empty">{error} <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetry(value => value + 1)}>Tekrar dene</button></div>
        : rendered ? <>
          <div className="provider-visual-source">
            <span className="badge badge-info">{rendered.source === 'embedded' ? 'Belgenin özgün XSLT’si' : 'Standart XSLT'}</span>
            <span>{visual?.xmlSource === 'archive' ? 'ERP arşivindeki özgün XML' : 'Entegratördeki özgün XML'}</span>
          </div>
          <iframe ref={frame} title={`${documentType} görünümü ${title}`} srcDoc={rendered.html} sandbox="allow-same-origin allow-modals" onLoad={() => setReady(true)} />
        </> : <p role="status" className="provider-empty">{visual ? 'Belge XSLT ile hazırlanıyor…' : 'Belgenin özgün XML dosyası alınıyor…'}</p>)}
      {tab === 'detail' && <ProviderDocumentDetails document={visual?.document} row={row} />}
      {tab === 'xml' && <pre className="provider-raw-xml">{visual?.xml}</pre>}
    </div>
  </Modal>;
}

function PartyDetails({ heading, party }: { heading: string; party: ParsedUblParty }) {
  const address = [party.street, [party.district, party.city].filter(Boolean).join(' / '), party.postalZone].filter(Boolean).join(' · ');
  return <section className="provider-detail-card">
    <h4>{heading}</h4>
    <strong>{party.title || '—'}</strong>
    {party.taxNumber && <span>{party.scheme || 'VKN/TCKN'} {party.taxNumber}</span>}
    {party.taxOffice && <span>Vergi dairesi {party.taxOffice}</span>}
    {address && <span>{address}</span>}
  </section>;
}

function ProviderDocumentDetails({ document, row }: { document?: ParsedUblDocument; row: HizliProviderDocumentRow }) {
  const invoice = document?.kind === 'INVOICE';
  const fields = [
    ['Belge numarası', document?.documentNo || row.number], ['ETTN', document?.uuid || row.uuid],
    ['Düzenleme tarihi', [document?.issueDate || row.date.slice(0, 10), document?.issueTime].filter(Boolean).join(' ')],
    ['Senaryo', document?.profile || row.profile], ['Belge türü', document?.typeCode],
    ...(invoice && document?.monetaryTotals?.payableAmount != null
      ? [['Ödenecek tutar', `${number.format(document.monetaryTotals.payableAmount)} ${document.currency}`]] : []),
  ];
  return <div className="provider-document-details">
    <dl className="provider-detail-facts">{fields.filter(([, value]) => value).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {document && <>
      <div className="provider-parties"><PartyDetails heading="Gönderici" party={document.supplier} /><PartyDetails heading="Alıcı" party={document.customer} /></div>
      <h4>Belge kalemleri · {document.lines.length}</h4>
      {document.lines.length ? <div className="e-service-table-wrap"><table className="e-service-table provider-line-table">
        <thead><tr><th scope="col">Sıra</th><th scope="col">Ürün kodu</th><th scope="col">Ürün / hizmet</th><th scope="col">Miktar</th><th scope="col">Birim</th>
          {invoice && <><th scope="col">Birim fiyat</th><th scope="col">Satır tutarı</th></>}</tr></thead>
        <tbody>{document.lines.map((line, index) => <tr key={index}>
          <td>{line.lineNo || index + 1}</td><td>{line.sellerProductCode || line.buyerProductCode || '—'}</td><td>{line.name || '—'}</td>
          <td>{number.format(line.quantity)}</td><td>{line.unitName || line.unitCode || '—'}</td>
          {invoice && <><td>{number.format(line.unitPrice)} {document.currency}</td><td>{number.format(line.lineTotal)} {document.currency}</td></>}
        </tr>)}</tbody>
      </table></div> : <p>Belgede okunabilen kalem bulunamadı.</p>}
    </>}
  </div>;
}

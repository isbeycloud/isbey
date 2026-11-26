import type { DocumentVisualResponse, PreviewResponse } from '../services/api';
import { transformXmlWithXslt } from './xsltTransform';
import qrcode from 'qrcode-generator';

qrcode.stringToBytes = value => Array.from(new TextEncoder().encode(value));

type DocumentVisualOptions = { draftInvoice?: boolean; signal?: AbortSignal };
type RenderedDocument = { html: string; source: DocumentVisualResponse['templateSource']; warning?: string };

/** UBL çıktısı XSLT ile üretilir; tarayıcı motoru yoksa ayrı bir iş parçacığı kullanılır. */
export async function renderDocumentVisual(response: DocumentVisualResponse, options: DocumentVisualOptions = {}): Promise<RenderedDocument> {
  const convert = async (xslt: string) => (await transformXmlWithXslt(response.xml, xslt, options.signal)).html;
  let source = response.templateSource;
  let warning = response.templateWarning;
  let html = await convert(response.xslt);
  if (!html && response.standardXslt) {
    html = await convert(response.standardXslt);
    source = 'standard';
    warning = 'Belgenin XSLT tasarımı çalıştırılamadı. Standart XSLT görünümü gösteriliyor.';
  }
  if (!html) throw new Error('Belge XSLT ile görüntülenemedi. XML dosyasını indirebilirsiniz.');
  return { html: sanitizeDocumentVisual(html, warning, options), source, warning };
}

export async function renderTemplatePreview(response: PreviewResponse, signal?: AbortSignal): Promise<string> {
  if (response.success && response.xml && response.xslt) {
    const transformed = await transformXmlWithXslt(response.xml, response.xslt, signal);
    if (!transformed.ok) throw new Error(transformed.error);
    return sanitizeDocumentVisual(transformed.html, undefined, { templatePreview: true });
  }
  if (response.success && response.renderedBy === 'fallback' && response.html) {
    return sanitizeDocumentVisual(response.html, 'Örnek belge görünümü', { templatePreview: true });
  }
  throw new Error('Önizleme oluşturulamadı.');
}

function sanitizeDocumentVisual(html: string, warning: string | undefined, options: { draftInvoice?: boolean; templatePreview?: boolean }): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  if (warning) {
    const notice = document.createElement('p');
    notice.textContent = warning;
    notice.style.cssText = 'padding:8px 12px;background:#fff5d8;color:#483300;font:13px Arial,sans-serif';
    document.body.prepend(notice);
  }
  // Şablonun QR verisini işler; şablondaki JavaScript hiçbir zaman çalıştırılmaz.
  const qrValue = document.getElementById('qrvalue')?.textContent?.trim();
  const qrTarget = document.getElementById('qrcode');
  const existingQr = document.getElementById('qrkod');
  if (qrValue && new TextEncoder().encode(qrValue).length <= 1000 && qrTarget && !existingQr?.getAttribute('src')?.startsWith('data:image/')) {
    const qr = qrcode(0, 'H');
    qr.addData(qrValue, 'Byte');
    qr.make();
    const image = document.createElement('img');
    image.alt = 'Fatura karekodu'; image.width = 180; image.height = 180;
    image.src = qr.createDataURL(2, 0);
    qrTarget.replaceChildren(image);
    existingQr?.remove();
  }
  document.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv], link').forEach(node => node.remove());
  document.querySelectorAll('*').forEach(node => {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name) || attr.name === 'srcdoc') node.removeAttribute(attr.name);
    }
  });
  if (options.draftInvoice) {
    let supplier = document.querySelector<HTMLElement>('[data-document-party="supplier"], #supplierPartyTable') ||
      document.getElementById('company_logo')?.closest('td')?.querySelector<HTMLElement>('table');
    if (supplier) {
      if (supplier.tagName === 'TABLE') {
        const wrapper = document.createElement('div');
        wrapper.style.width = supplier.style.width || '100%';
        supplier.before(wrapper);
        wrapper.appendChild(supplier);
        supplier = wrapper;
      }
      supplier.dataset.documentParty = 'supplier';
      supplier.style.position = 'relative';
      const stamp = document.createElement('div');
      stamp.dataset.invoiceDraftStamp = 'true';
      stamp.textContent = 'TASLAKTIR';
      stamp.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(-12deg);color:#dc2626;font:800 32px Arial,sans-serif;letter-spacing:2px;opacity:0.8;white-space:nowrap;pointer-events:none;z-index:2;print-color-adjust:exact;-webkit-print-color-adjust:exact';
      supplier.appendChild(stamp);
    }
  }
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  const images = options.templatePreview ? "'self' https: data: blob:" : 'data: blob:';
  policy.content = `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'`;
  document.head.prepend(policy);
  return '<!DOCTYPE html>' + document.documentElement.outerHTML;
}

export function downloadDocumentFile(content: string, name: string, format: 'xml' | 'html') {
  const type = format === 'xml' ? 'application/xml;charset=utf-8' : 'text/html;charset=utf-8';
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDocumentXml(xml: string, name: string) {
  downloadDocumentFile(xml, name, 'xml');
}

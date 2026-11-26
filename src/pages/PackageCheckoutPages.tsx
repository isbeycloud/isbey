import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, Download, FileText, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { checkoutDocumentLinks } from '../data/checkoutDocumentLinks';
import { api } from '../services/api';
import type { CheckoutDocument, PackageCheckoutPreview, PackageCheckoutResult } from '../types/packageCheckout';
import './PackageCheckoutPages.css';

const tl = (amount: number) => amount.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
const period = (cycle: 'monthly' | 'yearly') => cycle === 'yearly' ? 'Yıllık' : 'Aylık';

function DocumentSections({ document }: { document: CheckoutDocument }) {
  return <div className="pc-document">{document.sections.map(section => <section key={section.title}>
    <h3>{section.title}</h3>
    {section.lines.map((line, index) => <p key={index}>{line}</p>)}
  </section>)}</div>;
}

function downloadDocument(documentData: CheckoutDocument, order?: PackageCheckoutResult) {
  const headings = order ? [`Sipariş ${order.id}`, `Onay tarihi ${new Date(order.acceptedAt).toLocaleString('tr-TR')}`, 'Banka test işlemi'] : [];
  const content = [documentData.title, ...headings, '', ...documentData.sections.flatMap(section => [section.title, ...section.lines, ''])].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${documentData.slug}${order ? '-' + order.id : ''}.txt`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Documents({ documents, order }: { documents: CheckoutDocument[]; order?: PackageCheckoutResult }) {
  return <div className="pc-document-list">{documents.map(doc => <details key={doc.slug}>
    <summary><FileText size={16} aria-hidden="true" /> {doc.title}</summary>
    <DocumentSections document={doc} />
    <button type="button" className="btn btn-secondary" onClick={() => downloadDocument(doc, order)}><Download size={15} /> Metni indir</button>
  </details>)}</div>;
}

function PaymentLayout({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    const previous = document.title;
    document.title = title + ' | İŞBEY CLOUD';
    return () => { document.title = previous; };
  }, [title]);
  return <div className="pc-page">
    <header className="pc-page-header">
      <a href="/" aria-label="İŞBEY CLOUD ana sayfa"><BrandLogo width={132} /></a>
      <a href="/" className="pc-home-link"><ArrowLeft size={16} /> Ana sayfa</a>
    </header>
    <main className="pc-card">
      <h1>{title}</h1>
      {children}
    </main>
    <nav className="pc-footer" aria-label="Ödeme belgeleri">{checkoutDocumentLinks.map(link =>
      <a key={link.slug} href={'/' + link.slug}>{link.label}</a>)}</nav>
  </div>;
}

export function PublicCheckoutDocumentPage({ slug }: { slug: string }) {
  const [document, setDocument] = useState<CheckoutDocument>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/package-checkout/documents', { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<{ documents: CheckoutDocument[] }>;
      }).then(data => {
        const match = data.documents.find(item => item.slug === slug);
        if (!match) throw new Error();
        setDocument(match);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [slug]);
  return <PaymentLayout title={document?.title || checkoutDocumentLinks.find(link => link.slug === slug)!.label}>
    {document ? <><DocumentSections document={document} />
      <button type="button" className="btn btn-secondary" onClick={() => downloadDocument(document)}><Download size={15} /> Metni indir</button></>
      : <p role={failed ? 'alert' : 'status'}>{failed ? 'Belge yüklenemedi. Sayfayı yenileyip tekrar deneyin.' : 'Belge yükleniyor…'}</p>}
  </PaymentLayout>;
}

export function PackageCheckoutDetails({ preview, reload }: { preview: PackageCheckoutPreview; reload?: () => void }) {
  const [preInfoConfirmed, setPreInfoConfirmed] = useState(false);
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pay = async () => {
    const { quote } = preview;
    if (!quote || busy || !preInfoConfirmed || !agreementAccepted) return;
    setBusy(true);
    setError('');
    try {
      const response = await api.startPackageCheckout({
        planId: preview.planId, billingCycle: preview.billingCycle,
        quoteId: quote.id, expiresAt: quote.expiresAt, signature: quote.signature, preInfoConfirmed, agreementAccepted,
      });
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = response.url;
      form.hidden = true;
      for (const [name, value] of Object.entries(response.fields)) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
      window.setTimeout(() => {
        form.remove();
        setBusy(false);
        setError('Banka sayfası açılmadıysa tekrar deneyin.');
      }, 8000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Banka ekranı açılamadı.');
      setBusy(false);
    }
  };
  return <div className="pc-checkout">
    <div className="pc-total">
      <div><h3>{preview.planName}</h3><span>{period(preview.billingCycle)} kullanım · Peşin ödeme</span></div>
      <div><span>{preview.priceFinalized ? 'Vergiler dahil toplam' : 'Katalog bedeli'}</span><strong>{tl(preview.catalogAmount)}</strong></div>
    </div>
    <p role="status">{preview.message}</p>
    <Documents documents={preview.documents} />
    {preview.checkoutAvailable && <fieldset className="pc-acceptance" disabled={busy}>
      <legend>Ödeme onayı</legend>
      <label><input type="checkbox" checked={preInfoConfirmed} onChange={event => setPreInfoConfirmed(event.target.checked)} /> Ön Bilgilendirme Formu’nu okudum.</label>
      <label><input type="checkbox" checked={agreementAccepted} onChange={event => setAgreementAccepted(event.target.checked)} /> Mesafeli Satış Sözleşmesi’ni kabul ediyorum.</label>
    </fieldset>}
    <p className="pc-bank-note" role={preview.checkoutAvailable ? undefined : 'status'}><ShieldCheck size={18} />
      {preview.checkoutAvailable ? 'Kart bilgileri Garanti BBVA’nın test ekranında girilir.' : 'Garanti BBVA banka testleri bekleniyor. Kart bilgisi alınmıyor.'}
    </p>
    {error && <p role="alert" className="pc-error">{error}</p>}
    <div className="pc-actions">
      <button type="button" className="btn btn-primary"
        disabled={!preview.checkoutAvailable || busy || !preInfoConfirmed || !agreementAccepted} onClick={() => void pay()}>
        {busy ? 'Bankaya yönlendiriliyor…' : preview.checkoutAvailable ? `${tl(preview.catalogAmount)} test ödemesini başlat` : 'Garanti BBVA ile Öde — Yakında'}
      </button>
      {error && reload && <button type="button" className="btn btn-secondary" onClick={reload}>Teklifi yenile</button>}
    </div>
  </div>;
}

export function PackageCheckoutPage() {
  const [preview, setPreview] = useState<PackageCheckoutPreview>();
  const [error, setError] = useState('');
  const load = async () => {
    setPreview(undefined);
    setError('');
    const params = new URLSearchParams(window.location.search);
    const planId = params.get('paket');
    const billingCycle = params.get('donem');
    if (!planId || (billingCycle !== 'monthly' && billingCycle !== 'yearly')) {
      setError('Ödeme sayfasını Faturalandırma bölümünden paket ve dönem seçerek açın.');
      return;
    }
    try { setPreview((await api.previewPackageCheckout({ planId, billingCycle })).preview); }
    catch (err) { setError(err instanceof Error ? err.message : 'Ödeme bilgileri alınamadı.'); }
  };
  useEffect(() => { void load(); }, []);
  return <PaymentLayout title="Paket ödemesi">
    {preview ? <PackageCheckoutDetails preview={preview} reload={() => void load()} />
      : <p role={error ? 'alert' : 'status'}>{error || 'Ödeme bilgileri yükleniyor…'}</p>}
  </PaymentLayout>;
}

export function PackageCheckoutResultPage() {
  const id = new URLSearchParams(window.location.search).get('siparis') || '';
  const [order, setOrder] = useState<PackageCheckoutResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async (reconcile = false) => {
    if (!/^B360[a-f0-9]{32}$/.test(id)) { setError('Banka dönüşünde doğrulanabilir bir sipariş numarası alınamadı.'); return; }
    setBusy(true);
    setError('');
    try {
      const response = await (reconcile ? api.reconcilePackageCheckoutOrder(id) : api.getPackageCheckoutOrder(id));
      setOrder(response.order);
    } catch (err) { setError(err instanceof Error ? err.message : 'Ödeme sonucu alınamadı.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void load(); }, [id]);
  return <PaymentLayout title="Ödeme sonucu">
    {error && <p role="alert" className="pc-error">{error}</p>}
    {!order && !error && <p role="status">Ödeme durumu yükleniyor…</p>}
    {order && <>
      <p className="pc-order-id">Sipariş {order.id}</p>
      <div className="pc-total"><div><h3>{order.planName}</h3><span>{period(order.billingCycle)} kullanım</span></div><div><span>Test tutarı</span><strong>{tl(order.amountMinor / 100)}</strong></div></div>
      <p role="status">{order.status === 'TEST_VERIFIED' ? 'Garanti BBVA test işlemi doğrulandı. Gerçek tahsilat yapılmadı.'
        : order.status === 'VERIFYING' ? 'Banka bildirimi alındı. Sipariş sorgusunun sonucu henüz doğrulanamadı.'
        : 'Banka onayı alınamadı. İşlem tamamlanmamış veya banka tarafından reddedilmiş olabilir.'}</p>
      {order.status !== 'TEST_VERIFIED' && <button type="button" className="btn btn-secondary" disabled={busy}
        onClick={() => void load(order.status === 'VERIFYING')}>{busy ? 'Kontrol ediliyor…' : 'Durumu yenile'}</button>}
      <Documents documents={order.documents} order={order} />
    </>}
  </PaymentLayout>;
}

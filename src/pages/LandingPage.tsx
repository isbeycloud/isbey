import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpenCheck, Check, ChevronDown, FileText, Landmark, Menu, Package, ShieldCheck, Users, X, BarChart3, Cloud, Phone, Boxes, Factory, Handshake, Play } from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { checkoutDocumentLinks } from '../data/checkoutDocumentLinks';
import { marketing, marketingAccountingBenefits, marketingCampaign, marketingFaqs, marketingFeatures, marketingPromoVideo, marketingScreens, marketingUseCases, marketingTrust } from '../data/marketingContent';
import { LandingPromoSlider } from './LandingPromoSlider';
import { LandingNeedsGuide } from './LandingNeedsGuide';
import './LandingPage.css';

interface LandingPageProps { onLoginClick: () => void; onRegisterClick: () => void }
const icons = [Users, FileText, Package, Landmark, Cloud, BarChart3, Boxes, Factory, Handshake];
const solutionGroups = [
  { title: 'Ön muhasebe', text: 'Günlük ticari işlerinizi takip etmek için.', items: ['Cari hesap ve alacak / borç takibi', 'Alış, satış ve ürün kayıtları', 'Kasa, banka ve dönem raporları'] },
  { title: 'e-Dönüşüm', text: 'Firmanızın e-belge süreçlerini yönetmek için.', items: ['e-Fatura ve e-Arşiv işlemleri', 'Gelen ve giden belge takibi', 'Firmaya özel entegratör bağlantısı'] },
  { title: 'Birlikte kullanım', text: 'İhtiyacınız olan hizmetleri bir araya getirmek için.', items: ['Etkin paketlerin birleşik kapsamı', 'Kapsama göre sadeleşen menüler', 'Kullanıcılara göre erişim yetkileri'] },
];

export const LandingPage = ({ onLoginClick, onRegisterClick }: LandingPageProps) => {
  const [mobileMenu, setMobileMenu] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileMenu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMobileMenu(false); menuToggle.current?.focus(); }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [mobileMenu]);
  useEffect(() => {
    const elements = [document.documentElement, document.body, document.getElementById('root')].filter(Boolean) as HTMLElement[];
    const previous = elements.map(element => ({ element, overflow: element.style.overflow, height: element.style.height }));
    elements.forEach(element => { element.style.overflow = 'visible'; element.style.height = 'auto'; });
    document.body.classList.add('marketing-visible');
    return () => { previous.forEach(({ element, overflow, height }) => { element.style.overflow = overflow; element.style.height = height; }); document.body.classList.remove('marketing-visible'); };
  }, []);

  return <div className="landing-page">
    <a className="lp-skip" href="#icerik">İçeriğe geç</a>
    <header className="lp-header">
      <div className="lp-container lp-nav">
        <a href="#" aria-label="İŞBEY CLOUD ana sayfa"><BrandLogo width={205} /></a>
        <nav id="landing-navigation" className={`lp-links ${mobileMenu ? 'lp-links-open' : ''}`} aria-label="Tanıtım menüsü">
          {[['#ozellikler', 'Özellikler'], ['#ekranlar', 'Ekranlar'], ['#muhasebe-onemi', 'Muhasebe'], ['#nasil-calisir', 'Nasıl çalışır?'], ['#paketler', 'Çözümler'], ['#sss', 'Sık sorulanlar'], ['#destek', 'İletişim']].map(([href, label]) => <a key={href} href={href} onClick={() => setMobileMenu(false)}>{label}</a>)}
        </nav>
        <div className="lp-nav-actions"><button className="lp-login" type="button" onClick={onLoginClick}>Giriş Yap <ArrowRight size={15} /></button><button className="lp-button lp-button-primary lp-header-trial" type="button" onClick={onRegisterClick}>Ücretsiz Başla</button><button ref={menuToggle} className="lp-menu-toggle" type="button" aria-controls="landing-navigation" aria-label={mobileMenu ? 'Menüyü kapat' : 'Menüyü aç'} aria-expanded={mobileMenu} onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X size={22} /> : <Menu size={22} />}</button></div>
      </div>
    </header>
    <main id="icerik">
      <div className="lp-hero-shell"><section className="lp-container lp-hero" aria-labelledby="lp-title">
        <div className="lp-hero-copy"><p className="lp-eyebrow"><span /> BULUT ÖN MUHASEBE PROGRAMI</p>
          <h1 id="lp-title">Ön muhasebe ve<br /><em>e-Fatura</em> bir arada.</h1>
          <p className="lp-lead">Alacaklarınızı görün, stoklarınızı takip edin, faturalarınızı yönetin. Cari, kasa ve banka kayıtlarınız aynı çalışma alanında olsun.</p>
          <div className="lp-hero-actions"><button type="button" className="lp-button lp-button-primary" onClick={onRegisterClick}>Ücretsiz Dene <ArrowRight size={18} /></button><a className="lp-text-link" href="#nasil-calisir">Nasıl çalıştığını görün <ChevronDown size={16} /></a></div>
          <ul className="lp-assurances"><li><Check size={15} />14 gün ücretsiz deneme</li><li><Check size={15} />Kayıtta ödeme alınmaz</li><li><Check size={15} />Tarayıcıdan erişim</li></ul><a className="lp-text-link lp-hero-campaign" href="#efatura-kampanyasi">e-Fatura geçiş kampanyası: {marketingCampaign.credits.toLocaleString('tr-TR')} kontör · {marketingCampaign.price.toLocaleString('tr-TR')} TL <ArrowRight size={16} /></a>
        </div>
        <div className="lp-hero-visual"><div className="lp-visual-label"><span>GERÇEK ÜRÜN EKRANI</span><span>DAHA NET BİR BAKIŞ ↘</span></div>
          <figure className="lp-hero-screen">
            <img src="/ekranlar/ana-sayfa.webp" alt="İŞBEY CLOUD ana sayfa genel bakış ekranı: geciken alacaklar, gelir ve gider özeti" width={1440} height={900} loading="eager" fetchPriority="high" decoding="async" />
            <figcaption>Gerçek ürün ekranı · Örnek veriler</figcaption>
          </figure>
          <div className="lp-visual-foot"><ShieldCheck size={16} /> Yalnızca paketinize ve yetkilerinize uygun iş menüleri.</div></div>
      </section></div>
      <div className="lp-fit-strip"><div className="lp-container"><p>Günlük ticari işler için tek bir merkez.</p><div><a href="#kullanim-ticaret">Perakende ve toptan ticaret</a><i /><a href="#kullanim-hizmet">Hizmet işletmeleri</a><i /><a href="#kullanim-ekip">Firma yöneticileri</a></div></div></div>
      <section id="efatura-kampanyasi" className="lp-container lp-campaign" aria-labelledby="campaign-title">
        <div className="lp-campaign-card"><div><p className="lp-eyebrow">E-DÖNÜŞÜME ADIM ATIN</p><h2 id="campaign-title">{marketingCampaign.title}</h2><p className="lp-campaign-services">{marketingCampaign.services}</p><p>e-Fatura ve e-Arşiv için <strong>{marketingCampaign.credits.toLocaleString('tr-TR')} kontör</strong> ile başlayın.</p><p className="lp-campaign-note">Başvuru, hizmet etkinleştirme ve firma bağlantısı ayrıca tamamlanır. Kapsam ve başvuru bilgileri için bizimle görüşün.</p></div><div className="lp-campaign-offer"><span>KAMPANYA FİYATI</span><p className="lp-campaign-price">{marketingCampaign.price.toLocaleString('tr-TR')} <span>₺</span></p><p>{marketingCampaign.credits.toLocaleString('tr-TR')} kontör · {marketingCampaign.services}</p><a className="lp-button lp-button-primary" href={`tel:${marketing.phone}`}>Kampanya hakkında bilgi alın <Phone size={17} /></a><small>{marketing.phoneDisplay} · {marketing.contactName}</small></div></div>
      </section>
      <LandingNeedsGuide onRegisterClick={onRegisterClick} />
      <section id="ozellikler" className="lp-container lp-section" aria-labelledby="features-title">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">GÜNLÜK İŞİNİZİN İÇİNDE</p><h2 id="features-title">Birbirinden kopuk kayıtlar yerine,<br />birlikte çalışan süreçler.</h2></div><p>İŞBEY CLOUD; ürün, müşteri ve finans kayıtlarınızı aynı yerde takip etmenize yardımcı olur. Kullanabileceğiniz hizmetler etkin paketinize göre belirlenir.</p></div>
        <div className="lp-features">{marketingFeatures.map((feature, index) => { const Icon = icons[index]; return <article id={`cozum-${feature.id}`} key={feature.id}><div className="lp-feature-top"><Icon size={23} /><span>0{index + 1}</span></div><h3>{feature.title}</h3><p>{feature.description}</p><small>{feature.detail}</small></article>; })}</div>
      </section>
      <section id="isletmenize-gore" className="lp-audiences" aria-labelledby="audiences-title"><div className="lp-container">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">SİZİN GÜNLÜK İŞİNİZ</p><h2 id="audiences-title">İşletmenize uygun bir başlangıç.</h2></div><p>Ürün listesinden önce günlük ihtiyacınıza bakın. Kullanım senaryonuzdan ilgili özelliklere geçin.</p></div>
        <div className="lp-audience-grid">{marketingUseCases.map((item, index) => <article id={`kullanim-${item.id}`} key={item.id}><span className="lp-solution-index">0{index + 1} / KULLANIM</span><h3>{item.title}</h3><p>{item.description}</p><ul>{item.items.map(text => <li key={text}><Check size={15} />{text}</li>)}</ul><a href={item.href}>{item.action}<ArrowRight size={16} /></a></article>)}</div>
      </div></section>
      <section id="ekranlar" className="lp-container lp-section" aria-labelledby="screens-title">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">GERÇEK EKRANLAR</p><h2 id="screens-title">Temsili değil, ürünün kendisi.</h2></div><p>Ana sayfadan cari hesaplara, satış faturalarından stok ve raporlara — aşağıdaki görüntüler İŞBEY CLOUD arayüzünden alınmıştır. Kayıtlar tanıtım amaçlı örnek verilerdir.</p></div>
        <div className="lp-screen-grid">{marketingScreens.slice(1).map(screen => <figure key={screen.id} className="lp-screen-card">
          <img src={screen.image} alt={screen.alt} width={1440} height={900} loading="lazy" decoding="async" />
          <figcaption><h3>{screen.title}</h3><p>{screen.caption}</p></figcaption>
        </figure>)}</div>
        <div className="lp-video-wrap">
          <div><p className="lp-eyebrow"><Play size={14} /> KISA TANITIM TURU</p><h3 id="video-title">24 saniyede çalışma alanı turu</h3><p>{marketingPromoVideo.description} Video sessizdir; ekranlardaki işlemler gerçek arayüzde gezinerek gösterilir.</p></div>
          <video controls preload="none" poster={marketingPromoVideo.poster} aria-labelledby="video-title" playsInline>
            <source src={marketingPromoVideo.url} type="video/mp4" />
            Tarayıcınız video oynatmayı desteklemiyor. Ekran görüntüleri yukarıdadır.
          </video>
        </div>
      </section>
      <section id="muhasebe-onemi" className="lp-audiences" aria-labelledby="accounting-title"><div className="lp-container">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">NEDEN DÜZENLİ KAYIT?</p><h2 id="accounting-title">Ön muhasebe, işletmenin hafızasıdır.</h2></div><p>Ön muhasebe; alacak ve borçlarınızı, stoklarınızı, faturalarınızı ve nakit hareketlerinizi günlük düzende tutar. Kararlar tahminle değil, kayıtla verilir.</p></div>
        <div className="lp-audience-grid">{marketingAccountingBenefits.map((item, index) => <article key={item.title}><span className="lp-solution-index">0{index + 1} / NEDEN ÖNEMLİ?</span><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
        <p className="lp-import-note"><BookOpenCheck size={16} /> Düzenli ön muhasebe; vergi dönemlerinde, kredi ve tedarikçi görüşmelerinde ve ay kapanışında size zaman ve güven kazandırır.</p>
      </div></section>
      <section id="nasil-calisir" className="lp-workflow" aria-labelledby="workflow-title"><div className="lp-container lp-workflow-grid">
        <div><p className="lp-eyebrow">BAŞLAMAK İÇİN</p><h2 id="workflow-title">İşinize uygun kapsam.<br />Size ait bir çalışma alanı.</h2><p>Hesabınızı oluşturun, e-postanızı doğrulayın ve ihtiyacınıza uygun paketi seçin. Ön muhasebe denemeniz kayıt tarihinden itibaren 14 gün sürer.</p><button type="button" className="lp-button lp-button-primary" onClick={onRegisterClick}>Denemeyi başlat <ArrowRight size={17} /></button></div>
        <ol className="lp-steps">{[
          ['Hesabınızı oluşturun', 'VKN / TCKN ve iletişim bilgilerinizle kayıt olun. Şifrenizi belirleyin ve e-posta adresinizi doğrulayın.'],
          ['Paketinizi seçin', 'İlk açılışta kullanacağınız hizmetleri belirleyin. Seçiminiz kaydedilir; ilk paket seçiminde ödeme alınmaz.'],
          ['İşlemlerinize başlayın', 'Yetkiniz ve paketiniz kapsamındaki cari, ürün, fatura ve finans kayıtlarıyla çalışın.'],
        ].map(([title, description], index) => <li key={title}><span>0{index + 1}</span><div><h3>{title}</h3><p>{description}</p></div></li>)}</ol>
      </div></section>
      <section id="paketler" className="lp-container lp-section" aria-labelledby="packages-title">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">İHTİYACINIZA GÖRE</p><h2 id="packages-title">Bugünkü işinize uygun başlayın.</h2></div><p>Çözüm gruplarını inceleyin. Güncel paket kapsamları, ücretler ve kullanım sınırları hesabınızdaki <strong>Hizmetler ve Paketler</strong> ekranında yer alır.</p></div>
        <div className="lp-solutions">{solutionGroups.map((group, index) => <article key={group.title} className={index === 2 ? 'lp-solution-featured' : ''}><span className="lp-solution-index">0{index + 1} / ÇÖZÜM</span><h3>{group.title}</h3><p>{group.text}</p><ul>{group.items.map(item => <li key={item}><Check size={16} />{item}</li>)}</ul><button type="button" className="lp-button" onClick={onRegisterClick}>Bu kapsamla başlayın <ArrowRight size={16} /></button></article>)}</div>
        <p className="lp-package-note">e-Dönüşüm hizmetleri, ilgili başvuru ve firma bağlantısı tamamlandıktan sonra kullanılabilir. Deneme süresi ön muhasebe içindir.</p>
      </section>
      <section id="aktarim" className="lp-container lp-import" aria-labelledby="import-title">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">KAYITLARINIZLA BİRLİKTE BAŞLAYIN</p><h2 id="import-title">Başka programdan geçişte<br />kontrol sizde olsun.</h2></div><p>Desteklenen dosyaları önizleyin, eşlemeleri kontrol edin ve uygun kayıtları onaylayın. Aktarım kapsamı seçtiğiniz veri türüne göre belirlenir.</p></div>
        <div className="lp-import-grid">
          <article><Users size={24} /><h3>Cari ve ürün kayıtları</h3><p>Dosya kolonlarını eşleyin; müşteri, tedarikçi ve ürün bilgilerini kontrol ederek taşıyın.</p></article>
          <article><FileText size={24} /><h3>Fatura aktarımı</h3><p>Desteklenen fatura dosyalarını ve Hızlı Bilişim belgelerini, ilgili hizmet ve bağlantı kapsamınızda inceleyin.</p></article>
          <article><Landmark size={24} /><h3>Banka ekstresi</h3><p>Desteklenen ekstre dosyalarındaki hareketleri önizleyin. Tutarları ve cari eşlemelerini uygulamadan önce doğrulayın.</p></article>
        </div>
        <div className="lp-migration-guide"><div><h3>Geçişe hazırlanırken ne gerekir?</h3><p>Cari ve ürün dosyaları, devir tarihi ve bakiye kontrolü için hazırlık listesini indirin. Form doldurmanız gerekmez.</p></div><a className="lp-button" href="/rehberler/program-gecis-hazirlik.txt" download>Geçiş hazırlık listesini indir <ArrowRight size={16} /></a></div>
      </section>
      <section id="guven" className="lp-container lp-confidence" aria-labelledby="confidence-title">
        <div className="lp-section-heading"><div><p className="lp-eyebrow">KONTROLÜ ELİNİZDE TUTUN</p><h2 id="confidence-title">Kayıtlarınız, erişiminiz ve kararınız.</h2></div><p>Ekibinizin erişimini belirleyin, giriş güvenliğini güçlendirin ve aktarım öncesinde kayıtlarınızı kontrol edin.</p></div>
        <div className="lp-confidence-grid">{marketingTrust.map(item => <article key={item.title}><ShieldCheck size={23} /><h3>{item.title}</h3><p>{item.description}</p></article>)}</div>
      </section>
      <LandingPromoSlider onRegisterClick={onRegisterClick} />
      <section id="destek" className="lp-contact" aria-labelledby="contact-title"><div className="lp-container lp-contact-grid">
        <div><p className="lp-eyebrow">BAŞLAMADAN ÖNCE KONUŞALIM</p><h2 id="contact-title">İhtiyacınızı birlikte netleştirelim.</h2><p>Ön muhasebe, e-belge bağlantısı veya başka programdan geçiş hakkında bilgi almak için Beyoğlu Teknoloji ile görüşün. Hesabınızda destek talebi de oluşturabilirsiniz.</p></div>
        <div className="lp-contact-actions"><a className="lp-contact-phone" href={`tel:${marketing.phone}`} aria-label={`${marketing.contactName} ile telefonla görüşün`}><Phone size={22} /><span><small>{marketing.contactName}</small>{marketing.phoneDisplay}</span></a><button type="button" className="lp-button lp-button-primary" onClick={onRegisterClick}>Çalışma alanımı oluştur <ArrowRight size={17} /></button><p>14 gün ön muhasebe denemesi. e-Dönüşüm başvurusu ve firma bağlantısı ayrıca tamamlanır.</p></div>
      </div></section>
      <section id="sss" className="lp-faq-section" aria-labelledby="faq-title"><div className="lp-container lp-faq-grid"><div><p className="lp-eyebrow">AKLINIZDAKİ SORULAR</p><h2 id="faq-title">Başlamadan önce<br />bilmek isteyecekleriniz.</h2><p>Ürün, paketler ve deneme süreci hakkında net yanıtlar.</p></div><div className="lp-faqs">{marketingFaqs.map(faq => <details key={faq.question}><summary>{faq.question}<ChevronDown size={18} /></summary><p>{faq.answer}</p></details>)}</div></div></section>
      <section className="lp-container lp-final"><div><p className="lp-eyebrow">İŞİNİZE BİRAZ DAHA NET BAKIN.</p><h2>İlk adımı bugün atın.</h2><p>14 günlük denemenizle çalışma alanınızı keşfedin.</p></div><button type="button" className="lp-button lp-button-primary" onClick={onRegisterClick}>Ücretsiz hesabınızı oluşturun <ArrowRight size={18} /></button></section>
    </main>
    <footer className="lp-footer"><div className="lp-container"><div><BrandLogo width={180} /><p>Bulut ön muhasebe ve işletme yönetimi.</p></div><nav aria-label="Alt menü"><a href="#ozellikler">Özellikler</a><a href="#paketler">Çözümler</a><a href="#destek">İletişim</a><a href="#sss">Sık sorulanlar</a><a href="/llms.txt">Ürün özeti</a></nav>
      <nav aria-label="Ödeme belgeleri">{checkoutDocumentLinks.map(link => <a key={link.slug} href={'/' + link.slug}>{link.label}</a>)}</nav>
      <small>© {marketing.updated.slice(0, 4)} İŞBEY CLOUD</small></div></footer>
  </div>;
};

import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';

const needs = [
  { id: 'cari', label: 'Alacak ve borçlarımı görmek', title: 'Önce cari hesaplarınızı netleştirin.', description: 'Müşteri ve tedarikçi hareketleri, ekstreler ve takip tarihleriyle başlayın. Ardından tahsilat ve ödeme kayıtlarınızı inceleyin.', items: ['Cari kartlar ve ekstreler', 'Alacak / borç takibi', 'Tahsilat ve ödeme kayıtları'], href: '#cozum-cari', action: 'Cari hesap özelliklerini inceleyin', note: 'Kullanım kapsamı seçtiğiniz paket ve kullanıcı yetkilerinize bağlıdır.' },
  { id: 'stok', label: 'Stok ve satışlarımı düzenlemek', title: 'Ürünlerinizi ve hareketlerini birlikte izleyin.', description: 'Ürün ve varyant kartlarını, depo hareketlerini ve alış / satış kayıtlarını aynı çalışma alanında değerlendirin.', items: ['Ürün ve varyant kartları', 'Depo giriş ve çıkışları', 'Alış ve satış faturaları'], href: '#cozum-stok', action: 'Stok özelliklerini inceleyin', note: 'Kullanılabilecek depolar ve ekranlar paketiniz ve erişim yetkilerinizle belirlenir.' },
  { id: 'ebelge', label: 'e-Fatura ve e-Arşiv kullanmak', title: 'e-Belge bağlantınızı planlayın.', description: 'Gelen ve giden belgeleriniz için Hızlı Bilişim entegrasyonunun kapsamını inceleyin; firmanızın başvuru ve bağlantı durumunu netleştirin.', items: ['e-Fatura ve e-Arşiv', 'Gelen ve giden belge takibi', 'Firmaya özel entegratör bağlantısı'], href: '#cozum-ebelge', action: 'e-Belge kapsamını inceleyin', note: '14 günlük deneme ön muhasebe içindir. e-Dönüşüm başvurusu, etkinleştirme ve firma bağlantısı ayrıca tamamlanır.' },
  { id: 'aktarim', label: 'Başka programdan geçmek', title: 'Verilerinizi hazırlayarak başlayın.', description: 'Önce hangi kayıtları taşıyacağınızı belirleyin. Desteklenen dosyalarda kolon ve cari eşlemelerini önizleyip uygun kayıtları onaylayın.', items: ['Cari ve ürün kayıtları', 'Desteklenen fatura dosyaları', 'Banka ekstresi önizleme'], href: '#aktarim', action: 'Aktarım kapsamını inceleyin', note: 'Her program veya dosya biçimi otomatik desteklenmez. Veri türü ve dosyanın uygunluğu önce değerlendirilir.' },
] as const;

export function LandingNeedsGuide({ onRegisterClick }: { onRegisterClick: () => void }) {
  const [selected, setSelected] = useState<string>(needs[0].id);
  const current = needs.find(item => item.id === selected)!;
  return <section id="ihtiyaciniz" className="lp-container lp-needs" aria-labelledby="needs-title">
    <div className="lp-section-heading"><div><p className="lp-eyebrow">NEREDEN BAŞLAMALI?</p><h2 id="needs-title">Önce ihtiyacınızı seçin.</h2></div><p>Önceliğinize uygun özellikleri bulun. Bu seçim paket satın almaz; kişisel bilgi istemez.</p></div>
    <div className="lp-needs-grid">
      <fieldset><legend>İşletmenizde önceliğiniz nedir?</legend>{needs.map(item => <label key={item.id}><input type="radio" name="marketing-need" value={item.id} checked={selected === item.id} onChange={() => setSelected(item.id)} aria-controls="needs-result" /><span>{item.label}</span></label>)}</fieldset>
      <div id="needs-result" className="lp-needs-result" role="region" aria-label="İhtiyacınıza uygun başlangıç" aria-live="polite" aria-atomic="true"><h3>{current.title}</h3><p>{current.description}</p><ul>{current.items.map(item => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}</ul><p className="lp-needs-note">{current.note}</p><div className="lp-needs-actions"><button className="lp-button lp-button-primary" type="button" onClick={onRegisterClick}>14 günlük denemeye başlayın <ArrowRight size={16} /></button><a href={current.href}>{current.action} <ArrowRight size={15} /></a></div></div>
    </div>
  </section>;
}

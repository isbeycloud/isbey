// Public product facts shared by the page, structured data and crawler summaries.
export const marketing = {
  name: 'İŞBEY CLOUD',
  url: 'https://isbey.com.tr',
  title: 'İŞBEY CLOUD | Bulut Ön Muhasebe, e-Fatura ve Stok',
  description: 'Bulut ön muhasebe programıyla cari hesap, stok, fatura, kasa ve banka takibi yapın. Hızlı Bilişim ile e-Fatura ve e-Arşiv kullanın. 14 gün ücretsiz deneyin.',
  updated: '2026-12-14',
  primaryImage: '/brand/isbey-tanitim.png',
};

export const marketingFeatures = [
  { id: 'cari', title: 'Cari hesaplar', description: 'Müşteri ve tedarikçi bakiyelerini, alacakları, borçları ve takip tarihlerini bir arada görün.', detail: 'Cari kartlar · Ekstre · Alacak / borç takibi' },
  { id: 'fatura', title: 'Alış ve satış faturaları', description: 'Ürünleri tek tek veya topluca ekleyin. Fatura satırlarını, fiyatları ve belge durumlarını takip edin.', detail: 'Çoklu ürün seçimi · Varyantlar · Belge görüntüleme' },
  { id: 'stok', title: 'Stok ve ürünler', description: 'Ürün kartlarını, varyantları, depo hareketlerini ve stok seviyelerini aynı çalışma alanından yönetin.', detail: 'Ürün kartları · Barkod · Depo hareketleri' },
  { id: 'nakit', title: 'Kasa ve banka', description: 'Tahsilatları, ödemeleri ve hesap hareketlerini izleyin. İşletmenizin para akışını kayıtlarınız üzerinden takip edin.', detail: 'Kasa · Banka hesapları · Tahsilat / ödeme' },
  { id: 'ebelge', title: 'e-Fatura ve e-Arşiv', description: 'Hızlı Bilişim entegrasyonu üzerinden e-belge süreçlerinizi yönetin. Kullanım için ilgili hizmetin ve firma bağlantısının etkin olması gerekir.', detail: 'Gelen belgeler · Giden belgeler · Entegratör bağlantısı' },
  { id: 'rapor', title: 'İşletme raporları', description: 'Yönetici raporları, cari ve stok detayları ile gider işlem dökümlerini inceleyin.', detail: 'Dönem filtreleri · Detay raporları · Dışa aktarma' },
];

export const marketingFaqs = [
  { question: 'Hesabımı iki aşamalı doğrulama ile koruyabilir miyim?', answer: 'Hesabım ve Şifrem ekranından e-posta koduyla iki aşamalı doğrulamayı açabilirsiniz. İlk doğrulamadan sonra aynı tarayıcı ve IP adresinde giriş kodu yeniden istenmez. IP değiştiğinde, tarayıcı çerezi silindiğinde veya hesap güvenlik bilgileri değiştiğinde yeniden doğrulama gerekir. Özelliği açma ve kapatma işlemleri mevcut şifre ve yeni e-posta koduyla onaylanır.' },
  { question: 'Başka bir programdan İŞBEY CLOUD’a geçebilir miyim?', answer: 'Desteklenen dosya ve kayıt türlerini aktarım ekranında önizleyebilir, kolon ve cari eşlemelerini kontrol ederek onaylayabilirsiniz. Desteklenen kapsam aktarım türüne göre değişir; eksik veya uyumsuz kayıtlar uygulanmadan önce incelenmelidir.' },
  { question: 'Banka ekstresi aktarımı otomatik banka bağlantısı mıdır?', answer: 'Hayır. Banka ekstresi aktarımı, desteklenen dosyadaki hareketlerin önizlenmesi ve kontrol edilerek işlenmesidir. Banka hesabına doğrudan API bağlantısı ayrı bir hizmet ve yetkilendirme gerektirir.' },
  { question: 'İŞBEY CLOUD nedir?', answer: 'İŞBEY CLOUD, işletmelerin cari hesap, stok, fatura, kasa ve banka kayıtlarını tarayıcı üzerinden yönetmesine yardımcı olan bulut ön muhasebe ve ERP yazılımıdır. e-belge hizmetleri ilgili paket ve entegratör bağlantısıyla kullanılır.' },
  { question: 'Kimler kullanabilir?', answer: 'Müşteri ve tedarikçi hesaplarını, ürünlerini ve günlük ticari işlemlerini takip etmek isteyen küçük ve orta ölçekli işletmeler kullanabilir. Firma yöneticileri kullanıcıların görevlerine uygun erişim yetkileri belirleyebilir.' },
  { question: '14 günlük ücretsiz deneme nasıl çalışır?', answer: 'Deneme kayıt tarihinde başlar. İlk açılışta paketinizi seçersiniz ve deneme süresince paket kapsamındaki ön muhasebe hizmetlerini kullanabilirsiniz. İlk paket seçiminde ödeme alınmaz ve deneme bitiminde otomatik tahsilat yapılmaz. e-Dönüşüm başvurusu ve etkinleştirmesi ayrı bir süreçtir.' },
  { question: 'Seçtiğim paket dışında menüler görünür mü?', answer: 'İş menüleri etkin paketiniz ve kullanıcı yetkilerinizle sınırlandırılır. Hesap, destek ve paket yönetimi gibi ortak alanlar ayrıca erişilebilir. Birden fazla etkin paket varsa hizmet kapsamları birlikte kullanılır.' },
  { question: 'e-Fatura ve e-Arşiv kullanmak için ne gerekir?', answer: 'İlgili e-belge hizmetinin etkin olması, firmanın entegratör bağlantısının tanımlanması ve gerekli başvuru işlemlerinin tamamlanması gerekir. e-Belge işlemleri Hızlı Bilişim entegrasyonu üzerinden yürütülür.' },
  { question: 'Telefondan veya tabletten kullanabilir miyim?', answer: 'İŞBEY CLOUD internet tarayıcısından açılır. Bilgisayar, tablet ve telefondan erişilebilir. Görünüm ekran boyutuna uyum sağlar.' },
  { question: 'Paket fiyatlarını ve kapsamını nereden görebilirim?', answer: 'Satışa açık paketlerin güncel ücretleri, kullanıcı ve belge sınırları hesabınızdaki Hizmetler ve Paketler ekranında gösterilir. Bu tanıtım sayfasındaki çözüm grupları sabit fiyatlı bir satış teklifi değildir.' },
];

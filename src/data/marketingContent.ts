// Public product facts shared by the page, structured data and crawler summaries.
export const marketing = {
  name: 'İŞBEY CLOUD',
  url: 'https://isbey.com.tr',
  title: 'Ön Muhasebe ve e-Fatura Programı | İŞBEY CLOUD',
  description: 'Cari hesap, stok, fatura, kasa ve banka takibini İŞBEY CLOUD’da bir araya getirin. Hızlı Bilişim ile e-Fatura ve e-Arşiv. 14 gün ücretsiz deneyin.',
  updated: '2026-12-23',
  primaryImage: '/brand/isbey-tanitim.png',
  contactName: 'Beyoğlu Teknoloji',
  phone: '+905375127810',
  phoneDisplay: '0537 512 78 10',
};

export const marketingCampaign = {
  title: 'e-Fatura’ya geçiş kampanyası',
  services: 'e-Fatura + e-Arşiv',
  credits: 1000,
  price: 6500,
  currency: 'TRY',
};

export const marketingFeatures = [
  { id: 'cari', title: 'Cari hesap ve borç alacak takibi', description: 'Müşteriden beklediğiniz tahsilatı ve tedarikçiye yapacağınız ödemeyi aynı yerde görün. Cari hareketleri, bakiyeleri ve takip tarihlerini inceleyin.', detail: 'Cari kartlar · Ekstre · Alacak / borç takibi' },
  { id: 'fatura', title: 'Alış ve satış faturaları', description: 'Alış ve satış faturalarınızı düzenli tutun. Ürünleri topluca ekleyin; satır fiyatlarına, alıcı bilgilerine ve belge durumuna ulaşın.', detail: 'Çoklu ürün seçimi · Varyantlar · Belge görüntüleme' },
  { id: 'stok', title: 'Stok, ürün ve depo takibi', description: 'Ürününüzü, varyantını ve hangi depoda bulunduğunu takip edin. Giriş ve çıkış hareketleriyle stok kayıtlarınızı birlikte inceleyin.', detail: 'Ürün kartları · Barkod · Depo hareketleri' },
  { id: 'nakit', title: 'Gelir gider, kasa ve banka takibi', description: 'Tahsilat, ödeme ve gider kayıtlarınızı hesap hareketleriyle birlikte değerlendirin. İşletmenizin para akışını kayıtlarınıza dayanarak takip edin.', detail: 'Kasa · Banka hesapları · Tahsilat / ödeme' },
  { id: 'ebelge', title: 'e-Fatura ve e-Arşiv', description: 'Hızlı Bilişim entegrasyonu üzerinden e-belge süreçlerinizi yönetin. Kullanım için ilgili hizmetin ve firma bağlantısının etkin olması gerekir.', detail: 'Gelen belgeler · Giden belgeler · Entegratör bağlantısı' },
  { id: 'rapor', title: 'İşletme raporları', description: 'Yönetici raporları, cari ve stok detayları ile gider işlem dökümlerini inceleyin.', detail: 'Dönem filtreleri · Detay raporları · Dışa aktarma' },
  { id: 'serilot', title: 'Seri numarası, lot ve son kullanma takibi', description: 'Takip açtığınız ürünlerde her giriş ve çıkışta seri numarası, lot ve son kullanma tarihini izleyin. Gelen e-faturadaki lot/seri bilgisi alış faturasına ve stoğa taşınır.', detail: 'Seri / lot doğrulama · Raf ömrü önerisi · Gelen faturadan aktarım' },
  { id: 'uretim', title: 'Reçete ve üretim emri', description: 'Ürün reçetesini tanımlayın; üretim emriyle hammadde çıkışını, fireyi ve mamul girişini tek adımda işleyin. Mamul birim maliyeti üretim maliyetinden hesaplanır.', detail: 'Çok seviyeli reçete · Fire oranı · Hammadde çıkışı + mamul girişi' },
  { id: 'mutabakat', title: 'Cari mutabakat ve dönem kapanışı', description: 'Cari hesap mutabakatını karşı tarafın onayına açın; ayı kapatınca yevmiye defteri değişmez olarak dondurulur.', detail: 'e-Mutabakat · Dönem kilidi · Kalıcı yevmiye snapshot' },
];

export const marketingUseCases = [
  { id: 'ticaret', title: 'Perakende ve toptan ticaret', description: 'Ürün, depo ve müşteri kayıtlarınızı günlük satış akışınızla birlikte takip edin.', items: ['Ürün ve varyant bazlı stok takibi', 'Müşteri ve tedarikçi ekstreleri', 'Alış, satış ve nakit kayıtları'], href: '#cozum-stok', action: 'Stok ve ürün kapsamını görün' },
  { id: 'hizmet', title: 'Hizmet işletmeleri', description: 'Müşteri bakiyelerini, faturaları ve giderleri bir arada izleyerek işinizin finansal takibini düzenleyin.', items: ['Cari hesap ve vade takibi', 'Alış ve satış faturaları', 'Gider dökümleri ve raporlar'], href: '#cozum-cari', action: 'Cari hesap kapsamını görün' },
  { id: 'ekip', title: 'Firma yöneticileri ve ekipler', description: 'Yetkili olduğunuz firmalarda çalışın; ekibin erişimini görevine ve seçilen hizmetlere göre belirleyin.', items: ['Yetkiye göre firma erişimi', 'Paketinize uygun iş menüleri', 'Kullanıcı bazlı erişim yönetimi'], href: '#guven', action: 'Erişim ve güvenliği inceleyin' },
];

export const marketingTrust = [
  { title: 'Görevine uygun erişim', description: 'Kullanıcıların ulaşabileceği firma ve menüler üyelik, rol ve paket kapsamıyla belirlenir.' },
  { title: 'İki aşamalı doğrulama', description: 'E-posta koduyla giriş güvenliğini açın. Doğrulanmış tarayıcı ve IP hatırlanır; IP değişirse yeniden doğrulama gerekir.' },
  { title: 'Kontrol ederek aktarım', description: 'Desteklenen dosyalarda kolonları ve cari eşlemelerini önizleyin; uygun kayıtları onaylayarak uygulayın.' },
];

export const marketingFaqs = [
  { question: 'İŞBEY CLOUD nedir?', answer: 'İŞBEY CLOUD, işletmelerin cari hesap, stok, fatura, kasa ve banka kayıtlarını tarayıcı üzerinden yönetmesine yardımcı olan bulut ön muhasebe ve ERP yazılımıdır. e-belge hizmetleri ilgili paket ve entegratör bağlantısıyla kullanılır.' },
  { question: 'Ön muhasebe programı hangi işlemler için kullanılır?', answer: 'Ön muhasebe programı; müşteri ve tedarikçi hesaplarını, alış ve satış faturalarını, stokları, tahsilatları, ödemeleri ve giderleri düzenli takip etmek için kullanılır. İŞBEY CLOUD bu kayıtları, seçilen hizmetlerin kapsamına göre aynı çalışma alanında bir araya getirir.' },
  { question: 'Kimler kullanabilir?', answer: 'Müşteri ve tedarikçi hesaplarını, ürünlerini ve günlük ticari işlemlerini takip etmek isteyen küçük ve orta ölçekli işletmeler kullanabilir. Firma yöneticileri kullanıcıların görevlerine uygun erişim yetkileri belirleyebilir.' },
  { question: '14 günlük ücretsiz deneme nasıl çalışır?', answer: 'Deneme kayıt tarihinde başlar. İlk açılışta paketinizi seçersiniz ve deneme süresince paket kapsamındaki ön muhasebe hizmetlerini kullanabilirsiniz. İlk paket seçiminde ödeme alınmaz ve deneme bitiminde otomatik tahsilat yapılmaz. e-Dönüşüm başvurusu ve etkinleştirmesi ayrı bir süreçtir.' },
  { question: 'Cari hesap ve borç alacak takibi nasıl yapılır?', answer: 'Müşteri ve tedarikçi kartlarından hareket geçmişini ve bakiyeleri inceleyebilirsiniz. Alacak ve borç takip ekranında tarihleri, ödeme durumunu ve takip notlarını değerlendirerek tahsilat ve ödeme planınızı kayıtlarınıza göre oluşturabilirsiniz.' },
  { question: 'Stok ve depo kayıtlarımı birlikte takip edebilir miyim?', answer: 'Ürün kartları, varyantlar ve depo hareketleri üzerinden stok kayıtlarını inceleyebilirsiniz. Kullanıcı yalnız yetkili olduğu depolarda çalışır; kullanılabilecek ekranlar etkin paket ve kullanıcı izinleriyle belirlenir.' },
  { question: 'e-Fatura ve e-Arşiv kullanmak için ne gerekir?', answer: 'İlgili e-belge hizmetinin etkin olması, firmanın entegratör bağlantısının tanımlanması ve gerekli başvuru işlemlerinin tamamlanması gerekir. e-Belge işlemleri Hızlı Bilişim entegrasyonu üzerinden yürütülür.' },
  { question: 'Başka bir programdan İŞBEY CLOUD’a geçebilir miyim?', answer: 'Desteklenen dosya ve kayıt türlerini aktarım ekranında önizleyebilir, kolon ve cari eşlemelerini kontrol ederek onaylayabilirsiniz. Desteklenen kapsam aktarım türüne göre değişir; eksik veya uyumsuz kayıtlar uygulanmadan önce incelenmelidir.' },
  { question: 'Banka ekstresi aktarımı otomatik banka bağlantısı mıdır?', answer: 'Hayır. Banka ekstresi aktarımı, desteklenen dosyadaki hareketlerin önizlenmesi ve kontrol edilerek işlenmesidir. Banka hesabına doğrudan API bağlantısı ayrı bir hizmet ve yetkilendirme gerektirir.' },
  { question: 'Paket fiyatlarını ve kapsamını nereden görebilirim?', answer: 'e-Fatura geçiş kampanyasının fiyatı ve kontör kapsamı bu sayfadaki kampanya bölümünde yer alır. Diğer satışa açık paketlerin güncel ücretleri, kullanıcı ve belge sınırları hesabınızdaki Hizmetler ve Paketler ekranında gösterilir. Çözüm grupları tek başına sabit fiyatlı bir satış teklifi değildir.' },
  { question: 'Seçtiğim paket dışında menüler görünür mü?', answer: 'İş menüleri etkin paketiniz ve kullanıcı yetkilerinizle sınırlandırılır. Hesap, destek ve paket yönetimi gibi ortak alanlar ayrıca erişilebilir. Birden fazla etkin paket varsa hizmet kapsamları birlikte kullanılır.' },
  { question: 'Telefondan veya tabletten kullanabilir miyim?', answer: 'İŞBEY CLOUD internet tarayıcısından açılır. Bilgisayar, tablet ve telefondan erişilebilir. Görünüm ekran boyutuna uyum sağlar.' },
  { question: 'Hesabımı iki aşamalı doğrulama ile koruyabilir miyim?', answer: 'Hesabım ve Şifrem ekranından e-posta koduyla iki aşamalı doğrulamayı açabilirsiniz. İlk doğrulamadan sonra aynı tarayıcı ve IP adresinde giriş kodu yeniden istenmez. IP değiştiğinde, tarayıcı çerezi silindiğinde veya hesap güvenlik bilgileri değiştiğinde yeniden doğrulama gerekir. Özelliği açma ve kapatma işlemleri mevcut şifre ve yeni e-posta koduyla onaylanır.' },
  { question: 'Seri numarası ve lot takibi nasıl çalışır?', answer: 'Ürün kartında seri veya lot takibini açtığınızda her stok giriş ve çıkışında seri numaraları, lot numarası ve son kullanma tarihi zorunlu olur. Aynı seri numarası stoğa ikinci kez giremez; çıkışta yalnız stokta olan seri ve yeterli lot bakiyesi kullanılabilir. Gelen e-faturadaki lot/seri bilgisi alış faturasına ve stok hareketine taşınır; raporlarda hareket dökümü, miktar özeti ve son kullanma takvimi görülebilir.' },
  { question: 'Reçete ve üretim emri ile stok nasıl güncellenir?', answer: 'Ürün reçetesinde bileşenleri, miktarları ve fire oranını tanımlarsınız. Üretim emrini tamamladığınızda her bileşen için hammadde çıkışı (fire ayrıca izlenir) ve mamul için stok girişi tek işlemde yazılır; mamulün birim maliyeti tüketilen hammadde maliyetinden hesaplanır. Planlı emri stok hareketi oluşmadan iptal edebilirsiniz.' },
  { question: 'Faturalarda iskonto, ÖTV ve tevkifat nasıl hesaplanır?', answer: 'Beş kademeye kadar iskonto yüzdesi satır tutarına sırayla uygulanır. Ürün kartında ÖTV oranı varsa ÖTV hesaba katılır ve KDV matrahına dâhil edilir. Tevkifat kodu seçildiğinde tevkifat KDV üzerinden hesaplanır; cari kartındaki çalışma koşulları (iskonto kademeleri, tevkifat oranı, KDV muafiyeti) uygun fatura türünde hesaba yansıtılır.' },
  { question: 'Dönem kapanışı ve cari mutabakat nedir?', answer: 'Cari mutabakatı, cari hesap bakiyenizi karşı tarafın onayına açtığınız takip kaydıdır; onay veya itiraz sonucu cariye işlenir. Dönem kapanışında o ayın yevmiye fişleri değişmez bir anlık görüntü olarak dondurulur ve dönem kilitlenir; kapanan aya sonradan belge yazılamaz.' },
  { question: 'Ürün ve geçiş süreci için nasıl bilgi alabilirim?', answer: 'Tanıtım sayfasındaki Beyoğlu Teknoloji iletişim numarasından ihtiyaç duyduğunuz kapsam hakkında bilgi alabilirsiniz. Hesabınızdaki destek alanından da talep oluşturup yanıtları takip edebilirsiniz. Aktarım ve e-belge ihtiyaçları kullanılan veri türüne ve hizmet bağlantısına göre değerlendirilir.' },
];

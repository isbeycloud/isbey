import type { CheckoutDocument, PackageCheckoutPreview } from '../../../src/types/packageCheckout';
import type { Tenant } from '../../db/schema';

const sellerFields = [
  ['PACKAGE_SELLER_TITLE', 'Ticaret unvanı'],
  ['PACKAGE_SELLER_REGISTRATION', 'MERSİS numarası veya vergi kimlik bilgisi'],
  ['PACKAGE_SELLER_ADDRESS', 'Adres'],
  ['PACKAGE_SELLER_EMAIL', 'E-posta'],
  ['PACKAGE_SELLER_PHONE', 'Telefon'],
] as const;

export function packageSeller(env: NodeJS.ProcessEnv = process.env) {
  const fields = sellerFields.map(([key, label]) => ({ label, value: env[key]?.trim() || '' }));
  const complete = fields.every(field => field.value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields[3].value);
  return { complete, title: fields[0].value, lines: fields.filter(field => field.value).map(field => `${field.label} — ${field.value}`) };
}

export function packageCheckoutDocuments(seller: ReturnType<typeof packageSeller>, offer?: {
  preview: Pick<PackageCheckoutPreview, 'planName' | 'planDescription' | 'billingCycle' | 'catalogAmount'>;
  buyer: Tenant;
  finalPrice: boolean;
}): CheckoutDocument[] {
  const provider = { title: 'Hizmet sağlayıcı', lines: seller.lines.length ? seller.lines : ['Sağlayıcının şirket ve iletişim bilgileri yapılandırıldığında burada gösterilir.'] };
  const service = {
    title: 'Hizmet, dönem ve bedel',
    lines: offer ? [
      `Dijital hizmet paketi — ${offer.preview.planName}`,
      ...(offer.preview.planDescription ? [offer.preview.planDescription] : []),
      `Hizmet dönemi — ${offer.preview.billingCycle === 'yearly' ? '1 yıl' : '1 ay'}`,
      `${offer.finalPrice ? 'Vergiler dahil toplam bedel' : 'Katalog bedeli'} — ${offer.preview.catalogAmount.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' })}`,
      ...(offer.finalPrice ? ['Bu siparişte ek işlem veya teslimat ücreti yoktur.'] : ['Vergiler dahil nihai bedel ödeme başlamadan önce gösterilir.']),
    ] : ['Seçilen dijital hizmet, kullanım dönemi ve vergiler dahil toplam bedel ödeme ekranında gösterilir.'],
  };
  const buyer = offer && {
    title: 'Alıcı',
    lines: [offer.buyer.title || offer.buyer.name, offer.buyer.address, [offer.buyer.district, offer.buyer.city].filter(Boolean).join(' / '), offer.buyer.email].filter(Boolean),
  };
  const payment = {
    title: 'Ödeme ve hizmetin sunulması',
    lines: [
      'Ödeme, Garanti BBVA Ortak Ödeme sayfasında 3D Secure ile Türk lirası üzerinden peşin yapılır. Bir sonraki dönem için otomatik tahsilat başlatılmaz.',
      'Canlı satışta banka onayından sonra dijital hizmet, alıcının isbey.com.tr hesabı üzerinden sunulur. Fiziksel gönderim yapılmaz. Test işlemlerinde hizmet süresi değişmez.',
    ],
  };
  const withdrawal = {
    title: 'Cayma ve iade',
    lines: [
      'Tüketici işlemlerinde, hizmet sözleşmesinin kurulduğu günden itibaren 14 gün içinde gerekçe göstermeden cayma hakkı kullanılabilir. Kanuni istisnalar saklıdır.',
      'Cayma bildirimini sipariş numarasıyla birlikte bu sayfadaki e-posta veya posta adresine iletebilirsiniz. Bildirimin süre içinde gönderilmesi yeterlidir.',
      'Cayma hakkının geçerli olduğu durumlarda ödeme, bildirimin sağlayıcıya ulaştığı tarihten itibaren 14 gün içinde, kullanılan ödeme aracına uygun biçimde ve tüketiciye masraf yüklenmeden iade edilir.',
    ],
  };
  const disputes = {
    title: 'Başvuru ve uyuşmazlıklar',
    lines: ['Hizmet ve ödeme ile ilgili başvurularınızı sağlayıcının iletişim bilgilerine iletebilirsiniz. Tüketici uyuşmazlıklarında, yürürlükteki görev ve parasal sınırlar uyarınca tüketici hakem heyetine veya tüketici mahkemesine başvurulabilir. Dava şartı arabuluculuk hükümleri saklıdır.'],
  };
  const parties = buyer ? [provider, buyer] : [provider];
  return [
    { slug: 'on-bilgilendirme', title: 'Ön Bilgilendirme Formu', sections: [...parties, service, payment, withdrawal, disputes] },
    { slug: 'mesafeli-satis-sozlesmesi', title: 'Mesafeli Satış Sözleşmesi', sections: [
      ...parties,
      { title: 'Sözleşmenin konusu', lines: ['Bu sözleşme, alıcının isbey.com.tr üzerinden seçtiği dijital hizmet paketinin belirtilen süre ve bedel karşılığında sunulmasına ilişkin koşulları düzenler.'] },
      service, payment, withdrawal, disputes,
    ] },
    { slug: 'iptal-iade', title: 'İptal, Cayma ve İade', sections: [
      provider, withdrawal,
      { title: 'Bildirim örneği', lines: ['Konu — Cayma bildirimi', 'Sipariş numarası, tarih, ad soyad ve iletişim bilginizi ekleyerek ilgili hizmet sözleşmesinden caydığınızı bildirebilirsiniz. Posta başvurusunda bildirimi imzalayın. Kart numarası ve güvenlik kodu göndermeyin.'] },
      disputes,
    ] },
    { slug: 'odeme-gizlilik', title: 'Ödeme ve Kişisel Veriler', sections: [
      { ...provider, title: 'Veri sorumlusu' },
      { title: 'İşlenen bilgiler ve amaçları', lines: ['Sipariş, fatura ve iletişim bilgileri ile bağlantı bilgileri, ödeme ekranı ve banka dönüşü üzerinden elektronik olarak alınır. Bu bilgiler siparişin işlenmesi, kullanıcıya sonuç bildirilmesi, ödemenin doğrulanması ve gerekli kayıtların tutulması amacıyla işlenir.'] },
      { title: 'Hukuki sebepler ve aktarım', lines: ['Veriler sözleşmenin kurulması veya ifası ve sağlayıcının hukuki yükümlülüklerini yerine getirmesi için gerektiği ölçüde işlenir. Ödeme için e-posta, IP adresi ve işlem bilgileri Garanti BBVA’ya iletilir. Kart bilgileri bankanın ödeme ekranında girilir. Kanunen gereken kayıtlar yetkili mercilere iletilebilir.'] },
      { title: 'Başvuru hakları', lines: ['6698 sayılı Kanun’un 11. maddesindeki bilgi alma, düzeltme, silme, aktarılan kişilere bildirim, itiraz ve zarar giderimi haklarınız için sağlayıcının başvuru adresini kullanabilirsiniz.'] },
    ] },
  ];
}

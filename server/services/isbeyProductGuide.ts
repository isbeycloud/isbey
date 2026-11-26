const guides = [
  { match: /xslt|xlts|gömül|şablon/iu, answer: 'Hızlı Bilişim → e-Fatura XSLT Yükle ve Düzenle ekranından firma tasarımını yükleyip önizleyin. Gelen ve giden fatura listesinde Görüntüle ile özgün belgeyi açabilirsiniz. Gömülü tasarım okunamazsa ekran standart belge görünümüne geçer. XML İndir düğmesi özgün dosyayı verir.' },
  { match: /(?:toplu|aktar|içeri al).*(?:fatura|erp)|(?:fatura|erp).*(?:toplu|aktar|içeri al)/iu, answer: 'Hızlı Bilişim → Toplu Fatura Aktarımı ekranına gidin. Gelen veya Giden yönünü ve dönemi seçin. Gelen e-Faturalar için Entegratörden Çek ve Önizle, gidenler için Önizle düğmesini kullanın. Hazır faturaları seçip Onayla ve aktar deyin. Belge bazlı sonucu İş kuyruğundan izleyin.' },
  { match: /teklif|sevk et/iu, answer: 'ERP → Teklif & Sipariş → Yeni Teklif ekranında Ürün Seç ile birden fazla ürünü işaretleyip Seçilenleri Ekle deyin. Kaydedilen teklifte Onayla düğmesini kullanın. Depoyu seçip Sevk Et dediğinizde teklif kalemlerinden bir irsaliye oluşturulur.' },
  { match: /irsaliye|irsaliy(e|eyi)/iu, answer: 'ERP → İrsaliyeler ekranından Yeni İrsaliye Düzenle düğmesini açın. Formdaki İrsaliye türünden Alış veya Satış seçin, cariyi ve depoyu belirleyin. Ürün Seç ekranında kalemleri işaretleyip ekleyin. İrsaliyeyi Kaydet ile kaydı oluşturun. Yazdırma için listede ilgili kaydın Yazdır düğmesini kullanın.' },
  { match: /(?:gelen|giden|e-fatura|e-arşiv).*(?:gör|indir|yazdır)|(?:gör|indir|yazdır).*(?:gelen|giden|fatura|arşiv)/iu, answer: 'Hızlı Bilişim menüsünden Gelen veya Giden e-Fatura ya da e-Arşiv listesini açın. Tarih aralığını seçip Entegratörden Sorgula deyin. Belgenin Görüntüle düğmesinden önizlemeyi açabilir, XML İndir veya Yazdır seçeneklerini kullanabilirsiniz.' },
  { match: /hızlı satış|birim fiyat|kesirli|gram|santimetre/iu, answer: 'ERP → Hızlı Satış (POS) ekranında ürünleri sepete ekleyin. Satırdaki miktarı ve KDV dahil birim fiyatı düzenleyebilirsiniz. Kilogram ve metreli ürünlerde gram veya santimetre seçeneği bulunur. Depoyu ve ödeme türünü seçerek satışı tamamlayın.' },
  { match: /eksi bakiye|eksi den|negatif bakiye/iu, answer: 'Ayarlar → Yazıcı & Sistem Tercihleri → Kasa ve Banka bölümünde kasa ve banka çıkışları için eksi bakiye seçeneklerini ayrı ayrı açıp Ayarları Kaydet deyin. Hızlı tahsilat, ödeme ve virman formları TL hesaplarıyla çalışır.' },
  { match: /(?:ödeme|tahsilat|masraf|çek|senet).*(?:nasıl|nerede|hangi|ekle|kaydet)|(?:nasıl|nerede).*(?:ödeme|tahsilat|masraf|çek|senet)/iu, answer: 'ERP → Nakit / POS ekranında Tahsilatlar, Ödemeler, Çek Portföyü, Senet Portföyü ve Masraflar sekmeleri var. Tahsilat veya ödeme için ilgili sekmede işlem kanalını ve hesabı seçin. Masraf fişini Çalışan Masrafları veya Proje Masrafları ekranından ilgili kayıtla ilişkilendirebilirsiniz.' },
];

export function answerProductGuide(question: string): string | undefined {
  return guides.find(guide => guide.match.test(question))?.answer;
}

export const productGuideContext = guides.map(row => row.answer).join('\n');

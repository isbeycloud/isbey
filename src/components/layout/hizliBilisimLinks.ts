import { electronicDocumentSections, type ElectronicDocumentSection, type HizliBilisimSection } from '../../data/hizliBilisimNavigation';
import { allowsElectronicService } from '../../data/serviceAccess';

export function getHizliBilisimLinks(canAccess: (view: string) => boolean, serviceModules?: string[] | null) {
  const links: { id: HizliBilisimSection; label: string }[] = [];
  for (const [id, item] of Object.entries(electronicDocumentSections)) {
    if (canAccess('edonusum') && allowsElectronicService(serviceModules, item.service)) {
      links.push({ id: id as ElectronicDocumentSection, label: item.label });
    }
  }
  if (canAccess('edonusum')) {
    if (allowsElectronicService(serviceModules, 'EFATURA') && canAccess('gelen-belgeler') && canAccess('faturalar')) {
      links.push({ id: 'transfer', label: 'Toplu Fatura Aktarımı' });
    }
    if (allowsElectronicService(serviceModules, 'EIRSALIYE') && canAccess('irsaliye')) {
      links.push({ id: 'despatch-transfer', label: 'Toplu İrsaliye Aktarımı' });
    }
    links.push({ id: 'portal', label: 'e-Belge ve GİB İşlemleri' });
    if (canAccess('ayarlar')) {
      links.push({ id: 'settings', label: 'Hızlı Bilişim Ayarları' });
      if (allowsElectronicService(serviceModules, 'EFATURA')) links.push({ id: 'xslt', label: 'e-Fatura XSLT Yükle ve Düzenle' });
    }
  }
  if (canAccess('hizlibilisim')) links.push({ id: 'portfolio', label: 'Müşteri Havuzu' });
  return links;
}

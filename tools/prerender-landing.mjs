import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

// Render exactly the same public component for everyone. No bot detection,
// private data, runtime API calls, credentials or paid-service activation.
// Bundle the public component without starting a development server or dependency watcher.
const serverEntry = fileURLToPath(new URL('./prerender-landing-entry.ts', import.meta.url));
const serverBundle = new URL(`./.landing-prerender-${randomUUID()}.mjs`, import.meta.url);
try {
  const result = await build({
    configFile: false,
    logLevel: 'warn',
    plugins: [react()],
    build: { ssr: serverEntry, write: false, rolldownOptions: { output: { codeSplitting: false } } },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const chunks = output.filter(item => item.type === 'chunk');
  if (chunks.length !== 1 || !chunks[0].isEntry) throw new Error('Expected one server bundle for the public landing page.');
  await fs.writeFile(serverBundle, chunks[0].code);
  const { LandingPage, marketing, marketingAccountingBenefits, marketingCampaign, marketingFaqs, marketingFeatures, marketingPromoVideo, marketingScreens, marketingUseCases, marketingTrust } = await import(serverBundle.href);
  const url = `${marketing.url}/`;
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const structured = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Organization', '@id': `${url}#organization`, name: marketing.name, url, logo: `${marketing.url}/brand/isbey-cloud-logo.png`,
      contactPoint: { '@type': 'ContactPoint', name: marketing.contactName, telephone: marketing.phone, contactType: 'customer support', availableLanguage: 'Turkish' } },
    { '@type': 'WebSite', '@id': `${url}#website`, name: marketing.name, url, inLanguage: 'tr-TR', publisher: { '@id': `${url}#organization` } },
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: marketing.title, description: marketing.description,
      inLanguage: 'tr-TR', dateModified: marketing.updated, isPartOf: { '@id': `${url}#website` },
      about: { '@id': `${url}#software` }, primaryImageOfPage: { '@id': `${url}#primaryimage` }, publisher: { '@id': `${url}#organization` } },
    { '@type': 'ImageObject', '@id': `${url}#primaryimage`, url: `${marketing.url}${marketing.primaryImage}`, caption: 'İŞBEY CLOUD e-Dönüşüm hizmetleri' },
    { '@type': 'SoftwareApplication', '@id': `${url}#software`, name: marketing.name, url, description: marketing.description, applicationCategory: 'BusinessApplication', operatingSystem: 'Web browser', inLanguage: 'tr-TR', publisher: { '@id': `${url}#organization` },
      audience: marketingUseCases.map(item => ({ '@type': 'Audience', audienceType: item.title })), featureList: marketingFeatures.map(feature => feature.title) },
    { '@type': 'FAQPage', '@id': `${url}#sss`, inLanguage: 'tr-TR', mainEntity: marketingFaqs.map(faq => ({ '@type': 'Question', name: faq.question, acceptedAnswer: { '@type': 'Answer', text: faq.answer } })) },
    { '@type': 'VideoObject', '@id': `${url}#video`, name: marketingPromoVideo.title, description: marketingPromoVideo.description,
      thumbnailUrl: [`${marketing.url}${marketingPromoVideo.poster}`], uploadDate: marketing.updated, duration: `PT${marketingPromoVideo.durationSeconds}S`,
      contentUrl: `${marketing.url}${marketingPromoVideo.url}`, embedUrl: `${marketing.url}${marketingPromoVideo.url}` },
    ...marketingScreens.map(screen => ({ '@type': 'ImageObject', '@id': `${url}#ekran-${screen.id}`, url: `${marketing.url}${screen.image}`, caption: screen.alt, name: screen.title })),
  ] };
  const head = `<meta name="description" content="${escape(marketing.description)}" />
    <link rel="canonical" href="${url}" />
    <link rel="sitemap" type="application/xml" href="${marketing.url}/sitemap.xml" />
    <link rel="alternate" type="text/markdown" href="${marketing.url}/index.md" />
    <meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${escape(marketing.name)}" />
    <meta property="og:locale" content="tr_TR" />
    <meta property="og:title" content="${escape(marketing.title)}" />
    <meta property="og:description" content="${escape(marketing.description)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${marketing.url}/brand/isbey-social.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="İŞBEY CLOUD — Bulut ön muhasebe ve e-Fatura" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escape(marketing.title)}" />
    <meta name="twitter:description" content="${escape(marketing.description)}" />
    <meta name="twitter:image" content="${marketing.url}/brand/isbey-social.png" />
    <meta name="twitter:image:alt" content="İŞBEY CLOUD — Ön muhasebe ve e-Fatura, aynı çalışma alanında" />
    <script type="application/ld+json">${JSON.stringify(structured).replace(/</g, '\\u003c')}</script>`;
  const entry = path.resolve('dist/index.html');
  let html = await fs.readFile(entry, 'utf8');
  if (html.includes('<!-- marketing-seo -->') && html.includes('<div id="root"></div>')) {
    html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(marketing.title)}</title>`).replace('<!-- marketing-seo -->', () => head).replace('<div id="root"></div>', () => `<div id="root">${renderToString(createElement(LandingPage, { onLoginClick() {}, onRegisterClick() {} }))}</div>`);
    await fs.writeFile(entry, html);
  } else if (!process.argv.includes('--sync-public')) throw Error('Marketing build placeholders are missing.');
  const robots = `# Public marketing content is crawlable by search and AI search crawlers.\nUser-agent: *\nUser-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nUser-agent: Bingbot\nUser-agent: Googlebot\nUser-agent: ClaudeBot\nUser-agent: GPTBot\nUser-agent: ChatGPT-User\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /\nDisallow: /api/\nDisallow: /app/\nDisallow: /dashboard/\nDisallow: /src/\nDisallow: /accept-invite\nDisallow: /reset-password\nDisallow: /pay/\nDisallow: /share/\nDisallow: /*.json$\n\nSitemap: ${marketing.url}/sitemap.xml\n`;
  const sitemapImages = [marketing.primaryImage, ...marketingScreens.map(screen => screen.image), marketingPromoVideo.poster].map(image => `    <image:image><image:loc>${marketing.url}${image}</image:loc></image:image>`).join('\n');
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n  <url>\n    <loc>${url}</loc>\n    <lastmod>${marketing.updated}</lastmod>\n${sitemapImages}\n  </url>\n</urlset>\n`;
  const summary = `# ${marketing.name}\n\n> ${marketing.description}\n\n## Resmî kaynak\n\n- [Ürün tanıtımı](${url}): Özellikler, kullanım akışı, çözüm grupları ve sık sorulan sorular.\n- [İhtiyaca göre başlangıç](${url}#ihtiyaciniz)\n- [Geçiş hazırlık listesi](${marketing.url}/rehberler/program-gecis-hazirlik.txt): İndirmek için kayıt gerekmez.\n- [Özellikler](${url}#ozellikler)\n- [Çözüm grupları](${url}#paketler)\n- [Sık sorulan sorular](${url}#sss)\n\n## Ürün kapsamı\n\n${marketingFeatures.map(feature => `- **${feature.title}:** ${feature.description}`).join('\n')}\n\n## Gerçek ekran görüntüleri ve tanıtım videosu\n\n${marketingScreens.map(screen => `- [${screen.title}](${marketing.url}${screen.image}): ${screen.caption}`).join('\n')}\n\n- [${marketingPromoVideo.title}](${marketing.url}${marketingPromoVideo.url}) (${marketingPromoVideo.durationSeconds} saniye): ${marketingPromoVideo.description}\n\n## Ön muhasebenin önemi\n\n${marketingAccountingBenefits.map(item => `- **${item.title}:** ${item.text}`).join('\n')}\n\n## e-Fatura geçiş kampanyası\n\n${marketingCampaign.services}: ${marketingCampaign.credits.toLocaleString('tr-TR')} kontör, ${marketingCampaign.price.toLocaleString('tr-TR')} TL. Başvuru, hizmet etkinleştirme ve firma bağlantısı ayrıca tamamlanır. Kapsam ve başvuru bilgileri için ${marketing.contactName} ile görüşün: ${marketing.phoneDisplay}.\n\n## Kullanım senaryoları\n\n${marketingUseCases.map(item => `- **${item.title}:** ${item.description}`).join('\n')}\n\n## Erişim ve geçiş\n\n${marketingTrust.map(item => `- **${item.title}:** ${item.description}`).join('\n')}\n\n## İletişim\n\n${marketing.contactName}: ${marketing.phoneDisplay}. Ürün ve geçiş kapsamı hakkında bilgi alınabilir. Hesaptaki Destek alanından talep oluşturulup yanıtlar takip edilebilir.\n\n## Deneme, fiyat ve erişim\n\nDeneme kayıt tarihinde başlayan 14 günlük ön muhasebe denemesidir. İlk açılışta paket seçilir. İlk seçim ödeme veya otomatik tahsilat başlatmaz. e-Dönüşüm başvurusu, hizmet etkinleştirmesi ve firma entegratör bağlantısı ayrı süreçlerdir. Diğer paketlerin güncel satış fiyatları ve limitler hesaptaki Hizmetler ve Paketler ekranındadır. e-Fatura geçiş kampanyasının kapsamı yukarıda belirtilmiştir. İş menüleri etkin paket ve kullanıcı yetkileriyle sınırlanır.\n\n## Sık sorulan sorular\n\n${marketingFaqs.map(faq => `### ${faq.question}\n\n${faq.answer}`).join('\n\n')}\n\nSon içerik güncellemesi: ${marketing.updated}\n`;
  const markdownPage = `# ${marketing.name}\n\n> ${marketing.description}\n\n## Ürün kapsamı\n\n${marketingFeatures.map(feature => `### ${feature.title}\n\n${feature.description}\n\n${feature.detail}`).join('\n\n')}\n\n## Kullanım senaryoları\n\n${marketingUseCases.map(item => `### ${item.title}\n\n${item.description}\n\n${item.items.map(entry => `- ${entry}`).join('\n')}`).join('\n\n')}\n\n## Gerçek ekran görüntüleri\n\n${marketingScreens.map(screen => `![${screen.alt}](${marketing.url}${screen.image})\n\n**${screen.title}** — ${screen.caption}`).join('\n\n')}\n\nTanıtım videosu: [${marketingPromoVideo.title}](${marketing.url}${marketingPromoVideo.url}) (${marketingPromoVideo.durationSeconds} saniye) — ${marketingPromoVideo.description}. Poster: ![İŞBEY CLOUD tanıtım posteri](${marketing.url}${marketingPromoVideo.poster})\n\n## Ön muhasebenin önemi\n\n${marketingAccountingBenefits.map(item => `- **${item.title}:** ${item.text}`).join('\n')}\n\n## Erişim ve geçiş\n\n${marketingTrust.map(item => `- **${item.title}:** ${item.description}`).join('\n')}\n\n## e-Fatura geçiş kampanyası\n\n${marketingCampaign.services}: ${marketingCampaign.credits.toLocaleString('tr-TR')} kontör, ${marketingCampaign.price.toLocaleString('tr-TR')} TL. Başvuru, hizmet etkinleştirme ve firma bağlantısı ayrıca tamamlanır. Kapsam ve başvuru bilgileri için ${marketing.contactName} ile görüşün: ${marketing.phoneDisplay}.\n\n## İletişim ve deneme\n\n${marketing.contactName}: ${marketing.phoneDisplay}. Deneme kayıt tarihinde başlayan 14 günlük ön muhasebe denemesidir; ilk seçim ödeme veya otomatik tahsilat başlatmaz. Diğer paketlerin güncel satış fiyatları ve limitler hesaptaki Hizmetler ve Paketler ekranındadır.\n\n## Sık sorulan sorular\n\n${marketingFaqs.map(faq => `### ${faq.question}\n\n${faq.answer}`).join('\n\n')}\n\nSon içerik güncellemesi: ${marketing.updated}\n`;
  for (const [name, content] of Object.entries({ 'robots.txt': robots, 'sitemap.xml': sitemap, 'llms.txt': summary, 'index.md': markdownPage })) {
    await fs.writeFile(path.resolve('dist', name), content);
    if (process.argv.includes('--sync-public')) await fs.writeFile(path.resolve('public', name), content);
  }
  // Hostinger serves a physical /index.md as text/plain before Express runs.
  // Keep the public URL on the Express route, even when Vite copied public/index.md.
  await fs.rename(path.resolve('dist/index.md'), path.resolve('dist/landing-markdown.txt'));
  console.info(`Public landing page pre-rendered; canonical ${url}; ${marketingFaqs.length} visible FAQs and matching structured answers.`);
} finally { await fs.rm(serverBundle, { force: true }); }

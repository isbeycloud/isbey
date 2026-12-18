/**
 * İŞBEY CLOUD — E-posta Gönderim Servisi (2026-10-15)
 * ====================================================
 * Kapsam: kayıt sonrası otomatik şifre maili ve deneme bilgilendirmeleri.
 *
 * KURALLAR (CLAUDE.md md.1 ve md.4):
 *  - Credential YALNIZ `.env`'den okunur; kaynak koda asla yazılmaz.
 *  - Yapılandırma eksikse "gönderildi" DENMEZ: açık hata döndürülür ve mail
 *    kuyrukta (`db.emailOutbox`) `QUEUED` olarak bekler. Simülasyon/sahte
 *    başarı yasaktır; `console.warn` ile sebep raporlanır.
 *  - Gönderim hatası hâlinde kayıt geri alınmaz: kayıt ile gönderim ayrı
 *    adımlardır. Kuyruk gerçek durumu saklar.
 *  - Şifre ve SMTP parolası loglanmaz.
 *
 * Yapılandırma anahtarları:
 *   SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS
 * 2026-12-17: Görünen gönderici artık .env'den DEĞİL, `MAIL_SENDER` sabitinden
 * gelir: `"İŞBEY CLOUD" <noreply@isbey.com.tr>`. MAIL_FROM / MAIL_FROM_NAME
 * değişkenleri bu sabiti EZEMEZ (kullanıcı kararı).
 */
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailResult {
  success: boolean;
  /** Başarısızsa operatörün anlayacağı sebep (kimlik bilgisi İÇERMEZ). */
  message?: string;
  /** Yapılandırma eksik → çağıran maili kuyrukta bırakmalıdır. */
  configurationMissing?: boolean;
  retryable?: boolean;
}

export function passwordSetupUrl(configured = process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL): URL | null {
  try {
    if (!configured) return null;
    const url = new URL(configured);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return new URL('/reset-password', url);
  } catch { return null; }
}

export function companyPasswordSetupMail(fullName: string, username: string, companyName: string, link: URL) {
  const subject = 'isbey.com.tr şifre oluşturma bağlantısı';
  const text = [`Sayın ${fullName},`, '', `${companyName} için İŞBEY CLOUD yönetici hesabınız oluşturuldu.`,
    `Kullanıcı adınız: ${username}`, '', 'Şifrenizi 24 saat içinde bu tek kullanımlık bağlantıyla oluşturun.', link.toString(), '', 'İŞBEY CLOUD'].join('\n');
  const html = `<html lang="tr"><body style="font-family:Arial,sans-serif;color:#202b3d"><h2>İŞBEY CLOUD hesabınız hazır</h2>
    <p>Sayın ${escapeHtml(fullName)}, ${escapeHtml(companyName)} için yönetici hesabınız oluşturuldu.</p>
    <p>Kullanıcı adınız <strong>${escapeHtml(username)}</strong></p>
    <p><a href="${escapeHtml(link.toString())}">Şifrenizi oluşturun</a></p><p>Bağlantı 24 saat geçerlidir ve bir kez kullanılabilir.</p></body></html>`;
  return { subject, text, html };
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
}

/**
 * 2026-12-17 — GÖNDERİCİ KİMLİĞİ SABİT (kullanıcı kararı):
 * "giden maillerin hepsi noreply@isbey.com.tr'den gitsin, gönderici adı da
 * hepsi İŞBEY CLOUD olarak yazsın".
 * TÜM giden e-postalar (kayıt doğrulama, şifre bağlantısı, 2FA kodu, hesap
 * kurulumu, kuyruk) bu tek sabitten geçer — SMTP_USER/MAIL_FROM farklı olsa
 * bile. Kullanıcı adı (auth) yine SMTP_USER'dan gelir; yalnız GÖRÜNEN
 * gönderici (from) sabittir.
 */
export const MAIL_SENDER = {
  address: 'noreply@isbey.com.tr',
  name: 'İŞBEY CLOUD',
} as const;

/** Görünen gönderici başlığı: `"İŞBEY CLOUD" <noreply@isbey.com.tr>`. */
export function mailFromHeader(): string {
  return `"${MAIL_SENDER.name}" <${MAIL_SENDER.address}>`;
}

// Hostinger, MAIL FROM komutunda oturum açan posta kutusunu doğrular.
// Alıcının gördüğü From başlığı sabittir. Teknik iade adresi yalnızca
// İŞBEY alan adına ait, tek bir posta kutusuysa SMTP hesabından alınır.
export function smtpEnvelope(config: Pick<SmtpConfig, 'user'>, to: string) {
  const from = /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@isbey\.com\.tr$/i.test(config.user)
    ? config.user : MAIL_SENDER.address;
  return { from, to: [to] };
}

/**
 * `.env`'den SMTP yapılandırmasını okur. Eksikse `null` döner —
 * varsayılan/fallback sunucu ASLA uydurulmaz.
 * NOT: `from`/`fromName` .env'den DEĞİL, `MAIL_SENDER` sabitinden gelir.
 */
export function readSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = (env.SMTP_HOST || '').trim();
  const user = (env.SMTP_USER || '').trim();
  const pass = env.SMTP_PASS || '';
  if (!host || !user || !pass) return null;

  const port = Number(env.SMTP_PORT || 465);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;

  // SMTP_SECURE tanımsızsa porta göre karar verilir (465 → TLS, 587 → STARTTLS).
  // Bu bir "uydurma sunucu" değil, protokol kuralıdır.
  const secure = env.SMTP_SECURE != null && env.SMTP_SECURE !== ''
    ? env.SMTP_SECURE === 'true'
    : port === 465;

  return { host, port, secure, user, pass, from: MAIL_SENDER.address, fromName: MAIL_SENDER.name };
}

let cachedTransporter: { key: string; pass: string; transporter: Transporter } | null = null;

function getTransporter(config: SmtpConfig): Transporter {
  // 2026-12-01: TEST KANCASI. `sendMail` statik import edildiği için onu
  // yamalamak işe yaramıyor; transport üretimi ise HER ÇAĞRIDA buradan geçer.
  if (testSendMail) {
    return { sendMail: async (o: any) => {
      const r = await testSendMail!({ to: String(o.to || ''), subject: String(o.subject || ''), text: String(o.text || ''), html: o.html ? String(o.html) : undefined });
      if (!r.success) throw Object.assign(new Error(r.message || 'test gönderim hatası'), { responseCode: 550 });
      return { accepted: [o.to], rejected: [] };
    } } as unknown as Transporter;
  }
  const key = `${config.host}:${config.port}:${config.secure}:${config.user}`;
  if (cachedTransporter?.key === key && cachedTransporter.pass === config.pass) return cachedTransporter.transporter;
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: { user: config.user, pass: config.pass },
  });
  cachedTransporter = { key, pass: config.pass, transporter };
  return transporter;
}

/** Test/izolasyon için taşıyıcı önbelleğini temizler. */
export function resetMailTransporter(): void {
  cachedTransporter = null;
}

/**
 * Tek bir mail gönderir. Hata ASLA yutulmaz; çağıran gerçek sonucu görür.
 */
/**
 * 2026-12-01 — TEST GÖNDERİM KANCASI (yalnız test).
 * ================================================
 * E2E sunucusu gerçek SMTP'ye ÇIKMAMALIDIR (ne gerçek müşteriye ne de
 * çözümlenemeyen bir konağa). `nodemailer.createTransport`'u yamalamak
 * İŞE YARAMADI çünkü bu modül ESM bağlaması kullanıyor; bu yüzden taklit
 * SERVİS düzeyinde yapılır.
 *
 * GÜVENLİK: `__setTestSendMail` YALNIZ `NODE_ENV=test` iken etkili olur.
 * Üretimde çağrılsa bile yok sayılır ve gerçek taşıyıcı kullanılır.
 */
let testSendMail: ((m: MailMessage) => Promise<MailResult>) | null = null;
export function __setTestSendMail(fn: ((m: MailMessage) => Promise<MailResult>) | null): void {
  if (process.env.NODE_ENV !== 'test') return;   // üretimde DEVRE DIŞI
  testSendMail = fn;
}

export async function sendMail(message: MailMessage, env: NodeJS.ProcessEnv = process.env): Promise<MailResult> {
  // TEST KANCASI EN BAŞTA: yapılandırma/doğrulama kontrollerinden ÖNCE.
  // (2026-12-01'de ölçüldü: kanca yalnız `getTransporter` içinde olduğu için
  // SMTP yapılandırması boşken `configurationMissing` erken dönüşü yapılıyor
  // ve kanca HİÇ çağrılmıyordu → E2E'de kod üretilemiyordu.)
  if (testSendMail) return testSendMail(message);
  const config = readSmtpConfig(env);
  if (!config) {
    return {
      success: false,
      configurationMissing: true,
      message: 'SMTP yapılandırması eksik (SMTP_HOST/SMTP_USER/SMTP_PASS). Mail kuyrukta bekletildi.',
    };
  }

  if (!message.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to)) {
    return { success: false, message: 'Geçersiz alıcı e-posta adresi.' };
  }

  try {
    const result = await getTransporter(config).sendMail({
      from: mailFromHeader(),
      envelope: smtpEnvelope(config, message.to),
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    const accepted = Array.isArray(result.accepted) && result.accepted.some((to: unknown) =>
      typeof to === 'string' && to.toLowerCase() === message.to.toLowerCase());
    return accepted ? { success: true } : { success: false, message: 'SMTP sunucusu alıcıyı kabul etmedi.' };
  } catch (err: any) {
    const responseCode = Number(err?.responseCode);
    const retryable = (responseCode >= 400 && responseCode < 500)
      || (['ECONNECTION', 'EDNS', 'ETIMEDOUT'].includes(err?.code) && err?.command === 'CONN');
    return { success: false, retryable, message: Number.isInteger(responseCode) && responseCode >= 400 && responseCode < 600
      ? `SMTP gönderimi kabul etmedi (${responseCode}).` : 'SMTP gönderimi doğrulanamadı.' };
  }
}

/** Kayıt sonrası otomatik şifre bilgilendirmesi (düz metin + HTML). */
export function registrationPasswordMail(input: {
  fullName: string;
  username: string;
  password: string;
  companyName: string;
  trialEndsAt: string;
  loginUrl: string;
}): { subject: string; text: string; html: string } {
  const bitis = new Date(input.trialEndsAt).toLocaleDateString('tr-TR');
  const subject = `İŞBEY CLOUD hesabınız hazır — ${input.companyName}`;
  const text = [
    `Sayın ${input.fullName},`,
    '',
    `İŞBEY CLOUD hesabınız oluşturuldu. 14 günlük deneme süreniz ${bitis} tarihinde sona erecek.`,
    '',
    `Firma: ${input.companyName}`,
    `Kullanıcı adı: ${input.username}`,
    `Geçici şifre: ${input.password}`,
    '',
    `Giriş adresi: ${input.loginUrl}`,
    '',
    'Güvenliğiniz için ilk girişten sonra şifrenizi değiştirmenizi öneririz.',
    'Deneme süreniz boyunca ön muhasebe modüllerini serbestçe kullanabilirsiniz.',
    'Süre sonunda e-Dönüşüm tercihinizi seçmeniz istenecektir.',
    '',
    'İŞBEY CLOUD',
  ].join('\n');

  const html = `<!doctype html><html lang="tr"><body style="margin:0;padding:24px;background:#f5f6f8;font-family:'Segoe UI',Arial,sans-serif;color:#1f2937">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px">
    <h2 style="margin:0 0 16px;font-size:20px">İŞBEY CLOUD hesabınız hazır</h2>
    <p style="margin:0 0 16px">Sayın ${escapeHtml(input.fullName)}, hesabınız oluşturuldu. 14 günlük deneme süreniz <strong>${escapeHtml(bitis)}</strong> tarihinde sona erecek.</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 20px;font-size:14px">
      <tr><td style="padding:8px 0;color:#6b7280">Firma</td><td style="padding:8px 0;font-weight:600">${escapeHtml(input.companyName)}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">Kullanıcı adı</td><td style="padding:8px 0;font-weight:600">${escapeHtml(input.username)}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">Geçici şifre</td><td style="padding:8px 0;font-weight:600;letter-spacing:1px">${escapeHtml(input.password)}</td></tr>
    </table>
    <p style="margin:0 0 20px"><a href="${escapeHtml(input.loginUrl)}" style="display:inline-block;background:#0066cc;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600">Sisteme Giriş Yap</a></p>
    <p style="margin:0 0 8px;font-size:13px;color:#6b7280">Güvenliğiniz için ilk girişten sonra şifrenizi değiştirmenizi öneririz.</p>
    <p style="margin:0;font-size:13px;color:#6b7280">Deneme süreniz boyunca ön muhasebe modüllerini serbestçe kullanabilirsiniz. Süre sonunda e-Dönüşüm tercihinizi seçmeniz istenecektir.</p>
  </div></body></html>`;

  return { subject, text, html };
}

/**
 * 2026-12-01 — ÜYELİK E-POSTA DOĞRULAMA KODU.
 *
 * ÖNEMLİ: Bu e-postada ŞİFRE YOKTUR. Kullanıcı şifresini kayıt formunda kendisi
 * belirler; şifre hiçbir e-postaya, loga veya doğrulama dosyasına yazılmaz.
 * Ayrıca kodun kendisi de loglanmaz — yalnız e-posta gövdesinde taşınır.
 */
export function registrationVerificationMail(input: {
  fullName: string;
  code: string;
  companyName: string;
  expiresMinutes: number;
  verifyUrl: string;
}): { subject: string; text: string; html: string } {
  const subject = `İŞBEY CLOUD — E-posta doğrulama kodunuz: ${input.code}`;
  const text = [
    `Sayın ${input.fullName},`,
    '',
    `İŞBEY CLOUD hesabınız oluşturuldu. E-posta adresinizi doğrulamak için aşağıdaki kodu girin.`,
    '',
    `Doğrulama kodu: ${input.code}`,
    '',
    `Kod ${input.expiresMinutes} dakika geçerlidir ve yalnız bir kez kullanılabilir.`,
    `Firma: ${input.companyName}`,
    '',
    `Kod giriş ekranı: ${input.verifyUrl}`,
    '',
    'Bu kaydı siz yapmadıysanız bu e-postayı dikkate almayın; hesap doğrulanmadığı sürece kullanılamaz.',
    '',
    'İŞBEY CLOUD',
  ].join('\n');

  const html = `<!doctype html><html lang="tr"><body style="margin:0;padding:24px;background:#f5f6f8;font-family:'Segoe UI',Arial,sans-serif;color:#1f2937">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px">
    <h2 style="margin:0 0 16px;font-size:20px">E-posta adresinizi doğrulayın</h2>
    <p style="margin:0 0 20px">Sayın ${escapeHtml(input.fullName)}, İŞBEY CLOUD hesabınız oluşturuldu. Aşağıdaki kodu girerek devam edin.</p>
    <div style="margin:0 0 20px;padding:18px;background:#f3f4f6;border-radius:10px;text-align:center">
      <div style="font-size:13px;color:#6b7280;margin-bottom:6px">Doğrulama kodu</div>
      <div style="font-size:34px;font-weight:700;letter-spacing:10px;font-family:Consolas,monospace">${escapeHtml(input.code)}</div>
    </div>
    <p style="margin:0 0 20px;font-size:13px;color:#6b7280">Kod <strong>${input.expiresMinutes} dakika</strong> geçerlidir ve yalnız bir kez kullanılabilir.</p>
    <p style="margin:0 0 20px"><a href="${escapeHtml(input.verifyUrl)}" style="display:inline-block;background:#0066cc;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600">Doğrulama ekranını aç</a></p>
    <p style="margin:0;font-size:13px;color:#6b7280">Bu kaydı siz yapmadıysanız bu e-postayı dikkate almayın; hesap doğrulanmadığı sürece kullanılamaz.</p>
  </div></body></html>`;

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

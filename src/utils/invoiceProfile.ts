// Otomatik geçiş yalnızca standart senaryolar arasında yapılır.
export function isSpecialInvoiceProfile(profile?: string) {
  return !!profile && !['TICARIFATURA', 'TEMELFATURA', 'EARSIVFATURA'].includes(profile);
}

export function recipientProfileError(profile?: string, registered?: boolean | null) {
  return registered === false && isSpecialInvoiceProfile(profile)
    ? 'Alıcı e-Fatura mükellefi değil. Seçilen özel senaryo kullanılamaz. e-Arşiv Fatura seçin veya alıcıyı değiştirin.'
    : '';
}

export function profileAfterCheck<T extends string>(profile: T, registered: boolean) {
  if (isSpecialInvoiceProfile(profile)) return profile;
  if (!registered) return 'EARSIVFATURA' as const;
  return profile === 'EARSIVFATURA' ? 'TICARIFATURA' as const : profile;
}

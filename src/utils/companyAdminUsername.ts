export function companyAdminUsername(fullName: string): string {
  return fullName.trim().toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 48).replace(/\.$/, '');
}

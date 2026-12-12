// Only the company identifier is broadcast; credentials never leave the save request.
export const HIZLI_CONNECTION_SAVED = 'isbey:hizli-connection-saved';

export function notifyHizliConnectionSaved(companyId: string) {
  window.dispatchEvent(new CustomEvent(HIZLI_CONNECTION_SAVED, { detail: { companyId } }));
}

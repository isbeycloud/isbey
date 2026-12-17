export function workspaceKey(userId?: string, tenantId?: string) {
  return userId && tenantId ? `isbey.workspace.v1.${encodeURIComponent(userId)}:${encodeURIComponent(tenantId)}` : undefined;
}

export function readWorkspaceValue(key?: string): unknown {
  if (!key) return undefined;
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function writeWorkspaceValue(key: string | undefined, value: unknown) {
  if (!key) return;
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current workspace remains usable when the browser cannot save it.
  }
  // 2026-12-17: Tercih değişimini açık ekranlara duyur (komut paletinden aynı
  // görünüm içinde alt sekme açmak için). Zararsız; dinlemeyen bileşen etkilenmez.
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try { window.dispatchEvent(new CustomEvent('isbey-workspace-preference', { detail: { key, value } })); } catch { /* ignore */ }
  }
}

type WorkspaceLocation = { view: string; hizliSection?: string | null; form?: string };

function asWorkspaceLocation(value: unknown): WorkspaceLocation | undefined {
  if (!value || typeof value !== 'object') return;
  const location = value as Partial<WorkspaceLocation>;
  if (typeof location.view !== 'string' ||
      (location.hizliSection != null && typeof location.hizliSection !== 'string') ||
      (location.form !== undefined && typeof location.form !== 'string')) return;
  return location as WorkspaceLocation;
}

export function readWorkspaceLocation(scope?: string) {
  if (!scope) return;
  const entry = window.history.state?.isbeyWorkspace;
  const current = entry?.scope === scope ? asWorkspaceLocation(entry.location) : undefined;
  return current ?? asWorkspaceLocation(readWorkspaceValue(`${scope}.location`));
}

export function writeWorkspaceLocation(scope: string, location: WorkspaceLocation) {
  const entry = window.history.state?.isbeyWorkspace;
  if (entry?.scope === scope && entry.location?.view === location.view &&
      entry.location?.hizliSection === location.hizliSection && entry.location?.form === location.form) return;
  // Reload restores this tab first. The account-wide value is a fallback on a new tab or session.
  try {
    window.history.replaceState({ ...window.history.state, isbeyWorkspace: { scope, location } }, '');
  } catch { /* Account-wide storage still works when history is unavailable. */ }
  writeWorkspaceValue(`${scope}.location`, location);
}

import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../services/api';
import { activeInvoiceCard } from '../utils/invoiceCardMatching';
import { readWorkspaceValue, workspaceKey, writeWorkspaceValue } from '../utils/workspaceMemory';

export function useWorkspaceDraft<T extends object>(name: string, open: boolean, value: T, hasWork: boolean) {
  const { user, activeTenant } = useAuth();
  const scope = workspaceKey(user?.id, activeTenant?.id);
  const key = scope ? `${scope}.draft.${name}` : undefined;
  const editingKey = useRef<string | undefined>(undefined);
  const [restored, setRestored] = useState(false);
  const [canKeep, setCanKeep] = useState(true);

  useLayoutEffect(() => {
    if (!open) editingKey.current = undefined;
    else if (key && key === editingKey.current) writeWorkspaceValue(key, hasWork ? value : undefined);
  });

  const start = (restore: (draft: T) => void) => {
    editingKey.current = key;
    setCanKeep(true);
    const saved = readWorkspaceValue(key);
    const available = !!saved && typeof saved === 'object' && !Array.isArray(saved);
    setRestored(available);
    if (available) restore(saved as T);
  };

  const clear = () => {
    editingKey.current = undefined;
    writeWorkspaceValue(key, undefined);
    setRestored(false);
    setCanKeep(false);
  };

  const keepIfRejected = (error: unknown) => {
    // A lost response can belong to a successful transaction. Only put the
    // draft back when the API definitively rejected the request.
    const insufficientStock = error instanceof ApiError && error.code === 'INSUFFICIENT_STOCK';
    if (error instanceof ApiError && error.status && error.status >= 400 && error.status < 500 &&
        (insufficientStock || (error.status !== 408 && error.status !== 409 && error.status !== 429))) {
      editingKey.current = key;
      setCanKeep(true);
      if (hasWork) writeWorkspaceValue(key, value);
    }
  };

  return { start, clear, keepIfRejected, restored, canKeep };
}

export async function loadDraftCustomer(id: string) {
  const { customer } = await api.getCustomer(id);
  if (!activeInvoiceCard(customer)) throw new Error('Cari kartı etkin değil.');
  return customer;
}

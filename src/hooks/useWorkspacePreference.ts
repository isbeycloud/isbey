import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { readWorkspaceValue, workspaceKey, writeWorkspaceValue } from '../utils/workspaceMemory';

export function useWorkspacePreference<T extends string>(name: string, choices: readonly T[], fallback: T) {
  const { user, activeTenant } = useAuth();
  const scope = workspaceKey(user?.id, activeTenant?.id);
  const key = scope ? `${scope}.preference.${name}` : undefined;
  const [value, setValue] = useState<T>(() => {
    const saved = readWorkspaceValue(key);
    return typeof saved === 'string' && choices.includes(saved as T) ? saved as T : fallback;
  });
  // 2026-12-17: Komut paleti aynı görünüm içindeyken alt sekmeye yönlendirir.
  // Tercih yazıldığında (aynı sekme) bileşen değeri güncellenir.
  useEffect(() => {
    if (!key || typeof window === 'undefined') return;
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: unknown }>).detail;
      if (!detail || detail.key !== key) return;
      const next = detail.value;
      if (typeof next === 'string' && choices.includes(next as T)) setValue(next as T);
    };
    window.addEventListener('isbey-workspace-preference', onChange);
    return () => window.removeEventListener('isbey-workspace-preference', onChange);
  }, [key, choices]);
  const select = (next: T) => {
    writeWorkspaceValue(key, next);
    setValue(next);
  };
  return [choices.includes(value) ? value : fallback, select] as const;
}

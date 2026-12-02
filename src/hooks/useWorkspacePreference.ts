import { useState } from 'react';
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
  const select = (next: T) => {
    writeWorkspaceValue(key, next);
    setValue(next);
  };
  return [choices.includes(value) ? value : fallback, select] as const;
}

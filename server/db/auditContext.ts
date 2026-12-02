import { AsyncLocalStorage } from 'node:async_hooks';

export const requestAuditContext = new AsyncLocalStorage<{ recorded: boolean }>();

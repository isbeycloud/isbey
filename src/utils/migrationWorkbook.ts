export type MigrationCell = string | number | null;

export interface MigrationTable {
  columns: string[];
  rows: MigrationCell[][];
}

export type MigrationWorksheet = {
  name: string;
} & ({ table: MigrationTable } | { error: string });

export type MigrationWorkbookResult = { worksheets: MigrationWorksheet[] } | { error: string };

const numberFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 15 });

export function migrationNumberText(value: number, monetary: boolean): string {
  const text = numberFormat.format(value);
  // The text amount parser uses a three-digit suffix as thousands grouping.
  return monetary && /\.\d{3}$/.test(text) ? text + '0' : text;
}

export function readMigrationWorkbook(file: File, signal: AbortSignal): Promise<MigrationWorksheet[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./migrationWorkbook.worker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const fail = (reason: unknown) => { cleanup(); reject(reason); };
    const abort = () => fail(signal.reason);
    const timeout = setTimeout(() => fail(new Error('Excel dosyası zamanında okunamadı. Dosyayı daha küçük tablolara bölün.')), 15000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<MigrationWorkbookResult>) => {
      cleanup();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.worksheets);
    };
    worker.onerror = () => fail(new Error('Excel okuyucusu yüklenemedi.'));
    worker.postMessage(file);
  });
}

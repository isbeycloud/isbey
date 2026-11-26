const DAY_MS = 86_400_000;

export type InvoiceDateRange = { startDate: string; endDate: string };

export const todayInTurkey = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());

export function recentInvoiceDates(days: number): InvoiceDateRange {
  const endDate = todayInTurkey();
  return { startDate: new Date(Date.parse(endDate) - (days - 1) * DAY_MS).toISOString().slice(0, 10), endDate };
}

export function invoiceDateWindows(startDate: string, endDate: string): InvoiceDateRange[] {
  const start = Date.parse(startDate);
  const end = Date.parse(endDate);
  const days = (end - start) / DAY_MS + 1;
  const format = (time: number) => new Date(time).toISOString().slice(0, 10);
  if (!Number.isFinite(days) || days < 1 || format(start) !== startDate || format(end) !== endDate) {
    throw new Error('Başlangıç ve bitiş tarihlerini kontrol edin.');
  }
  if (days > 366) throw new Error('Bir sorguda en fazla 366 günlük dönem seçin.');

  const windows: InvoiceDateRange[] = [];
  for (let cursor = start; cursor <= end; cursor += 90 * DAY_MS) {
    windows.push({ startDate: format(cursor), endDate: format(Math.min(end, cursor + 89 * DAY_MS)) });
  }
  return windows;
}

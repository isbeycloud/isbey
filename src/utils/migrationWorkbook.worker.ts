import { unzipSync } from 'fflate';
import { read, SSF, utils, type CellObject, type WorkSheet } from 'xlsx';
import { migrationLimit } from '../types/programMigration';
import type { MigrationCell, MigrationTable, MigrationWorkbookResult, MigrationWorksheet } from './migrationWorkbook';

const maxColumns = 150;
const maxExpandedBytes = 32 * 1024 * 1024;
const numberText = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 15 });

function inspectArchive(bytes: Uint8Array) {
  let totalSize = 0;
  let entryCount = 0;
  unzipSync(bytes, { filter: ({ originalSize }) => {
    totalSize += originalSize;
    entryCount++;
    if (totalSize > maxExpandedBytes || entryCount > 1024) {
      throw new Error('Excel dosyası açıldığında çok büyüyor. Dosyayı daha küçük tablolara bölün.');
    }
    return false;
  } });
}

function cellValue(cell: CellObject, date1904: boolean): MigrationCell {
  if (cell.t === 'e') return null;
  if (cell.v == null) return cell.f ? null : '';
  if (typeof cell.v !== 'number') return String(cell.v).trim();

  const format = String(cell.z ?? '');
  if (SSF.is_date(format)) {
    const date = SSF.parse_date_code(cell.v, { date1904 });
    if (!date) return null;
    return [String(date.y).padStart(4, '0'), String(date.m).padStart(2, '0'), String(date.d).padStart(2, '0')].join('-');
  }
  if (format.replace(/"[^"]*"|\\./g, '').includes('%')) return Number(numberText.format(cell.v * 100));
  if (Number.isInteger(cell.v) && /^0\d+$/.test(cell.w ?? '') && Number(cell.w) === cell.v) return cell.w!;
  return cell.v;
}

function worksheetTable(sheet: WorkSheet, date1904: boolean): MigrationTable {
  const cellsByRow = new Map<number, Map<number, MigrationCell>>();
  let firstCol = Infinity;
  let lastCol = -1;
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    const value = cellValue(cell as CellObject, date1904);
    if (value === '') continue;
    const { r, c } = utils.decode_cell(address);
    let row = cellsByRow.get(r);
    if (!row) {
      row = new Map();
      cellsByRow.set(r, row);
      if (cellsByRow.size > migrationLimit + 1) throw new Error(`Bir seferde en fazla ${migrationLimit} veri satırı aktarılabilir.`);
    }
    row.set(c, value);
    firstCol = Math.min(firstCol, c);
    lastCol = Math.max(lastCol, c);
    if (lastCol - firstCol + 1 > maxColumns) throw new Error(`En fazla ${maxColumns} sütun aktarılabilir.`);
  }

  if (cellsByRow.size < 2 || lastCol <= firstCol) throw new Error('Başlık satırı ve en az bir veri satırı içeren bir çalışma sayfası seçin.');
  const [header, ...entries] = [...cellsByRow.entries()].sort(([a], [b]) => a - b);
  const columns = Array.from({ length: lastCol - firstCol + 1 }, (_, i) => String(header[1].get(firstCol + i) ?? ''));
  const rows = entries.map(([, values]) => {
    const row: MigrationCell[] = [];
    for (const [column, value] of values) row[column - firstCol] = value;
    return row;
  });
  return { columns, rows };
}

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let result: MigrationWorkbookResult;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      inspectArchive(bytes);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Excel dosyası')) throw error;
      throw new Error('Geçerli bir .xlsx dosyası seçin.');
    }
    const book = read(bytes, { cellNF: true, cellHTML: false, sheetStubs: true });
    if (book.bookType !== 'xlsx') throw new Error('Geçerli bir .xlsx dosyası seçin.');
    const date1904 = !!book.Workbook?.WBProps?.date1904;
    const worksheets: MigrationWorksheet[] = book.SheetNames.filter((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden)
      .map(name => {
        try { return { name, table: worksheetTable(book.Sheets[name], date1904) }; }
        catch (error) { return { name, error: error instanceof Error ? error.message : 'Çalışma sayfası okunamadı.' }; }
      });
    if (!worksheets.length) throw new Error('Excel dosyasında görünür bir çalışma sayfası bulunamadı.');
    result = { worksheets };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : 'Excel dosyası okunamadı.' };
  }
  self.postMessage(result);
};

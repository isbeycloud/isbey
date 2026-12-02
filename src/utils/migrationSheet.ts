import { migrationLimit } from '../types/programMigration';

export const migrationHeaderKey = (value: string) => value.normalize('NFKD').toLowerCase().replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');

export function readMigrationSheet(text: string) {
  const input = text.replace(/^\uFEFF/, '').trimEnd();
  if (!input || input.length > 2_000_000) throw new Error('En fazla 2 MB büyüklüğünde bir tablo girin.');
  const header = input.split(/\r?\n/, 1)[0].replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = header.includes('\t') ? '\t' : header.includes(';') ? ';' : ',';
  const output: string[][] = [];
  let cells: string[] = [], cell = '', quoted = false, quoteClosed = false;
  const flushCell = () => { cells.push(cell.trim()); cell = ''; quoteClosed = false; };
  const flushRow = () => {
    if (cells.some(Boolean)) output.push(cells);
    if (output.length > migrationLimit + 1) throw new Error(`Bir seferde en fazla ${migrationLimit} veri satırı aktarılabilir.`);
    cells = [];
  };
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') { quoted = false; quoteClosed = true; }
      else cell += char;
    } else if (char === delimiter || char === '\n' || char === '\r') {
      flushCell();
      if (char !== delimiter) {
        flushRow();
        if (char === '\r' && input[index + 1] === '\n') index++;
      }
    } else if (quoteClosed) {
      if (!/\s/.test(char)) throw new Error('Kapanış tırnağından sonra geçersiz karakter var.');
    } else if (char === '"' && !cell) quoted = true;
    else cell += char;
  }
  if (quoted) throw new Error('Dosyada kapanmamış bir tırnak var.');
  flushCell(); flushRow();
  const [columns, ...rows] = output;
  if (!rows.length || columns.length < 2 || columns.length > 150) throw new Error('Başlık satırı ve en az bir veri satırı içeren bir tablo kullanın.');
  if (rows.some(row => row.length > columns.length)) throw new Error('Bazı satırlarda başlıktan daha fazla sütun var. Ayraç ve tırnakları kontrol edin.');
  return { columns, rows };
}

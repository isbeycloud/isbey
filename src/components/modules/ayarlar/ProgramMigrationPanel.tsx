import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, FileUp } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { api, ApiError } from '../../../services/api';
import type { Warehouse } from '../../../types';
import { migrationFields, migrationLimit, type MigrationInput, type MigrationKind, type MigrationPreview, type MigrationSource } from '../../../types/programMigration';
import { migrationHeaderKey, readMigrationSheet } from '../../../utils/migrationSheet';

export function useMigrationKinds(): MigrationKind[] {
  const { user, can, canAccessModule } = useAuth();
  const permitted = (resource: string, module: string) => user?.permissionCodes
    ? user.permissionCodes.some(code => ['*', `${resource}.*`, `${resource}.create`].includes(code)) : can('add', module);
  const kinds: MigrationKind[] = [];
  if (canAccessModule('cari') && permitted('customers', 'CARI')) kinds.push('customers');
  if (canAccessModule('stok') && permitted('products', 'STOK')) kinds.push('products');
  return kinds;
}

type Sheet = ReturnType<typeof readMigrationSheet>;
const labels = { customers: 'Cari kartlar ve devir bakiyeleri', products: 'Stok kartları ve açılış stokları' };
const states = { ready: 'Hazır', duplicate: 'Mükerrer', error: 'Kontrol gerekli' };

export function ProgramMigrationPanel({ kinds }: { kinds: MigrationKind[] }) {
  const { activeTenantId: tenantId, triggerRefresh } = useApp();
  const [source, setSource] = useState<MigrationSource>('logo');
  const [kind, setKind] = useState(kinds[0]);
  const [raw, setRaw] = useState('');
  const [sheet, setSheet] = useState<Sheet>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [date, setDate] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }));
  const [warehouses, setWarehouses] = useState<Warehouse[]>();
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouseError, setWarehouseError] = useState('');
  const [warehouseRetry, setWarehouseRetry] = useState(0);
  const [preview, setPreview] = useState<{ input: MigrationInput; data: MigrationPreview }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [imported, setImported] = useState<number>();
  const active = useRef<AbortController | undefined>(undefined);
  const fields: [string, readonly string[]][] = Object.entries(migrationFields[kind]);
  const titleField = kind === 'customers' ? 'title' : 'name';
  const templateName = kind === 'customers' ? 'cari-hesap-aktarim-sablonu.csv' : 'urun-aktarim-sablonu.csv';
  const templateCsv = `\uFEFF${fields.map(([, names]) => names[0]).join(';')}\r\n`;
  const used = Object.values(mapping).filter(Boolean);
  const mapValid = !!mapping.code && !!mapping[titleField] && used.length === new Set(used).size;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (kind !== 'products') return;
    let mounted = true;
    setWarehouseError('');
    api.getProductMeta().then(result => {
      if (mounted) {
        setWarehouses(result.warehouses);
        setWarehouseId(current => result.warehouses.some(row => row.id === current) ? current : result.warehouses.length === 1 ? result.warehouses[0].id : '');
      }
    }).catch(() => { if (mounted) setWarehouseError('Depolar alınamadı.'); });
    return () => { mounted = false; };
  }, [kind, warehouseRetry]);

  const reset = () => { setPreview(undefined); setImported(undefined); setError(''); };
  const newTable = (value: string) => { setRaw(value); setSheet(undefined); reset(); };
  const loadSheet = () => {
    reset();
    try {
      const table = readMigrationSheet(raw);
      const columns = table.columns.map(migrationHeaderKey);
      const guessed: Record<string, string> = {};
      for (const [field, names] of fields) {
        const matches = columns.flatMap((column, index) => names.some(name => migrationHeaderKey(name) === column) ? [String(index)] : []);
        if (matches.length === 1 && !Object.values(guessed).includes(matches[0])) guessed[field] = matches[0];
      }
      setMapping(guessed);
      setSheet(table);
    } catch (reason) { setError((reason as Error).message); }
  };

  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setError('');
    try { await work(controller.signal); }
    catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 409) setPreview(undefined);
      setError((reason as Error).message);
    } finally {
      active.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const check = () => void run(async signal => {
    if (!sheet || !tenantId || !date || !mapValid) return;
    const rows = sheet.rows.map(cells => Object.fromEntries(Object.entries(mapping).filter(([, col]) => col !== '')
      .map(([field, col]) => [field, cells[Number(col)] ?? ''])));
    const input: MigrationInput = { source, tenantId, rows, date, warehouseId: kind === 'products' ? warehouseId : undefined };
    const data = await api.previewProgramMigration(kind, input, signal);
    if (!signal.aborted) setPreview({ input, data });
  });
  const apply = () => void run(async signal => {
    if (!preview) return;
    const result = await api.applyProgramMigration(kind, preview.input, preview.data.revision);
    if (!signal.aborted) { setImported(result.imported); setPreview(undefined); triggerRefresh(); }
  });

  return <section aria-label="Programdan Geçiş" style={{ padding: 16, background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)' }}>
    <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 16px' }}><FileUp size={18} /> Programdan Geçiş</h2>
    <div>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="form-grid-2">
          <label className="form-group"><span className="form-label">Kaynak program</span>
            <select className="form-select" value={source} onChange={event => { setSource(event.target.value as MigrationSource); reset(); }}>
              <option value="logo">Logo GO / Tiger</option><option value="other">Diğer program (CSV / Excel)</option>
            </select>
          </label>
          <label className="form-group"><span className="form-label">Aktarılacak kayıtlar</span>
            <select className="form-select" value={kind} onChange={event => { setKind(event.target.value as MigrationKind); setSheet(undefined); reset(); }}>
              {kinds.map(value => <option key={value} value={value}>{labels[value]}</option>)}
            </select>
          </label>
        </div>
        <p>{source === 'logo' ? 'Logo’dan cari hesap veya malzeme listesini başlıklarıyla Excel’e kopyalayın.' : 'Kaynak programdaki listeyi başlıklarıyla Excel’e kopyalayın.'} Excel’den yapıştırın veya CSV/TSV dosyası seçin. Bir seferde en fazla {migrationLimit.toLocaleString('tr-TR')} satır işlenir.</p>
        <div style={{ marginBlock: '12px' }}>
          <a className="btn btn-secondary" href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv)}`} download={templateName}>
            <Download size={14} /> {kind === 'customers' ? 'Cari Hesap Şablonunu İndir (CSV)' : 'Ürün Şablonunu İndir (CSV)'}
          </a>
          <p>Başlıkları koruyun. Kod ve {kind === 'customers' ? 'unvan' : 'ürün adı'} alanları zorunludur.</p>
        </div>
        <label className="form-group"><span className="form-label">CSV veya TSV dosyası</span>
          <input className="form-input" type="file" accept=".csv,.tsv,.txt" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void run(async signal => {
              if (file.size > 2_000_000 || !/\.(csv|tsv|txt)$/i.test(file.name)) throw new Error('En fazla 2 MB boyutunda CSV veya TSV dosyası seçin.');
              const bytes = new Uint8Array(await file.arrayBuffer());
              let text: string;
              if (bytes[0] === 255 && bytes[1] === 254) text = new TextDecoder('utf-16le').decode(bytes);
              else if (bytes[0] === 254 && bytes[1] === 255) text = new TextDecoder('utf-16be').decode(bytes);
              else {
                try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
                catch { text = new TextDecoder('windows-1254').decode(bytes); }
              }
              if (!signal.aborted) newTable(text);
            });
          }} />
        </label>
        <label className="form-group"><span className="form-label">Tablo verisi</span>
          <textarea className="form-textarea" rows={5} value={raw} onChange={event => newTable(event.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary" disabled={!raw.trim()} onClick={loadSheet}>Sütunları Eşleştir <ArrowRight size={14} /></button>
        {sheet && <section aria-label="Sütun eşleştirme" style={{ marginTop: 16 }}>
          <h3>Sütun eşleştirme</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: '0 12px' }}>
            {fields.map(([field, aliases]) => <label key={field} className="form-group"><span className="form-label">{aliases[0]}{field === 'code' || field === titleField ? ' *' : ''}</span>
              <select className="form-select" value={mapping[field] ?? ''} onChange={event => { setMapping(old => ({ ...old, [field]: event.target.value })); reset(); }}>
                <option value="">Sütun seçin</option>
                {sheet.columns.map((column, index) => <option key={index} value={String(index)}>{index + 1} · {column || 'Başlıksız'}</option>)}
              </select>
            </label>)}
          </div>
          {!mapValid && <p>Kod ve ad sütunlarını seçin. Her kaynak sütunu bir kez kullanılabilir.</p>}
          <div className="form-grid-2">
            <label className="form-group"><span className="form-label">Devir tarihi</span>
              <input className="form-input" type="date" value={date} onChange={event => { setDate(event.target.value); reset(); }} />
            </label>
            {kind === 'products' && <label className="form-group"><span className="form-label">Hedef depo</span>
              <select className="form-select" value={warehouseId} onChange={event => { setWarehouseId(event.target.value); reset(); }}>
                <option value="">{warehouses ? 'Depo seçin' : 'Depolar yükleniyor…'}</option>
                {warehouses?.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
              </select>
            </label>}
          </div>
          {kind === 'products' && warehouseError && <p role="alert">{warehouseError} <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWarehouseRetry(value => value + 1)}>Tekrar dene</button></p>}
          <button type="button" className="btn btn-secondary" disabled={!mapValid || !date || (kind === 'products' && !warehouseId)} onClick={check}>Aktarımı Önizle</button>
        </section>}
        {preview && <section aria-label="Aktarım önizlemesi" style={{ marginTop: 16 }}>
          <h3>Aktarım önizlemesi</h3>
          <p>{preview.data.ready} hazır · {preview.data.rows.length - preview.data.ready} atlanacak</p>
          <div style={{ maxHeight: 330, overflow: 'auto', marginBlock: 12 }}><table className="data-table">
            <thead><tr><th>Satır</th><th>Kod</th><th>Ad</th><th>Devir / Fiyat</th><th>Durum</th></tr></thead>
            <tbody>{preview.data.rows.map(row => <tr key={row.line}><td>{row.line}</td><td>{row.code}</td><td>{row.title}</td>
              <td>{row.details}</td><td>{states[row.state]}{row.message && ` · ${row.message}`}</td></tr>)}</tbody>
          </table></div>
          <button type="button" className="btn btn-primary" disabled={!preview.data.ready} onClick={apply}>{preview.data.ready} Kaydı Onayla ve Aktar</button>
        </section>}
      </fieldset>
      {busy && <p role="status">Aktarım işlemi sürüyor…</p>}
      {error && <p role="alert">{error}</p>}
      {imported !== undefined && <p role="status">{imported} kart ERP’ye aktarıldı.</p>}
    </div>
  </section>;
}

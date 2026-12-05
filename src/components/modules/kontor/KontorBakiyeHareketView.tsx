import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Building2, ChevronLeft, ChevronRight,
  Cloud, Filter, RefreshCw, Server,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import type { KontorHareketSatiri, KontorOzet } from '../../../types/kontor';

/**
 * KONTÖR BAKİYE VE HAREKET EKRANI (2026-12-04)
 * ============================================
 * ÜÇ BAKİYE AYRI KART olarak gösterilir; hiçbiri tek sayıya indirgenmez:
 *
 *   1. "Kullanabileceğiniz kontör"  → firmanın ERP'de kullanacağı (ANA).
 *   2. "Bayi portföyünde tanımlı"   → platformun bu firmaya tanımladığı.
 *   3. "Hızlı Bilişim sağlayıcı"    → sağlayıcının KENDİ sayacı; yalnız
 *                                     yetkili rollerde görünür.
 *
 * Her kartta KAYNAK yazar; aynı bakiye gibi sunulmaz.
 *
 * `null` = BİLİNMİYOR → "—" gösterilir, 0 YAZILMAZ. Servis hatasında son
 * bilinen bakiye korunur ve "Güncellenemedi" uyarısı çıkar.
 */

const PARA = (n: number | null | undefined) =>
  typeof n === 'number' ? n.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : '—';

const TARIH_SAAT = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('tr-TR');
};

const SAYFA_BOYUTU = 15;

export const KontorBakiyeHareketView: React.FC = () => {
  // `users` = bu kullanıcının girebildiği firmalar (firma filtresi için).
  const { users: firmalar, user } = useApp() as any;
  const { showToast } = useToast();

  const [ozet, setOzet] = useState<KontorOzet | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState('');
  const [yenileniyor, setYenileniyor] = useState(false);
  const [guncellenemedi, setGuncellenemedi] = useState<string | null>(null);

  const [hareketler, setHareketler] = useState<KontorHareketSatiri[]>([]);
  const [hareketYukleniyor, setHareketYukleniyor] = useState(false);
  const [hareketHata, setHareketHata] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [sayfa, setSayfa] = useState(1);

  const [esik, setEsik] = useState<string>('');
  const [esikKaydediliyor, setEsikKaydediliyor] = useState(false);

  // Firma filtresi YALNIZ yetkili yöneticide görünür (backend de doğrular).
  const yonetici = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'
    || user?.role === 'COMPANY_ADMIN'
    || (user?.roleSlugs || []).includes('company_admin')
    || (user?.roleSlugs || []).includes('platform_admin');
  const [firmaFiltresi, setFirmaFiltresi] = useState('');

  const ozetYukle = useCallback(async () => {
    setHata('');
    try {
      const sonuc = await api.getKontorOzet(firmaFiltresi || undefined);
      setOzet(sonuc);
      setEsik(String(sonuc.dusukBakiye.threshold ?? ''));
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Kontör bilgisi alınamadı.');
    } finally {
      setYukleniyor(false);
    }
  }, [firmaFiltresi]);

  const hareketYukle = useCallback(async () => {
    setHareketYukleniyor(true);
    setHareketHata('');
    try {
      const sonuc = await api.getKontorHareketler({
        from: from || undefined, to: to || undefined, kind: kind || undefined,
        tenantId: firmaFiltresi || undefined,
      });
      setHareketler(sonuc.rows || []);
      setSayfa(1);
    } catch (e) {
      // Hata durumunda ESKİ liste KORUNUR; kullanıcıya açıkça söylenir.
      setHareketHata(e instanceof Error ? e.message : 'Hareketler alınamadı.');
    } finally {
      setHareketYukleniyor(false);
    }
  }, [from, to, kind, firmaFiltresi]);

  useEffect(() => { void ozetYukle(); }, [ozetYukle]);
  useEffect(() => { void hareketYukle(); }, [hareketYukle]);

  const saglayiciYenile = async () => {
    setYenileniyor(true);
    setGuncellenemedi(null);
    try {
      const sonuc = await api.refreshKontorSaglayici();
      if (sonuc.guncellenemedi) {
        // Son bilinen bakiye EKRANDA KALIR; yalnız uyarı eklenir.
        setGuncellenemedi(sonuc.message || 'Sağlayıcı bakiyesi güncellenemedi.');
        showToast(sonuc.message || 'Sağlayıcı bakiyesi güncellenemedi.', 'warning');
      } else {
        showToast('Sağlayıcı bakiyesi güncellendi.', 'success');
      }
      await ozetYukle();
    } catch (e) {
      const mesaj = e instanceof Error ? e.message : 'Sağlayıcı bakiyesi güncellenemedi.';
      setGuncellenemedi(mesaj);
      showToast(mesaj, 'error');
    } finally {
      setYenileniyor(false);
    }
  };

  const hareketleriYenile = async () => {
    setYenileniyor(true);
    try {
      const sonuc = await api.refreshKontorSaglayiciHareketler();
      if (sonuc.sayfalamaSiniri) showToast(sonuc.sayfalamaSiniri, 'info');
      if (!sonuc.success && sonuc.lastError) showToast(sonuc.lastError, 'warning');
      await hareketYukle();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Hareketler güncellenemedi.', 'error');
    } finally {
      setYenileniyor(false);
    }
  };

  const esikKaydet = async () => {
    const sayi = Number(esik);
    if (!Number.isInteger(sayi) || sayi < 0) {
      showToast('Eşik 0 veya daha büyük bir tam sayı olmalıdır.', 'error');
      return;
    }
    setEsikKaydediliyor(true);
    try {
      await api.setKontorEsik(sayi, firmaFiltresi || undefined);
      showToast('Düşük bakiye eşiği güncellendi.', 'success');
      await ozetYukle();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Eşik güncellenemedi.', 'error');
    } finally {
      setEsikKaydediliyor(false);
    }
  };

  const toplamSayfa = Math.max(1, Math.ceil(hareketler.length / SAYFA_BOYUTU));
  const sayfaSatirlari = useMemo(
    () => hareketler.slice((sayfa - 1) * SAYFA_BOYUTU, sayfa * SAYFA_BOYUTU),
    [hareketler, sayfa],
  );

  const islemTurleri = useMemo(() => {
    const kume = new Set<string>();
    for (const h of hareketler) {
      if (h.kaynak === 'UYGULAMA') kume.add(String(h.islemTuru));
    }
    return [...kume];
  }, [hareketler]);

  if (yukleniyor) {
    return <div className="card-panel" style={{ padding: 24 }}><p role="status">Kontör bilgileri yükleniyor…</p></div>;
  }

  if (hata && !ozet) {
    return (
      <div className="card-panel" style={{ padding: 24 }}>
        <p role="alert" style={{ color: 'var(--danger-text)' }}>{hata}</p>
        <button className="btn btn-secondary" onClick={() => void ozetYukle()}>
          <RefreshCw size={14} /> Tekrar Dene
        </button>
      </div>
    );
  }

  if (!ozet) return null;

  const { uygulamaIci, dusukBakiye, bayiTahsisi, saglayici } = ozet;

  return (
    <div data-testid="kontor-bakiye-hareket-view" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ── Başlık ─────────────────────────────────────────────────────── */}
      <div className="card-panel" style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>Kontör Bakiyesi ve Hareketleri</h3>
            <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--text-muted)' }}>
              Bu ekranda <strong>üç ayrı bakiye</strong> gösterilir; birbirinin yerine kullanılmaz.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {yonetici && (
              <select
                aria-label="Firma filtresi"
                className="form-input"
                style={{ minWidth: 190, height: 32 }}
                value={firmaFiltresi}
                onChange={e => { setFirmaFiltresi(e.target.value); setSayfa(1); }}
              >
                <option value="">{ozet.tenantName} (bu firma)</option>
                {(firmalar || []).map((f: { id: string; name: string }) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            )}
            <button className="btn btn-secondary" onClick={() => void ozetYukle()} disabled={yenileniyor}>
              <RefreshCw size={14} /> Yenile
            </button>
          </div>
        </div>
      </div>

      {/* ── Düşük bakiye uyarısı ────────────────────────────────────────── */}
      {dusukBakiye.active && (
        <div
          role="alert"
          className="card-panel"
          style={{ padding: '10px 14px', borderLeft: '4px solid var(--warning-solid, #d97706)', display: 'flex', alignItems: 'center', gap: 10 }}
        >
          <AlertTriangle size={16} color="var(--warning-solid, #d97706)" />
          <span style={{ fontSize: 12.5 }}>{dusukBakiye.message}</span>
        </div>
      )}

      {/* ── Üç bakiye kartı ─────────────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        {/* 1) ANA BAKİYE */}
        <section
          className="card-panel"
          data-testid="kontor-kart-uygulama"
          style={{ padding: 16, borderTop: '3px solid var(--primary)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <Building2 size={15} color="var(--primary)" />
            <strong style={{ fontSize: 12.5 }}>{uygulamaIci.label}</strong>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 10.5, color: 'var(--text-muted)' }}>{uygulamaIci.aciklama}</p>
          <div style={{ fontSize: 26, fontWeight: 900, fontFamily: 'var(--font-mono)' }}>
            {PARA(uygulamaIci.available)}
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}> kontör</span>
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
            Toplam: {PARA(uygulamaIci.balance)} · Rezerve: {PARA(uygulamaIci.reserved)}
            {uygulamaIci.bilinmiyor && ' · Kontör cüzdanı henüz oluşmamış'}
          </div>
          {/*
            2026-12-05 — GÖNDERİMİ NE ENGELLER?
            Belge gönderimi UYGULAMA İÇİ bakiyeye bakar (`reserveCredits`).
            Sağlayıcı bakiyesi gönderimi ENGELLEMEZ; o platformun kendi
            hesabıdır. Bu ayrım kullanıcıya açıkça yazılır.
          */}
          <div style={{ marginTop: 8, fontSize: 10.5, lineHeight: 1.5, color: 'var(--text-muted)' }}>
            <strong>Belge göndermeyi bu bakiye belirler.</strong> Bu kontör 0 ise
            e-Fatura/e-Arşiv/e-İrsaliye gönderimi <strong>durdurulur</strong> (402),
            sağlayıcı bakiyesi yüksek olsa bile.
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 6, alignItems: 'center' }}>
            <label htmlFor="kontor-esik" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Uyarı eşiği</label>
            <input
              id="kontor-esik"
              className="form-input"
              type="number"
              min={0}
              value={esik}
              onChange={e => setEsik(e.target.value)}
              style={{ width: 90, height: 28 }}
            />
            <button className="btn btn-secondary btn-sm" onClick={() => void esikKaydet()} disabled={esikKaydediliyor}>
              Kaydet
            </button>
          </div>
        </section>

        {/* 2) BAYİ TAHSİSİ */}
        {bayiTahsisi.visible && (
          <section className="card-panel" data-testid="kontor-kart-bayi" style={{ padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Cloud size={15} color="var(--text-muted)" />
              <strong style={{ fontSize: 12.5 }}>{bayiTahsisi.label}</strong>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 10.5, color: 'var(--text-muted)' }}>{bayiTahsisi.aciklama}</p>
            <div style={{ fontSize: 22, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
              {PARA(bayiTahsisi.credits?.remaining)}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
              Toplam: {PARA(bayiTahsisi.credits?.total)} · Kullanılan: {PARA(bayiTahsisi.credits?.used)}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 8 }}>
              Kaynak: bayi portföyü (platform tahsisi)
            </div>
          </section>
        )}

        {/* 3) SAĞLAYICI */}
        {saglayici.visible && (
          <section className="card-panel" data-testid="kontor-kart-saglayici" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Server size={15} color="var(--text-muted)" />
                <strong style={{ fontSize: 12.5 }}>{saglayici.label}</strong>
              </div>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => void saglayiciYenile()}
                disabled={yenileniyor}
                aria-label="Sağlayıcı bakiyesini yenile"
              >
                <RefreshCw size={11} className={yenileniyor ? 'spin' : undefined} /> Yenile
              </button>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 10.5, color: 'var(--text-muted)' }}>{saglayici.aciklama}</p>
            <div style={{ fontSize: 22, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
              {PARA(saglayici.remaining)}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
              Son başarılı sorgu: {TARIH_SAAT(saglayici.lastSuccessAt)}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              Ortam: {saglayici.environment === 'PRODUCTION' ? 'CANLI' : 'TEST'} · Hesap VKN: {saglayici.accountTaxNumber || '—'}
            </div>
            <div style={{ marginTop: 8, fontSize: 10.5, lineHeight: 1.5, color: 'var(--text-muted)' }}>
              <strong>Gönderimi ENGELLEMEZ.</strong> Bu, platform hesabının sağlayıcıdaki
              kontörüdür; firmanın belge gönderme hakkı değildir. Mükellef (VKN)
              sorguları bu bakiyeden düşer.
            </div>
            {(guncellenemedi || saglayici.guncellenemedi) && (
              <p role="alert" style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--warning-text, #8a6100)' }}>
                Güncellenemedi — son bilinen bakiye gösteriliyor.
              </p>
            )}
            {saglayici.counters && (
              <div style={{ marginTop: 10, fontSize: 10.5, color: 'var(--text-muted)', display: 'grid', gap: 2 }}>
                <div>Harcanan giden fatura: {PARA(saglayici.counters.harcananGidenFaturaMiktari)}</div>
                <div>Harcanan gelen fatura: {PARA(saglayici.counters.harcananGelenFaturaMiktari)}</div>
                <div>Harcanan e-Arşiv: {PARA(saglayici.counters.harcananEArsivFaturaMiktari)}</div>
                <div style={{ opacity: 0.8 }}>Belge adedi ≠ kontör tüketimi; sayaçlar ayrıdır.</div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* ── Hareketler ─────────────────────────────────────────────────── */}
      <div className="card-panel" style={{ padding: 16 }} data-testid="kontor-hareketler">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <h4 style={{ margin: 0, fontSize: 13, fontWeight: 800 }}>Kontör Hareketleri</h4>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label htmlFor="kontor-from" style={{ fontSize: 11, color: 'var(--text-muted)' }}>Başlangıç</label>
            <input id="kontor-from" type="date" className="form-input" style={{ height: 30 }} value={from} onChange={e => setFrom(e.target.value)} />
            <label htmlFor="kontor-to" style={{ fontSize: 11, color: 'var(--text-muted)' }}>Bitiş</label>
            <input id="kontor-to" type="date" className="form-input" style={{ height: 30 }} value={to} onChange={e => setTo(e.target.value)} />
            <label htmlFor="kontor-kind" style={{ fontSize: 11, color: 'var(--text-muted)' }}><Filter size={11} /> Tür</label>
            <select id="kontor-kind" className="form-input" style={{ height: 30 }} value={kind} onChange={e => setKind(e.target.value)}>
              <option value="">Tümü</option>
              {islemTurleri.map(t => <option key={t} value={t}>{t}</option>)}
              {saglayici.visible && <>
                <option value="0">Sağlayıcı: yükleme</option>
                <option value="1">Sağlayıcı: satın alma</option>
                <option value="8">Sağlayıcı: mükellef sorgusu</option>
              </>}
            </select>
            {saglayici.visible && (
              <button className="btn btn-secondary btn-sm" onClick={() => void hareketleriYenile()} disabled={yenileniyor}>
                <RefreshCw size={11} /> Sağlayıcıdan Yenile
              </button>
            )}
          </div>
        </div>

        {hareketHata && (
          <p role="alert" style={{ fontSize: 11.5, color: 'var(--danger-text)' }}>
            {hareketHata} — son yüklenen liste gösteriliyor.
          </p>
        )}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                <th style={{ padding: '6px 8px' }}>Tarih</th>
                <th style={{ padding: '6px 8px' }}>Firma / VKN</th>
                <th style={{ padding: '6px 8px' }}>İşlem Türü</th>
                <th style={{ padding: '6px 8px' }}>Belge No</th>
                <th style={{ padding: '6px 8px', textAlign: 'right' }}>Miktar</th>
                <th style={{ padding: '6px 8px' }}>Kaynak</th>
                <th style={{ padding: '6px 8px', textAlign: 'right' }}>İşlem Sonrası</th>
              </tr>
            </thead>
            <tbody>
              {hareketYukleniyor && !hareketler.length && (
                <tr><td colSpan={7} style={{ padding: 12 }} role="status">Hareketler yükleniyor…</td></tr>
              )}
              {!hareketYukleniyor && !sayfaSatirlari.length && (
                <tr><td colSpan={7} style={{ padding: 12, color: 'var(--text-muted)' }}>Bu filtrelerde kontör hareketi bulunmuyor.</td></tr>
              )}
              {sayfaSatirlari.map(h => {
                const giris = h.yon === 'IN' || h.yon === 'EKLENDI';
                return (
                  <tr key={`${h.kaynak}-${h.id}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{TARIH_SAAT(h.tarih)}</td>
                    <td style={{ padding: '6px 8px' }}>{h.firma || '—'}</td>
                    <td style={{ padding: '6px 8px' }}>{h.islemTuruEtiketi}</td>
                    <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{h.belgeNo ?? '—'}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)', color: giris ? 'var(--success)' : 'var(--danger-text)' }}>
                      {giris ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />} {PARA(Math.abs(h.miktar))}
                    </td>
                    <td style={{ padding: '6px 8px', fontSize: 10.5, color: 'var(--text-muted)' }}>{h.kaynakAdi}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                      {/* Bilinmiyorsa "—"; uydurma geçmiş bakiye YOK. */}
                      {PARA(h.bakiyeSonrasi)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {toplamSayfa > 1 && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setSayfa(s => Math.max(1, s - 1))} disabled={sayfa === 1}>
              <ChevronLeft size={12} />
            </button>
            <span style={{ fontSize: 11 }}>{sayfa} / {toplamSayfa}</span>
            <button className="btn btn-secondary btn-sm" onClick={() => setSayfa(s => Math.min(toplamSayfa, s + 1))} disabled={sayfa === toplamSayfa}>
              <ChevronRight size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

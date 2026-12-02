import { useEffect, useRef, useState } from 'react';
import { api } from '../../../services/api';
import { transferDirectionLabel, type TransferJob } from '../../../types/transferJob';

const queueStatus = { queued: 'Sırada', running: 'İşleniyor', waiting: 'Yeniden denenecek', completed: 'Tamamlandı' };
const jobTime = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });

export function TransferQueuePanel({ initial, refresh, onJobs }: {
  initial?: TransferJob;
  refresh: (completed: TransferJob[]) => void;
  onJobs?: (jobs: TransferJob[]) => void;
}) {
  const [jobs, setJobs] = useState(initial ? [initial] : []);
  const [error, setError] = useState('');
  const [pressure, setPressure] = useState('');
  const [loaded, setLoaded] = useState(false);
  const activeJobs = useRef(new Set(initial?.status !== 'completed' && initial ? [initial.id] : []));
  const onRefresh = useRef(refresh);
  const onList = useRef(onJobs);
  onRefresh.current = refresh;
  onList.current = onJobs;
  useEffect(() => {
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const result = await api.getTransferJobs();
        if (!active) return;
        const completed = result.jobs.filter(job => job.status === 'completed' && activeJobs.current.has(job.id));
        if (completed.length) onRefresh.current(completed);
        activeJobs.current = new Set(result.jobs.filter(job => job.status !== 'completed').map(job => job.id));
        setJobs(result.jobs);
        onList.current?.(result.jobs);
        setPressure(result.health.workerError ? 'Kuyruk geçici olarak işlem yapamıyor. İşler kayıtta ve yeniden denenecek.'
          : result.health.delayed ? 'Sunucu yoğun, bekleyen işlemler geçici olarak yavaşlatılıyor.' : '');
        setError('');
      } catch { if (active) setError('Kuyruk durumu alınamadı. Bağlantı tekrar kurulunca liste güncellenecek.'); }
      finally { pending = false; if (active) setLoaded(true); }
    };
    void load();
    const timer = window.setInterval(load, 2500);
    document.addEventListener('visibilitychange', load);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, []);
  return <section className="operations-content operations-queue" aria-label="İş kuyruğu">
    <h3>İş kuyruğu</h3>
    <p>Aktarımlar sunucuda devam eder. Sonuçları bu ekrandan takip edebilirsiniz.</p>
    {pressure && <p role="status">{pressure}</p>}
    {error && <p role="alert">{error}</p>}
    {!jobs.length && !error && <p>{loaded ? 'Kuyruğa alınmış işlem yok.' : 'Kuyruk yükleniyor…'}</p>}
    {jobs.map(job => <details key={job.id} open={job.id === initial?.id}>
      <summary>{transferDirectionLabel[job.direction]} · {jobTime.format(new Date(job.createdAt))}</summary>
      <div role="status">{queueStatus[job.status]} · {job.processed}/{job.total} belge · {job.needsReview} inceleme</div>
      {job.results.length > 0 && <ul aria-label="Aktarım sonuçları">{job.results.map(result => <li key={result.id}>
        {`${result.waybillNo || result.invoiceNo || result.id} · ${result.message}`}
      </li>)}</ul>}
    </details>)}
  </section>;
}

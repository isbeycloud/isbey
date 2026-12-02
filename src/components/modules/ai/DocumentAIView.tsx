import { useEffect, useState } from 'react';
import { api } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import type { DocumentAIJob } from '../../../types';
import { Modal } from '../../common/Modal';

export function DocumentAIView() {
  const { activeTenant, user } = useAuth();
  return <DocumentAIHistory key={JSON.stringify([activeTenant?.id, user?.id])} />;
}

function DocumentAIHistory() {
  const [jobs, setJobs] = useState<DocumentAIJob[]>();
  const [selected, setSelected] = useState<DocumentAIJob>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    api.getDocumentAIJobs()
      .then(response => { if (active) { setJobs(response.jobs); setError(false); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [retry]);

  return <div className="view-content-container">
    <h1>Belge AI</h1>
    <p className="alert alert-info" role="status">Belge AI ile dosya okuma ve fatura oluşturma kapalı. Yeni faturaları Alışlar ekranından girebilirsiniz.</p>
    <section aria-label="Belge AI geçmişi">
      <h2>Önceki deneme kayıtları</h2>
      {error ? <p role="alert">Geçmiş yüklenemedi. <button className="btn btn-secondary btn-sm" type="button"
        onClick={() => { setError(false); setRetry(value => value + 1); }}>Tekrar dene</button></p>
        : !jobs ? <p role="status">Geçmiş yükleniyor…</p> : !jobs.length ? <p>Geçmiş kayıt yok.</p> :
          <div style={{ overflowX: 'auto' }}><table className="data-table">
            <thead><tr><th scope="col">Tarih</th><th scope="col">Dosya</th><th scope="col">Durum</th><th scope="col">İşlem</th></tr></thead>
            <tbody>{jobs.map(job => <tr key={job.id}>
              <td>{new Date(job.createdAt).toLocaleDateString('tr-TR')}</td>
              <td>{job.fileName}</td>
              <td>{job.status === 'REVIEWED' ? 'Daha önce faturaya işlendi' : 'Deneme kaydı'}</td>
              <td><button className="btn btn-secondary btn-sm" type="button" onClick={() => setSelected(job)}>İncele</button></td>
            </tr>)}</tbody>
          </table></div>}
    </section>
    {selected && <Modal isOpen title={selected.fileName} onClose={() => setSelected(undefined)}>
      <p>Bu değerler eski simülasyon kayıtlarından gelir. Belgeyle karşılaştırarak doğrulayın.</p>
      <dl>{selected.extractedFields?.map(field => <div key={field.fieldName}>
        <dt>{field.fieldLabel}</dt><dd>{field.fieldValue}</dd>
      </div>)}</dl>
    </Modal>}
  </div>;
}

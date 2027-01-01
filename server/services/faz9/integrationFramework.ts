import { storage } from '../../db/storage';
import { IntegrationSyncJobRecord, DatabaseState } from '../../db/schema';
import { GarantiBankingUnavailableError, garantiBankingUnavailableMessage, isGarantiBankingApp } from '../payments/garantiBankingAvailability';

export interface IIntegrationProvider {
  connect(credentials: Record<string, string>): Promise<{ success: boolean; message: string }>;
  disconnect(): Promise<{ success: boolean }>;
  testConnection(): Promise<{ healthy: boolean; latencyMs: number; message: string }>;
  sync(direction: 'INCOMING' | 'OUTGOING' | 'BIDIRECTIONAL'): Promise<IntegrationSyncJobRecord>;
  healthCheck(): Promise<'HEALTHY' | 'WARNING' | 'ERROR'>;
}

export class GenericMockConnector implements IIntegrationProvider {
  constructor(private appSlug: string, private tenantId: string) {}

  async connect(credentials: Record<string, string>) {
    if (isGarantiBankingApp(this.appSlug)) throw new GarantiBankingUnavailableError();
    return { success: true, message: `${this.appSlug} bağlantısı kuruldu.` };
  }

  async disconnect() {
    return { success: true };
  }

  async testConnection() {
    if (isGarantiBankingApp(this.appSlug)) return { healthy: false, latencyMs: 0, message: garantiBankingUnavailableMessage };
    return { healthy: true, latencyMs: 45, message: 'Bağlantı başarılı (Ping: 45ms).' };
  }

  async sync(direction: 'INCOMING' | 'OUTGOING' | 'BIDIRECTIONAL'): Promise<IntegrationSyncJobRecord> {
    if (isGarantiBankingApp(this.appSlug)) throw new GarantiBankingUnavailableError();
    const now = new Date().toISOString();
    const startMs = Date.now();
    return await storage.runTransaction((draft: DatabaseState) => {
      if (!draft.integrationSyncJobs) draft.integrationSyncJobs = [];

      const job: IntegrationSyncJobRecord = {
        id: `sync-${Date.now()}`,
        tenantId: this.tenantId,
        appSlug: this.appSlug,
        direction,
        // DÜRÜSTLÜK (2026-12-31): Gerçek sağlayıcı senkronu tanımlı değil;
        // sahte SUCCESS/14 kayıt üretilmez. Sağlayıcı okuması trendyolOrders
        // servisiyle ayrıca yapılır; bu iş kaydı başarısızlık olarak yazılır.
        status: 'FAILED',
        recordsProcessed: 0,
        recordsFailed: 0,
        errorMessage: 'Gerçek sağlayıcı senkronu bu uygulama için tanımlı değil; sahte başarı üretilmez. Sağlayıcı API entegrasyonu ayrıca kurulmalıdır.',
        durationMs: Math.max(1, Date.now() - startMs),
        createdAt: now,
      };

      draft.integrationSyncJobs.unshift(job);
      return job;
    });
  }

  async healthCheck(): Promise<'HEALTHY' | 'WARNING' | 'ERROR'> {
    if (isGarantiBankingApp(this.appSlug)) return 'ERROR';
    return 'HEALTHY';
  }
}

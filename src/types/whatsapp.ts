export interface WhatsAppMessage {
  id: string; direction: 'IN' | 'OUT'; text: string; timestamp: number;
  state?: 'PENDING' | 'ACCEPTED' | 'FAILED' | 'UNKNOWN';
  delivery?: 'sent' | 'delivered' | 'read' | 'failed';
}
export interface WhatsAppStatus {
  success: boolean; configured: boolean; verified: boolean; canManage: boolean; canSend: boolean;
  windowOpen: boolean; displayPhone?: string; checkedAt?: number; message: string; messages: WhatsAppMessage[];
}
export interface WhatsAppSendResult { success: boolean; requestId: string; state: 'PENDING' | 'ACCEPTED' | 'FAILED' | 'UNKNOWN'; message: string }

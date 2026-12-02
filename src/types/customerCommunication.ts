export interface CommunicationDraftInput {
  purpose: 'reply' | 'followup' | 'introduction';
  channel: 'whatsapp' | 'email';
  tone: 'professional' | 'warm' | 'brief';
  context: string;
  incomingMessage: string;
}
export interface CommunicationStatus { success: boolean; ready: boolean; message: string }
export interface CommunicationDraft { success: boolean; body: string }

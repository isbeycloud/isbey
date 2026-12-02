export interface SupportAttachment {
  id: string;
  name: string;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  size: number;
}

export type SupportStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
export type SupportCategory = 'FATURA' | 'EDONUSUM' | 'MUHASEBE' | 'ENTEGRASYON' | 'ODEME' | 'DIGER';
export type SupportPriority = 'DUSUK' | 'NORMAL' | 'YUKSEK' | 'ACIL';

export interface SupportReply {
  id: string;
  userId: string;
  userName: string;
  isAdmin: boolean;
  message: string;
  createdAt: string;
  attachments?: SupportAttachment[];
}

export interface SupportDeskTicket {
  id: string;
  ticketNo: string;
  tenantId?: string;
  companyName?: string;
  userId: string;
  userName: string;
  userEmail: string;
  category: SupportCategory;
  priority: SupportPriority;
  subject: string;
  message: string;
  status: SupportStatus;
  createdAt: string;
  updatedAt: string;
  responses?: SupportReply[];
  attachments?: SupportAttachment[];
}

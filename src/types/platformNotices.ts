export type NoticeKind = 'WELCOME' | 'ANNOUNCEMENT';

export interface PlatformNoticeInput {
  requestId: string;
  kind: NoticeKind;
  title: string;
  content: string;
  tenantIds: string[];
}

export interface PlatformNotice {
  id: string;
  kind: NoticeKind;
  title: string;
  content: string;
  createdAt: string;
  read: boolean;
}
import type { DueAlertResponse } from './dueAlerts';
import type { DebtTrackingResponse } from './debtTracking';


export interface NotificationInbox {
  success: boolean;
  unread: number;
  totalUnread: number;
  welcome: PlatformNotice | null;
  notices: PlatformNotice[];
  systemNotices: { id: string; title: string; message: string; severity: 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS'; read: boolean }[];
  dueCounts: DueAlertResponse['counts'] | null;
  debtCounts: DebtTrackingResponse['counts'] | null;
  debtError: boolean;
  /** 2026-12-30: Otomatik fatura aktarımı son durumu (yoksa null). */
  autoTransfer?: { enabled: boolean; waiting: number; problems: number; lastSummary: string | null; lastRunAt: string | null } | null;
}

export interface AuditStreamEntry {
  id: string;
  userId: string;
  userName: string;
  action: string;
  module: string;
  document?: string;
  summary: string;
  time: string;
}

import type { DatabaseState } from '../db/schema';
import { menuAllowsView } from '../../src/data/erpMenus';
import { serviceAllowsView } from '../../src/data/serviceAccess';

const views = { CRITICAL_STOCK: 'stok', OVERDUE_MATURITY: 'cari', UPCOMING_CHECK: 'ceksenet' } as const;

export function visibleSystemNotifications(db: DatabaseState, tenantId: string, user: {
  id: string;
  allowedMenuIds?: string[] | null;
  serviceMenuIds?: string[] | null;
}) {
  return (db.notifications || []).filter(notice => {
    const owner = notice.tenantId || (notice.id.startsWith('notif-welcome-')
      ? notice.id.slice('notif-welcome-'.length)
      : /^notif-[1-3]$/.test(notice.id) ? 'tnt-isbey' : undefined);
    if (owner !== tenantId || (notice.userId && notice.userId !== 'ALL' && notice.userId !== user.id)) return false;
    if (notice.type === 'SYSTEM_INFO' || notice.type === 'LOW_CASH') return notice.type === 'SYSTEM_INFO'
      || (menuAllowsView(user.allowedMenuIds, 'kasa') && serviceAllowsView(user.serviceMenuIds, 'kasa'));
    const view = views[notice.type];
    return !!view && menuAllowsView(user.allowedMenuIds, view) && serviceAllowsView(user.serviceMenuIds, view);
  });
}

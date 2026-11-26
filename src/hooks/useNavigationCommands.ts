import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { canCreateNavigationAction } from '../data/navigationSearch';
import type { NavigationCommand } from '../data/navigationSearch';

export function useNavigationCommands() {
  const app = useApp();
  const { can, canAccessModule, user } = useAuth();
  const canCreate = (module: string) => canCreateNavigationAction(module, can('add', module), user?.permissionCodes);

  function openCommand(command: NavigationCommand) {
    if (!canAccessModule(command.view) || (command.action && !canCreate(command.permissionModule!))) return;
    app.setIsGlobalSearchOpen(false);
    app.setIsMobileSidebarOpen(false);
    app.setActiveView(command.view);
    app.setActiveRibbonTab(command.tab);
    switch (command.action) {
      case 'customer': app.setIsNewCustomerModalOpen(true); break;
      case 'product': app.setIsNewProductModalOpen(true); break;
      case 'salesInvoice': app.setNewInvoiceType('SALES'); app.setIsNewInvoiceModalOpen(true); break;
      case 'purchaseInvoice': app.setNewInvoiceType('PURCHASE'); app.setIsNewInvoiceModalOpen(true); break;
      case 'collection': app.setIsFastCollectionOpen(true); break;
      case 'payment': app.setIsFastPaymentOpen(true); break;
      case 'expense': app.setIsNewExpenseModalOpen(true); break;
    }
  }

  return { canCreate, openCommand };
}

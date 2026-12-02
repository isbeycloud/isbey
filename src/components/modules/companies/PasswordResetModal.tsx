import React from 'react';
import type { User } from '../../../types';
import { UserAccountDialog } from '../../common/UserAccountsPanel';
export const PasswordResetModal: React.FC<{ isOpen: boolean; onClose: () => void; user: Pick<User, 'id'> | null; companyId: string }> =
  ({ isOpen, onClose, user, companyId }) => <UserAccountDialog isOpen={isOpen && !!user} userId={user?.id} companyId={companyId} emailOnly onClose={onClose} />;

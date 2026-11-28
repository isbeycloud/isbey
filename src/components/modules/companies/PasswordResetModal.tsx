import React from 'react';
import type { User } from '../../../types';
import { UserAccountDialog } from '../../common/UserAccountsPanel';
export const PasswordResetModal: React.FC<{isOpen:boolean;onClose:()=>void;user:User|null;companyId:string}> = ({isOpen,onClose,user,companyId}) => <UserAccountDialog isOpen={isOpen && !!user} userId={user?.id} companyId={companyId} emailOnly onClose={onClose} />;

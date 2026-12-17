export type LoginChannel = 'email' | 'whatsapp';
export interface TwoFactorChallenge { challengeId: string; email: string; channels?: LoginChannel[]; expiresInSeconds: number; retryAfterSeconds: number }
export interface AuthenticationResponse {
  success: boolean; user?: any; token?: string; activeTenant?: any; message?: string;
  twoFactorRequired?: boolean; challengeId?: string; email?: string; channels?: LoginChannel[]; expiresInSeconds?: number; retryAfterSeconds?: number;
  trial?: { state: string; expiresAt: string; daysRemaining: number; decisionRequired: boolean };
}
export interface LoginResult {
  success: boolean; message?: string; trialDecisionRequired?: boolean;
  twoFactorRequired?: boolean; challenge?: TwoFactorChallenge;
}

import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireAuth, resolveTenant, requireRole, requirePermission } from '../middleware/authGuards';
import { rateLimit } from '../middleware/productionSecurity';
import { userAccounts, UserAccountsError } from '../services/userAccounts';
export const userAccountsRouter = Router();
const fail = (e: unknown, res: Response) => res.status(e instanceof UserAccountsError ? e.status : 503).json({ success: false, message: e instanceof UserAccountsError ? e.message : 'Hesap işlemi tamamlanamadı. Lütfen tekrar deneyin.' });
function accountTenant(req: Request) {
    const { companyId } = req.query;
    if (companyId === undefined) return req.tenantId!;
    if (typeof companyId !== 'string' || !companyId.trim() || companyId.length > 128) throw new UserAccountsError('Geçersiz firma seçimi.');
    if (companyId !== req.tenantId && req.userRole !== 'platform_admin') throw new UserAccountsError('Başka firmadan kullanıcı seçme yetkiniz yok.', 403);
    return companyId;
}
userAccountsRouter.use(requireAuth, resolveTenant, rateLimit({ name: 'user-accounts', windowMs: 60000, max: 120 }), (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
});
userAccountsRouter.get('/me', (req, res) => {
    try {
        res.json(userAccounts.me(req.user.id, req.tenantId!));
    }
    catch (e) {
        fail(e, res);
    }
});
userAccountsRouter.get('/', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'), requirePermission('users.view'), (req, res) => {
    try {
        res.json(userAccounts.list(req.user.id, req.tenantId!));
    }
    catch (e) {
        fail(e, res);
    }
});
userAccountsRouter.get('/:id', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'), requirePermission('users.view'), (req, res) => {
    try {
        res.json(userAccounts.get(req.user.id, accountTenant(req), String(req.params.id)));
    }
    catch (e) {
        fail(e, res);
    }
});
for (const route of ['me', ':id']) {
    userAccountsRouter.put('/' + route + '/profile', async (req, res) => {
        try {
            const id = route === 'me' ? req.user.id : String(req.params.id);
            res.json({ success: true, ...await userAccounts.updateProfile(req.user.id, accountTenant(req), id, req.body) });
        }
        catch (e) {
            fail(e, res);
        }
    });
    userAccountsRouter.post('/' + route + '/password', async (req, res) => {
        try {
            const id = route === 'me' ? req.user.id : String(req.params.id);
            res.json({ success: true, ...await userAccounts.setPassword(req.user.id, accountTenant(req), id, req.body) });
        }
        catch (e) {
            fail(e, res);
        }
    });
    userAccountsRouter.post('/' + route + '/password-email', rateLimit({ name: 'user-account-mail', windowMs: 15 * 60000, max: 10 }), async (req, res) => {
        try {
            const id = route === 'me' ? req.user.id : String(req.params.id);
            const result = await userAccounts.sendPasswordEmail(req.user.id, accountTenant(req), id, req.body);
            const status = result.mail.status;
            const messages = {
                SENT: 'Şifre belirleme e-postasını gönderim sunucusu kabul etti.',
                FAILED: 'E-posta sunucusu gönderimi reddetti. Yeniden gönderebilirsiniz.',
                PENDING: 'Gönderim devam ediyor. Sonucu görmek için hesabı biraz sonra yeniden açın.',
                UNKNOWN: 'Sunucudan kesin yanıt alınamadı. Alıcının gelen ve spam klasörlerini kontrol edin. E-posta ulaşmadıysa bu pencereyi kapatıp yeniden açarak yeni bağlantı gönderebilirsiniz.',
            };
            res.status(status === 'SENT' ? 200 : status === 'PENDING' ? 202 : 503).json({
                success: status === 'SENT', ...result, message: messages[status],
                code: status === 'FAILED' ? 'PASSWORD_EMAIL_REJECTED' : undefined,
            });
        }
        catch (e) {
            fail(e, res);
        }
    });
}
export const accountPasswordResetRouter = Router();
accountPasswordResetRouter.use(rateLimit({ name: 'account-password-reset', windowMs: 15 * 60000, max: 20 }), (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
});
accountPasswordResetRouter.post('/', async (req, res) => {
    try {
        res.json(await userAccounts.resetPassword(req.body));
    }
    catch (e) {
        fail(e, res);
    }
});

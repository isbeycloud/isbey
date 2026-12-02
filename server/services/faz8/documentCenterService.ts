import crypto from 'crypto';
import { storage } from '../../db/storage';
import { DocumentItem, DocumentVersion, PublicShareToken, DatabaseState } from '../../db/schema';
import { ActivityAuditService } from './activityAuditService';
import { isOwnedBy } from '../../security/tenantOwnership';

function shareableFileUrl(value: string) {
  if (typeof value !== 'string' || /[\x00-\x20\x7f\\]/.test(value)) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  if (!value.toLowerCase().startsWith('https://')) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch { return false; }
}

function shareData(db: DatabaseState, tenantId: string, entityType: string, entityId: string) {
  if (entityType === 'DOCUMENT') {
    const document = db.documents?.find(d => d.id === entityId && !d.isArchived && isOwnedBy(d, tenantId));
    if (document && shareableFileUrl(document.fileUrl)) {
      return { fileUrl: document.fileUrl, fileName: document.fileName };
    }
  }
  if (entityType === 'ACCOUNT_STATEMENT') {
    const customer = db.customers.find(c => c.id === entityId && !c.deletedAt && isOwnedBy(c, tenantId));
    if (customer) return {
      customer: { title: customer.title, currency: customer.currency },
      transactions: db.currentTransactions.filter(tx => tx.customerId === entityId
        && ((!tx.tenantId && !tx.companyId) || isOwnedBy(tx, tenantId))).map(({ id, date, documentNo, debit, credit, balance }) =>
        ({ id, date, documentNo, debit, credit, balance })),
    };
  }
  throw new Error('Paylaşılabilir belge veya ekstre bulunamadı.');
}

export class DocumentCenterService {
  /**
   * Yeni belge yükler veya mevcut belgenin yeni versiyonunu (v2, v3) ekler
   */
  public static async uploadDocument(params: {
    tenantId: string;
    existingDocumentId?: string;
    category: DocumentItem['category'];
    folderName: string;
    documentNo?: string;
    title: string;
    description?: string;
    tags?: string[];
    fileName: string;
    fileSize: number;
    mimeType: string;
    fileUrl: string;
    uploadedByUserId: string;
    uploadedByName: string;
    changeSummary?: string;
    sharedWithMaliMusavir?: boolean;
  }): Promise<DocumentItem> {
    const {
      tenantId,
      existingDocumentId,
      category,
      folderName,
      documentNo,
      title,
      description,
      tags = [],
      fileName,
      fileSize,
      mimeType,
      fileUrl,
      uploadedByUserId,
      uploadedByName,
      changeSummary,
      sharedWithMaliMusavir = true,
    } = params;

    const now = new Date().toISOString();

    return await storage.runTransaction((draft: DatabaseState) => {
      if (!draft.documents) draft.documents = [];

      let doc: DocumentItem | undefined;

      if (existingDocumentId) {
        doc = draft.documents.find(d => d.id === existingDocumentId && (d.tenantId === tenantId || (!d.tenantId && tenantId === 'tnt-isbey')));
      }

      if (doc) {
        // Yeni Versiyon Ekleme
        const nextVer = doc.currentVersion + 1;
        const newVersion: DocumentVersion = {
          versionNumber: nextVer,
          fileUrl,
          fileName,
          fileSize,
          uploadedByUserId,
          uploadedByName,
          uploadedAt: now,
          changeSummary: changeSummary || `v${nextVer} versiyonu yüklendi.`,
        };

        doc.versions.unshift(newVersion);
        doc.currentVersion = nextVer;
        doc.fileUrl = fileUrl;
        doc.fileName = fileName;
        doc.fileSize = fileSize;
        doc.mimeType = mimeType;
        doc.updatedAt = now;

        ActivityAuditService.logActivityDraft(draft, {
          tenantId,
          userId: uploadedByUserId,
          userName: uploadedByName,
          actionType: 'UPLOAD',
          entityType: 'DOCUMENT',
          entityId: doc.id,
          title: `${doc.title} belgesine v${nextVer} versiyonu eklendi.`,
        });

        return doc;
      } else {
        // Sıfırdan Yeni Belge Oluşturma
        const docId = `doc-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        const initialVersion: DocumentVersion = {
          versionNumber: 1,
          fileUrl,
          fileName,
          fileSize,
          uploadedByUserId,
          uploadedByName,
          uploadedAt: now,
          changeSummary: changeSummary || 'İlk versiyon oluşturuldu.',
        };

        const newDoc: DocumentItem = {
          id: docId,
          tenantId,
          category,
          folderName: folderName || 'Genel',
          documentNo,
          title,
          description,
          tags,
          currentVersion: 1,
          versions: [initialVersion],
          fileUrl,
          fileName,
          fileSize,
          mimeType,
          sharedWithMaliMusavir,
          isArchived: false,
          createdAt: now,
          updatedAt: now,
        };

        draft.documents.unshift(newDoc);

        ActivityAuditService.logActivityDraft(draft, {
          tenantId,
          userId: uploadedByUserId,
          userName: uploadedByName,
          actionType: 'CREATE',
          entityType: 'DOCUMENT',
          entityId: newDoc.id,
          title: `Yeni belge yüklendi: ${newDoc.title}`,
        });

        return newDoc;
      }
    });
  }

  /**
   * Güvenli harici paylaşım token'ı üretir
   */
  public static async createShareToken(params: {
    tenantId: string;
    entityType: 'DOCUMENT' | 'ACCOUNT_STATEMENT' | 'INVOICE';
    entityId: string;
    title: string;
    password?: string;
    expiresInHours?: number;
    downloadLimit?: number;
  }): Promise<Omit<PublicShareToken, 'passwordHash'>> {
    const { tenantId, entityType, entityId, title, password, expiresInHours = 72, downloadLimit = 10 } = params;
    if (typeof entityId !== 'string' || !entityId.trim() || typeof title !== 'string' || !title.trim() || title.length > 500
      || (password !== undefined && (typeof password !== 'string' || password.length > 256))
      || !Number.isSafeInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 8760
      || !Number.isSafeInteger(downloadLimit) || downloadLimit < 1 || downloadLimit > 1000) {
      throw new Error('Paylaşım bilgileri geçersiz.');
    }
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresInHours * 60 * 60 * 1000).toISOString();
    const token = `isb_sh_${crypto.randomBytes(16).toString('hex')}`;

    const newToken: PublicShareToken = {
      id: crypto.randomUUID(),
      tenantId,
      entityType,
      entityId,
      token,
      hasPassword: !!password,
      passwordHash: password ? crypto.createHash('sha256').update(password).digest('hex') : undefined,
      expiresAt,
      downloadLimit,
      downloadCount: 0,
      isRevoked: false,
      title,
      createdAt: now.toISOString(),
    };

    return await storage.runTransaction((draft: DatabaseState) => {
      shareData(draft, tenantId, entityType, entityId);
      if (!draft.publicShareTokens) draft.publicShareTokens = [];
      draft.publicShareTokens.unshift(newToken);
      const { passwordHash: _passwordHash, ...safeToken } = newToken;
      return safeToken;
    });
  }

  /**
   * Paylaşım token'ını çözer ve doğrular
   */
  public static async resolveShareToken(tokenStr: string, passwordAttempt?: string) {
    const findToken = (db: DatabaseState) => {
      const token = db.publicShareTokens?.find(t => t.token === tokenStr && !t.isRevoked);
      if (!token || !Number.isFinite(Date.parse(token.expiresAt)) || Date.parse(token.expiresAt) < Date.now()) {
        throw new Error('Paylaşım bağlantısı geçersiz veya süresi dolmuş.');
      }
      if (token.downloadLimit > 0 && token.downloadCount >= token.downloadLimit) {
        throw new Error('Bu paylaşım bağlantısının görüntüleme limiti dolmuştur.');
      }
      return token;
    };

    const current = storage.getState();
    const existing = findToken(current);
    if (existing.hasPassword && !passwordAttempt) {
      shareData(current, existing.tenantId, existing.entityType, existing.entityId);
      return { requiresPassword: true };
    }

    return storage.runTransaction(db => {
      const token = findToken(db);
      if (token.hasPassword) {
        const submitted = crypto.createHash('sha256').update(passwordAttempt || '').digest();
        const expected = Buffer.from(token.passwordHash || '', 'hex');
        if (submitted.length !== expected.length || !crypto.timingSafeEqual(submitted, expected)) {
          throw new Error('Geçersiz paylaşım şifresi.');
        }
      }
      const data = shareData(db, token.tenantId, token.entityType, token.entityId);
      token.downloadCount = (token.downloadCount || 0) + 1;
      return { requiresPassword: false, token: { title: token.title, expiresAt: token.expiresAt }, data };
    });
  }
}

import crypto from 'node:crypto';

function getEncryptionKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY || 'dev-only-local-my-finance-personal-key-32bytes';
  return crypto.createHash('sha256').update(raw).digest();
}

/**
 * Mã hóa token ngân hàng bằng AES-256-GCM trước khi lưu vào database.
 * Chỉ chạy phía server, tuyệt đối không expose ra client.
 */
export function encryptSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(cipherText: string): string {
  const [ivB64, tagB64, dataB64] = String(cipherText || '').split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Dữ liệu mã hóa không hợp lệ.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]);
  return plain.toString('utf8');
}

/**
 * Che bớt số tài khoản ngân hàng khi hiển thị hoặc lưu bản sao hiển thị.
 * Ví dụ: "039718179" -> "•••• 8179"
 */
export function maskAccountNumber(accountNumber: string | null | undefined): string {
  const clean = String(accountNumber || '').replace(/\s+/g, '');
  if (!clean) return '••••';
  if (clean.length <= 4) return `•••• ${clean}`;
  return `•••• ${clean.slice(-4)}`;
}

/**
 * Xác minh header Authorization: Apikey <SEPAY_WEBHOOK_API_KEY> từ SePay Webhook.
 * Dùng timingSafeEqual để chống timing attack.
 */
export function verifySePayWebhookAuth(authHeader: string | undefined, expectedApiKey: string): boolean {
  if (!authHeader || !expectedApiKey) return false;
  const trimmed = authHeader.trim();
  const match = trimmed.match(/^(?:Apikey|Bearer)\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  if (!provided) return false;

  const provBuf = Buffer.from(provided);
  const expBuf = Buffer.from(expectedApiKey.trim());
  if (provBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(provBuf, expBuf);
}

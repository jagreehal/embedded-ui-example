import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const hashSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');

/** 32 random bytes: an API key, a token or an encryption key. */
export const createSecret = (): string => randomBytes(32).toString('base64url');

export type Vault = {
  /** The owner names the record, so a value copied to another record fails to open. */
  readonly seal: (text: string, owner: string) => string;
  readonly open: (sealed: string, owner: string) => string;
};

/** Encrypts what the database must not hold in the clear. AES-256-GCM, so a changed value fails to open. */
export const createVault = (encryptionKey: string): Vault => {
  const key = Buffer.from(encryptionKey, 'base64url');

  return {
    seal: (text, owner) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(owner));
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);

      return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
    },
    open: (sealed, owner) => {
      const [iv = '', tag = '', encrypted = ''] = sealed.split('.');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(owner));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));

      return Buffer.concat([decipher.update(encrypted, 'base64url'), decipher.final()]).toString('utf8');
    },
  };
};

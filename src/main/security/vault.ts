import * as electron from 'electron';
import type { MailMapDB } from '../db/database';

export const VAULT_KEYS = {
  GMAIL_CLIENT_ID: 'gmail_client_id',
  GMAIL_CLIENT_SECRET: 'gmail_client_secret',
  GMAIL_REFRESH_TOKEN: 'gmail_refresh_token',
  GMAIL_ACCESS_TOKEN: 'gmail_access_token',
  GMAIL_TOKEN_EXPIRY: 'gmail_token_expiry',
  GMAIL_EMAIL_ADDRESS: 'gmail_email_address',
  AI_PROVIDER: 'ai_provider',
  AI_MODEL: 'ai_model',
  AI_API_KEY: 'ai_api_key',
  CARTO_API_KEY: 'carto_api_key',
} as const;

export const SECRET_KEYS = VAULT_KEYS;

export type VaultKey = (typeof VAULT_KEYS)[keyof typeof VAULT_KEYS];

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface CustomCryptoAdapter {
  encrypt(plainText: string): string;
  decrypt(cipherText: string): string;
}

export interface SecretVaultOptions {
  safeStorage?: SafeStorageLike | null;
  crypto?: CustomCryptoAdapter;
}

const SECRET_DB_PREFIX = 'secret:';
const DPAPI_PREFIX = 'dpapi:';
const CUSTOM_PREFIX = 'custom:';
const FALLBACK_PREFIX = 'plain-fallback:';

let fallbackWarningEmitted = false;

function resolveElectronSafeStorage(): SafeStorageLike | null {
  try {
    const mod = electron as unknown as { safeStorage?: SafeStorageLike } | string | null;
    if (
      mod &&
      typeof mod === 'object' &&
      mod.safeStorage &&
      typeof mod.safeStorage.isEncryptionAvailable === 'function'
    ) {
      return mod.safeStorage;
    }
  } catch {
    // Hors environnement Electron (ex: Vitest / Node CLI)
  }
  return null;
}

export function maskSecretValue(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= 4) {
    return '••••••••';
  }
  if (trimmed.length <= 6) {
    return `••••${trimmed.slice(-2)}`;
  }
  return `••••${trimmed.slice(-4)}`;
}

export class SecretVault {
  private readonly db: MailMapDB;
  private readonly options?: SecretVaultOptions;

  constructor(db: MailMapDB, options?: SecretVaultOptions) {
    this.db = db;
    this.options = options;
  }

  private toDbKey(key: string): string {
    return key.startsWith(SECRET_DB_PREFIX) ? key : `${SECRET_DB_PREFIX}${key}`;
  }

  private getActiveSafeStorage(): SafeStorageLike | null {
    if (this.options && 'safeStorage' in this.options) {
      const injected = this.options.safeStorage;
      if (injected && injected.isEncryptionAvailable()) {
        return injected;
      }
      return null;
    }
    const nativeSafeStorage = resolveElectronSafeStorage();
    if (nativeSafeStorage && nativeSafeStorage.isEncryptionAvailable()) {
      return nativeSafeStorage;
    }
    return null;
  }

  setSecret(key: string, value: string): void {
    const dbKey = this.toDbKey(key);
    const activeSafeStorage = this.getActiveSafeStorage();

    if (activeSafeStorage) {
      const encrypted = activeSafeStorage.encryptString(value);
      this.db.setRawSetting(dbKey, `${DPAPI_PREFIX}${encrypted.toString('base64')}`);
      return;
    }

    if (this.options?.crypto) {
      const encrypted = this.options.crypto.encrypt(value);
      this.db.setRawSetting(dbKey, `${CUSTOM_PREFIX}${encrypted}`);
      return;
    }

    if (!fallbackWarningEmitted) {
      fallbackWarningEmitted = true;
      console.warn(
        '[SecretVault] electron.safeStorage non disponible hors Electron — utilisation du repli local plain-fallback.'
      );
    }
    const encoded = Buffer.from(value, 'utf8').toString('base64');
    this.db.setRawSetting(dbKey, `${FALLBACK_PREFIX}${encoded}`);
  }

  getSecret(key: string): string | null {
    const raw = this.db.getRawSetting(this.toDbKey(key));
    if (raw == null) return null;

    if (raw.startsWith(DPAPI_PREFIX)) {
      const activeSafeStorage = this.getActiveSafeStorage();
      if (!activeSafeStorage) {
        return null;
      }
      try {
        const buffer = Buffer.from(raw.slice(DPAPI_PREFIX.length), 'base64');
        return activeSafeStorage.decryptString(buffer);
      } catch {
        return null;
      }
    }

    if (raw.startsWith(CUSTOM_PREFIX)) {
      if (!this.options?.crypto) return null;
      try {
        return this.options.crypto.decrypt(raw.slice(CUSTOM_PREFIX.length));
      } catch {
        return null;
      }
    }

    if (raw.startsWith(FALLBACK_PREFIX)) {
      try {
        return Buffer.from(raw.slice(FALLBACK_PREFIX.length), 'base64').toString('utf8');
      } catch {
        return null;
      }
    }

    return null;
  }

  deleteSecret(key: string): void {
    this.db.deleteRawSetting(this.toDbKey(key));
  }

  hasSecret(key: string): boolean {
    const val = this.getSecret(key);
    return val !== null && val.length > 0;
  }

  maskSecret(value: string | null): string | null {
    return maskSecretValue(value);
  }

  static maskSecret(value: string | null): string | null {
    return maskSecretValue(value);
  }
}

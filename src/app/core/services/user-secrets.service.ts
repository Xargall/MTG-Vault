import { Injectable, inject, signal } from '@angular/core';

import { BackupSyncService } from './backup-sync.service';
import { ActiveFunctions } from '../backend/functions';

const GEMINI_SECRET_NAME = 'gemini_api_key';

/**
 * Client for the per-user secrets stored in Supabase Vault (see
 * supabase/sql/012_user_secrets.sql) - currently just the user's own Gemini
 * API key. The decrypted value never comes back to the browser once saved;
 * only has_user_secret's existence check does, so the UI can show "key on
 * file" without ever re-reading the key itself.
 */
@Injectable({ providedIn: 'root' })
export class UserSecretsService {
  private readonly functions = inject(ActiveFunctions);
  private readonly backup = inject(BackupSyncService);

  // null = not checked yet (or the check itself failed) - treated as "don't
  // know", not "no key", so callers can fail open rather than hiding a
  // working feature behind a flaky status check.
  readonly hasGeminiKey = signal<boolean | null>(null);

  async refreshGeminiKeyStatus(): Promise<void> {
    try {
      this.hasGeminiKey.set(await this.functions.hasSecret(GEMINI_SECRET_NAME));
    } catch {
      this.hasGeminiKey.set(null);
    }
  }

  async saveGeminiKey(key: string): Promise<void> {
    await this.functions.saveSecret(GEMINI_SECRET_NAME, key);
    this.backup.pushSecret(GEMINI_SECRET_NAME, key);
    this.hasGeminiKey.set(true);
  }

  async testGeminiKey(key: string): Promise<boolean> {
    const { data, error } = await this.functions.invoke<{ valid?: boolean }>('gemini-ocr', { testApiKey: key });
    if (error) return false;
    return !!data?.valid;
  }
}

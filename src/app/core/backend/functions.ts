import { Injectable, inject } from '@angular/core';
import { FunctionsHttpError } from '@supabase/supabase-js';

import { environment } from '../../../environments/environment';
import { DjangoApi, ApiError } from './django-api';
import { isDjangoBackend } from './index';
import { SupabaseService } from '../services/supabase.service';

export interface InvokeResult<T> {
  data: T | null;
  error: Error | null;
}

/** Proxys (Edge Functions bzw. /api/proxy/*) und Nutzer-Secrets. Fehler kommen wie beim Supabase-SDK als `{data, error}`; HTTP-Fehler als FunctionsHttpError, damit `error.context.status`/`.json()` bei den Aufrufern gleich bleiben. */
export abstract class FunctionsPort {
  abstract invoke<T>(name: string, body: unknown, opts?: { timeout?: number }): Promise<InvokeResult<T>>;
  abstract hasSecret(name: string): Promise<boolean>;
  abstract saveSecret(name: string, value: string): Promise<void>;
  /** Header für direkte fetch()-Aufrufe an den Scryfall-Proxy. */
  abstract proxyHeaders(): Promise<Record<string, string>>;
}

/** Scryfall-Proxy (Edge Function bzw. Django) - die Basis wird einmal beim Laden aus der Umgebung bestimmt. */
const scryfallRoot = isDjangoBackend() ? `${(environment.backupApiUrl ?? '').replace(/\/$/, '')}/api/proxy` : `${environment.supabaseUrl}/functions/v1/scryfall-proxy`;
export const SCRYFALL_PROXY_BASE = isDjangoBackend() ? `${scryfallRoot}/scryfall` : scryfallRoot;
export const SCRYFALL_BULK_PROXY_BASE = isDjangoBackend() ? `${scryfallRoot}/scryfall-bulk` : `${scryfallRoot}/bulk-file`;

@Injectable({ providedIn: 'root' })
export class SupabaseFunctions extends FunctionsPort {
  private readonly supabase = inject(SupabaseService);

  invoke<T>(name: string, body: unknown, opts?: { timeout?: number }) {
    return this.supabase.client.functions.invoke<T>(name, { body: body as Record<string, unknown>, ...opts }) as Promise<InvokeResult<T>>;
  }

  async hasSecret(name: string) {
    const { data, error } = await this.supabase.client.rpc('has_user_secret', { p_secret_name: name });
    if (error) throw error;
    return !!data;
  }

  async saveSecret(name: string, value: string) {
    const { error } = await this.supabase.client.rpc('set_user_secret', { p_secret_name: name, p_secret_value: value });
    if (error) throw error;
  }

  async proxyHeaders() {
    return { apikey: environment.supabaseAnonKey, Authorization: `Bearer ${this.supabase.session()?.access_token ?? environment.supabaseAnonKey}` };
  }
}

// Edge-Function-Name -> Django-Proxy-Pfad (Aufrufer behalten die Supabase-Namen)
const PROXY: Record<string, string> = {
  'edhrec-proxy': 'edhrec',
  'commanderspellbook-proxy': 'commanderspellbook',
  'moxfield-proxy': 'moxfield',
  'mtgo-proxy': 'mtgo',
  'ygoprodeck-decks-proxy': 'ygoprodeck-decks',
  'gemini-ocr': 'gemini',
};

@Injectable({ providedIn: 'root' })
export class DjangoFunctions extends FunctionsPort {
  private readonly api = inject(DjangoApi);

  async invoke<T>(name: string, body: unknown): Promise<InvokeResult<T>> {
    const path = PROXY[name];
    if (!path) return { data: null, error: new Error(`Unbekannter Proxy: ${name}`) };
    try {
      return { data: await this.api.request<T>('POST', `/api/proxy/${path}/`, { body }), error: null };
    } catch (e) {
      if (!(e instanceof ApiError)) return { data: null, error: e as Error };
      const payload = typeof e.detail === 'string' || e.detail == null ? { error: e.detail ?? `HTTP ${e.status}` } : e.detail;
      return { data: null, error: new FunctionsHttpError(new Response(JSON.stringify(payload), { status: e.status })) };
    }
  }

  async hasSecret(name: string) {
    return !!(await this.api.request<{ exists: boolean }>('GET', `/me/secrets/${name}/`)).exists;
  }

  async saveSecret(name: string, value: string) {
    await this.api.request('PUT', `/me/secrets/${name}/`, { body: { value } });
  }

  async proxyHeaders(): Promise<Record<string, string>> {
    const token = await this.api.bearer();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }
}

@Injectable({ providedIn: 'root', useFactory: () => (isDjangoBackend() ? inject(DjangoFunctions) : inject(SupabaseFunctions)) })
export abstract class ActiveFunctions extends FunctionsPort {}

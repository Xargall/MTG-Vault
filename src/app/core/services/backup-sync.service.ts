import { Injectable, inject, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import { isDjangoBackend } from '../backend';
import { SupabaseService } from './supabase.service';

export type BackupTable = 'collection_cards' | 'decks' | 'deck_cards' | 'wishlist';

/** Supabase-Tabelle -> Django-Ressource (siehe mtg-vault-backend, Feldnamen sind dort 1:1 wie PostgREST). */
const RESOURCE: Record<BackupTable, string> = {
  collection_cards: 'collection-cards',
  decks: 'decks',
  deck_cards: 'deck-cards',
  wishlist: 'wishlist',
};

/**
 * Beide Job-Arten gleichen den *aktuellen* Supabase-Zustand ab, statt eine Payload nachzubauen: die Zeilen werden
 * frisch aus Supabase gelesen und unverändert an Django geschickt (gleiche IDs, Werte, created_at). Dadurch sind
 * Retries, doppelte Jobs und eine geänderte Reihenfolge harmlos.
 *  - ids:   genau diese Zeilen; in Supabase nicht mehr vorhanden -> in Django löschen.
 *  - scope: alle Zeilen, die auf die eq-Filter passen (z. B. {game_id, card_id} oder {deck_id}); Django-Zeilen
 *           im Scope, die es in Supabase nicht mehr gibt, werden gelöscht.
 */
export type SyncJob =
  | { kind: 'ids'; table: BackupTable; ids: string[]; userId: string }
  | { kind: 'scope'; table: BackupTable; filter: Record<string, string>; userId: string }
  // Profil (user_metadata) und Avatar werden ebenfalls aus Supabase zurückgelesen, daher persistierbar.
  | { kind: 'profile'; userId: string }
  | { kind: 'avatar'; path: string; userId: string };

const STORAGE_KEY = 'backupSync.queue.v1';
const MAX_QUEUE = 2000; // shortcut: bei Überlauf fliegen die ältesten Jobs raus, den Rest holt der Reconcile-Lauf (Phase 5)
const DEBOUNCE_MS = 300;
const MAX_BACKOFF_MS = 5 * 60_000;
const CHUNK = 200;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Netzwerkfehler, 5xx, 401 (Token wird gerade erneuert), 408 und 429 sind vorübergehend - alles andere würde nie klappen. */
function isRetryable(e: unknown): boolean {
  if (e instanceof HttpError) return e.status >= 500 || [401, 408, 429].includes(e.status);
  return true;
}

/**
 * Dual-Write ins Django-Backup. Supabase bleibt Source of Truth: Aufrufer rufen syncIds/syncScope *nach* einem
 * erfolgreichen Supabase-Write, fire-and-forget. Fehler hier dürfen die App nie beeinträchtigen. Aus, solange
 * `environment.backupApiUrl` leer ist; Gast-Accounts werden nicht gespiegelt.
 */
@Injectable({ providedIn: 'root' })
export class BackupSyncService {
  private readonly supabase = inject(SupabaseService);
  private readonly baseUrl = (
    isDjangoBackend() ? '' : ((environment as { backupApiUrl?: string }).backupApiUrl ?? '')
  ).replace(/\/$/, '');

  private queue: SyncJob[] = this.load();
  private flushing = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;

  /** Jobs, die Django dauerhaft abgelehnt hat (4xx) - nur zur Anzeige/Diagnose. */
  readonly rejectedJobs = signal(0);

  constructor() {
    if (!this.baseUrl) return;
    window.addEventListener('online', () => this.schedule(0));
    if (this.queue.length > 0) this.schedule(DEBOUNCE_MS);
  }

  get enabled(): boolean {
    return this.baseUrl !== '';
  }

  syncIds(table: BackupTable, ids: string[]): void {
    if (ids.length === 0) return;
    const userId = this.currentUserId();
    if (!userId) return;
    // In einen noch wartenden Job derselben Tabelle mergen (Zustandsabgleich, Reihenfolge innerhalb der Tabelle egal).
    const existing = this.queue.find(
      (j) => j.kind === 'ids' && j.table === table && j.userId === userId,
    );
    if (existing?.kind === 'ids') existing.ids = [...new Set([...existing.ids, ...ids])];
    else this.enqueue({ kind: 'ids', table, ids: [...new Set(ids)], userId });
  }

  syncScope(table: BackupTable, filter: Record<string, string>): void {
    const userId = this.currentUserId();
    if (!userId) return;
    if (
      !this.queue.some(
        (j) =>
          j.kind === 'scope' &&
          j.table === table &&
          JSON.stringify(j.filter) === JSON.stringify(filter) &&
          j.userId === userId,
      )
    ) {
      this.enqueue({ kind: 'scope', table, filter, userId });
    }
  }

  syncProfile(): void {
    const userId = this.currentUserId();
    if (userId && !this.queue.some((j) => j.kind === 'profile' && j.userId === userId)) {
      this.enqueue({ kind: 'profile', userId });
    }
  }

  /** `path` = Objektpfad im Supabase-Bucket `avatars` (z. B. `<uid>/avatar.jpg`). */
  syncAvatar(path: string): void {
    const userId = this.currentUserId();
    if (
      userId &&
      !this.queue.some((j) => j.kind === 'avatar' && j.path === path && j.userId === userId)
    ) {
      this.enqueue({ kind: 'avatar', path, userId });
    }
  }

  /**
   * Secrets lassen sich aus Supabase nicht zurücklesen (Vault) und dürfen nicht im Klartext in der persistenten
   * Queue landen. Deshalb: nur im Speicher, ein paar Versuche, dann aufgeben - das Backup hat den Key dann nicht,
   * bis er erneut gespeichert wird (der Reconcile-Lauf kann Secrets mit lesendem Token nicht entschlüsseln).
   */
  pushSecret(name: string, value: string): void {
    if (!this.currentUserId()) return;
    void (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const session = (await this.supabase.client.auth.getSession()).data.session;
          if (!session) return;
          await this.request('PUT', `/me/secrets/${name}/`, session.access_token, { value });
          return;
        } catch (e) {
          if (!isRetryable(e)) break;
          await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
        }
      }
      console.warn('[backup-sync] Secret nicht ins Backup gespiegelt:', name);
    })();
  }

  /** Arbeitet die Queue der Reihe nach ab; beim ersten vorübergehenden Fehler Abbruch + Backoff. */
  async flush(): Promise<void> {
    if (!this.enabled || this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue[0];
        try {
          const session = (await this.supabase.client.auth.getSession()).data.session;
          if (!session) throw new HttpError(401, 'keine Session'); // ausgeloggt: Job behalten, später erneut
          if (session.user.id !== job.userId) {
            console.warn('[backup-sync] Job eines anderen Users verworfen', job.kind);
          } else {
            await this.run(job, session.access_token);
          }
        } catch (e) {
          if (isRetryable(e)) throw e;
          // Permanent abgelehnt (z. B. 400/404/409): nicht endlos wiederholen; der Reconcile-Lauf (Phase 5) deckt es auf.
          console.warn('[backup-sync] Job verworfen', job, e);
          this.rejectedJobs.update((n) => n + 1);
        }
        this.queue.shift();
        this.persist();
      }
      this.failures = 0;
    } catch (e) {
      this.failures++;
      console.warn('[backup-sync] Django nicht erreichbar, neuer Versuch folgt', e);
      this.schedule(Math.min(1000 * 2 ** this.failures, MAX_BACKOFF_MS));
    } finally {
      this.flushing = false;
    }
  }

  // --- intern ---------------------------------------------------------------------------------

  private currentUserId(): string | null {
    if (!this.enabled) return null;
    const user = this.supabase.session()?.user;
    return user && !user.is_anonymous ? user.id : null;
  }

  private enqueue(job: SyncJob): void {
    this.queue.push(job);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    this.persist();
    this.schedule(DEBOUNCE_MS);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  private load(): SyncJob[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
      return Array.isArray(parsed) ? (parsed as SyncJob[]) : [];
    } catch {
      return [];
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.queue));
    } catch {
      /* Speicher voll/gesperrt: Queue bleibt im Speicher, nur der Neustart-Schutz fehlt */
    }
  }

  private async run(job: SyncJob, token: string): Promise<void> {
    if (job.kind === 'profile') return this.runProfile(token);
    if (job.kind === 'avatar') return this.runAvatar(job, token);
    const rows = job.kind === 'ids' ? await this.readByIds(job) : await this.readScope(job);
    const found = new Set(rows.map((r) => r['id'] as string));
    for (let i = 0; i < rows.length; i += 500) {
      await this.request('POST', `${RESOURCE[job.table]}/bulk/`, token, rows.slice(i, i + 500));
    }
    const stale =
      job.kind === 'ids'
        ? job.ids.filter((id) => !found.has(id))
        : (await this.listBackup(job, token)).filter((id) => !found.has(id));
    for (const id of stale) {
      await this.request('DELETE', `${RESOURCE[job.table]}/${id}/`, token, undefined, [404]);
    }
  }

  private async runProfile(token: string): Promise<void> {
    const { data, error } = await this.supabase.client.auth.getUser();
    if (error || !data.user) throw error ?? new Error('kein User');
    await this.request('PATCH', '/me/', token, { user_metadata: data.user.user_metadata });
  }

  private async runAvatar(job: Extract<SyncJob, { kind: 'avatar' }>, token: string): Promise<void> {
    const { data, error } = await this.supabase.client.storage.from('avatars').download(job.path);
    if (error) {
      if (/not.?found/i.test(error.message)) return; // inzwischen gelöscht: nichts zu spiegeln
      throw error;
    }
    const form = new FormData();
    form.append('file', data, job.path.split('/').pop());
    await this.request('PUT', '/me/avatar/', token, form);
  }

  private async readByIds(
    job: Extract<SyncJob, { kind: 'ids' }>,
  ): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    for (let i = 0; i < job.ids.length; i += CHUNK) {
      const { data, error } = await this.supabase.client
        .from(job.table)
        .select('*')
        .in('id', job.ids.slice(i, i + CHUNK));
      if (error) throw error;
      rows.push(...(data ?? []));
    }
    return rows;
  }

  private async readScope(
    job: Extract<SyncJob, { kind: 'scope' }>,
  ): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += 1000) {
      let query = this.supabase.client.from(job.table).select('*');
      for (const [column, value] of Object.entries(job.filter)) query = query.eq(column, value);
      const { data, error } = await query.order('id').range(from, from + 999);
      if (error) throw error;
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) return rows;
    }
  }

  /** IDs, die Django im Scope bereits hat (Filter heißen dort genauso wie die Supabase-Spalten). */
  private async listBackup(
    job: Extract<SyncJob, { kind: 'scope' }>,
    token: string,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (let offset = 0; ; offset += 5000) {
      const params = new URLSearchParams({ ...job.filter, limit: '5000', offset: String(offset) });
      const page = (await this.request('GET', `${RESOURCE[job.table]}/?${params}`, token)) as {
        results: { id: string }[];
      };
      ids.push(...page.results.map((r) => r.id));
      if (page.results.length < 5000) return ids;
    }
  }

  private async request(
    method: string,
    path: string,
    token: string,
    body?: unknown,
    okStatuses: number[] = [],
  ): Promise<unknown> {
    // '/me/...' liegt im Backend außerhalb von /api/. FormData bekommt den Content-Type (inkl. Boundary) vom Browser.
    const isForm = body instanceof FormData;
    const response = await fetch(
      path.startsWith('/') ? `${this.baseUrl}${path}` : `${this.baseUrl}/api/${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined || isForm ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      },
    );
    if (!response.ok && !okStatuses.includes(response.status)) {
      throw new HttpError(
        response.status,
        `${method} ${path}: ${(await response.text()).slice(0, 300)}`,
      );
    }
    return response.status === 204 || okStatuses.includes(response.status) ? null : response.json();
  }
}

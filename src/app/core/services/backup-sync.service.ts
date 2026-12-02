import { Injectable, inject, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import { isDjangoBackend } from '../backend';
import { SupabaseService } from './supabase.service';

export type BackupTable = 'collection_cards' | 'decks' | 'deck_cards' | 'wishlist';

/** Supabase table -> Django resource (see mtg-vault-backend, field names there are 1:1 like PostgREST). */
const RESOURCE: Record<BackupTable, string> = {
  collection_cards: 'collection-cards',
  decks: 'decks',
  deck_cards: 'deck-cards',
  wishlist: 'wishlist',
};

/**
 * Both job kinds reconcile the *current* Supabase state instead of rebuilding a payload: the rows are
 * read fresh from Supabase and sent unchanged to Django (same IDs, values, created_at). That makes
 * retries, duplicate jobs and a changed order harmless.
 *  - ids:   exactly these rows; no longer present in Supabase -> delete in Django.
 *  - scope: all rows matching the eq filters (e.g. {game_id, card_id} or {deck_id}); Django rows
 *           in scope that no longer exist in Supabase are deleted.
 */
export type SyncJob =
  | { kind: 'ids'; table: BackupTable; ids: string[]; userId: string }
  | { kind: 'scope'; table: BackupTable; filter: Record<string, string>; userId: string }
  // Profile (user_metadata) and avatar are also read back from Supabase, hence persistable.
  | { kind: 'profile'; userId: string }
  | { kind: 'avatar'; path: string; userId: string };

const STORAGE_KEY = 'backupSync.queue.v1';
const MAX_QUEUE = 2000; // shortcut: on overflow the oldest jobs are dropped, the reconcile run catches the rest (phase 5)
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

/** Network errors, 5xx, 401 (token is being refreshed), 408 and 429 are transient - everything else would never succeed. */
function isRetryable(e: unknown): boolean {
  if (e instanceof HttpError) return e.status >= 500 || [401, 408, 429].includes(e.status);
  return true;
}

/**
 * Dual-write into the Django backup. Supabase stays the source of truth: callers call syncIds/syncScope *after* a
 * successful Supabase write, fire-and-forget. Errors here must never affect the app. Off while
 * `environment.backupApiUrl` is empty; guest accounts are not mirrored.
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

  /** Jobs Django rejected permanently (4xx) - for display/diagnostics only. */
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
    // Merge into a still waiting job of the same table (state reconciliation, order within the table does not matter).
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

  /** `path` = object path in the Supabase bucket `avatars` (e.g. `<uid>/avatar.jpg`). */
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
   * Secrets cannot be read back from Supabase (Vault) and must not end up in plaintext in the persistent
   * queue. Hence: in memory only, a few attempts, then give up - the backup then does not have the key
   * until it is saved again (the reconcile run cannot decrypt secrets with a read-only token).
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
      console.warn('[backup-sync] Secret not mirrored to the backup:', name);
    })();
  }

  /** Works through the queue in order; stops with backoff on the first transient error. */
  async flush(): Promise<void> {
    if (!this.enabled || this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue[0];
        try {
          const session = (await this.supabase.client.auth.getSession()).data.session;
          if (!session) throw new HttpError(401, 'no session'); // signed out: keep the job, retry later
          if (session.user.id !== job.userId) {
            console.warn('[backup-sync] Job eines anderen Users verworfen', job.kind);
          } else {
            await this.run(job, session.access_token);
          }
        } catch (e) {
          if (isRetryable(e)) throw e;
          // Permanently rejected (e.g. 400/404/409): do not retry forever; the reconcile run (phase 5) will uncover it.
          console.warn('[backup-sync] Job verworfen', job, e);
          this.rejectedJobs.update((n) => n + 1);
        }
        this.queue.shift();
        this.persist();
      }
      this.failures = 0;
    } catch (e) {
      this.failures++;
      console.warn('[backup-sync] Django unreachable, will retry', e);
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
      /* Storage full/blocked: the queue stays in memory, only the restart protection is missing */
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
    if (error || !data.user) throw error ?? new Error('no user');
    await this.request('PATCH', '/me/', token, { user_metadata: data.user.user_metadata });
  }

  private async runAvatar(job: Extract<SyncJob, { kind: 'avatar' }>, token: string): Promise<void> {
    const { data, error } = await this.supabase.client.storage.from('avatars').download(job.path);
    if (error) {
      if (/not.?found/i.test(error.message)) return; // deleted in the meantime: nothing to mirror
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

  /** IDs Django already has in scope (filters there are named exactly like the Supabase columns). */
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
    // '/me/...' lives outside /api/ in the backend. FormData gets its Content-Type (incl. boundary) from the browser.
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

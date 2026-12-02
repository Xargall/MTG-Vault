import { Injectable, inject, signal } from '@angular/core';
import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';

import { environment } from '../../../environments/environment';
import { DjangoApi } from '../backend/django-api';
import { isDjangoBackend } from '../backend';
import { failoverFetch, mirrorFetch } from './backup-failover';

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  // Django mode: this client is only the read access to the card mirrors (requests go translated to Django, never to Supabase).
  // Otherwise: reads from the Django backup on a Supabase outage (only when backupApiUrl is set).
  private readonly django = isDjangoBackend() ? inject(DjangoApi) : null;
  readonly client: SupabaseClient = createClient(environment.supabaseUrl || 'http://unused.invalid', environment.supabaseAnonKey || 'unused', {
    global: { fetch: isDjangoBackend() ? mirrorFetch(() => this.django!.bearer()) : failoverFetch() },
    auth: isDjangoBackend() ? { persistSession: false, autoRefreshToken: false } : undefined,
  });

  readonly session = signal<Session | null>(null);

  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((resolve) => {
    this.resolveReady = resolve;
  });

  constructor() {
    this.client.auth.getSession().then(({ data }) => {
      this.session.set(data.session);
      this.resolveReady();
    });

    this.client.auth.onAuthStateChange((_event, session) => {
      this.session.set(session);
    });
  }
}

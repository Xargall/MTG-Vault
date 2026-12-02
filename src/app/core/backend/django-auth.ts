import { Injectable, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AuthPort } from './auth.port';
import { ApiError, DjangoApi } from './django-api';

const PENDING_INVITE_TOKEN_KEY = 'tcgvault.pendingInviteToken';

/** Anmeldung gegen das eigene Django-Backend (eigene Tokens, kein Supabase). */
@Injectable({ providedIn: 'root' })
export class DjangoAuth extends AuthPort {
  private readonly api = inject(DjangoApi);
  readonly session = this.api.session;
  readonly ready = this.api.ready;

  onSignedIn(cb: () => void) {
    this.api.onSignedIn(cb);
  }

  signUp(email: string, password: string, inviteToken: string) {
    return this.api.login('/auth/password/signup/', { email, password, invite_token: inviteToken });
  }

  signInWithPassword(email: string, password: string) {
    return this.api.login('/auth/password/login/', { email, password });
  }

  /** Google Identity Services liefert ein ID-Token (kein Redirect); das Backend prüft es und verlangt für neue Konten den vorgemerkten Einladungs-Token. */
  async signInWithGoogle() {
    const clientId = (environment as { googleClientId?: string }).googleClientId;
    if (!clientId) throw new Error('google_not_configured');
    await loadGoogleScript();
    const credential = await new Promise<string>((resolve, reject) => {
      const g = (window as unknown as { google: GoogleIdentity }).google.accounts.id;
      g.initialize({ client_id: clientId, callback: (r) => resolve(r.credential) });
      g.prompt((n) => {
        if (n.isNotDisplayed() || n.isSkippedMoment()) reject(new Error('google_prompt_unavailable'));
      });
    });
    await this.api.login('/auth/google/', { id_token: credential, invite_token: localStorage.getItem(PENDING_INVITE_TOKEN_KEY) });
    localStorage.removeItem(PENDING_INVITE_TOKEN_KEY);
  }

  async signInAnonymously() {
    await this.api.login('/auth/guest/', {});
    return true;
  }

  signOut() {
    return this.api.logout();
  }

  async updateUserMetadata(data: Record<string, unknown>) {
    const me = await this.api.request<{ user_metadata: Record<string, unknown> }>('PATCH', '/me/', { body: { user_metadata_merge: data } });
    this.api.patchUser({ user_metadata: me.user_metadata });
  }

  async uploadAvatar(file: File) {
    const form = new FormData();
    form.append('file', file);
    const { path } = await this.api.request<{ path: string }>('PUT', '/me/avatar/', { form });
    await this.updateUserMetadata({ avatar_url: `${this.api.base}${path}?v=${Date.now()}` });
  }

  async verifyInvite(code: string) {
    try {
      return (await this.api.request<{ token: string }>('POST', '/api/invites/verify/', { body: { code }, auth: false })).token;
    } catch (e) {
      if (e instanceof ApiError) return null;
      throw e;
    }
  }

  async isInvited() {
    return !!(await this.api.request<{ is_invited: boolean }>('GET', '/me/')).is_invited;
  }

  async redeemInvite(token: string) {
    return !!(await this.api.request<{ redeemed: boolean }>('POST', '/api/invites/redeem/', { body: { token } })).redeemed;
  }

  async deleteAccount() {
    await this.api.request('DELETE', '/me/');
    await this.api.logout();
  }
}

interface GoogleIdentity {
  accounts: {
    id: {
      initialize(o: { client_id: string; callback: (r: { credential: string }) => void }): void;
      prompt(cb: (n: { isNotDisplayed(): boolean; isSkippedMoment(): boolean }) => void): void;
    };
  };
}

function loadGoogleScript(): Promise<void> {
  if ((window as unknown as { google?: unknown }).google) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('google_script_failed'));
    document.head.appendChild(s);
  });
}

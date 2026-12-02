import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../services/supabase.service';
import { AuthPort } from './auth.port';

/** Bisheriges Verhalten (Supabase Auth/Storage), unverändert aus AuthService hierher verschoben. */
@Injectable({ providedIn: 'root' })
export class SupabaseAuth extends AuthPort {
  private readonly supabase = inject(SupabaseService);
  readonly session = this.supabase.session;
  readonly ready = this.supabase.ready;

  onSignedIn(cb: () => void) {
    this.supabase.client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session) cb();
    });
  }

  async signUp(email: string, password: string, inviteToken: string) {
    const { error } = await this.supabase.client.auth.signUp({
      email,
      password,
      options: { data: { invite_token: inviteToken } },
    });
    if (error) throw error;
  }

  async signInWithPassword(email: string, password: string) {
    const { error } = await this.supabase.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async signInWithGoogle() {
    const { error } = await this.supabase.client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) throw error;
  }

  async signInAnonymously() {
    const { data, error } = await this.supabase.client.auth.signInAnonymously();
    if (error) throw error;
    return !!data.user;
  }

  async signOut() {
    const { error } = await this.supabase.client.auth.signOut();
    if (error) throw error;
  }

  async updateUserMetadata(data: Record<string, unknown>) {
    const { error } = await this.supabase.client.auth.updateUser({ data });
    if (error) throw error;
  }

  /** Lädt in den eigenen Ordner des öffentlichen `avatars`-Buckets (immer derselbe Pfad = Upsert, Cache-Busting per ?v=). */
  async uploadAvatar(file: File) {
    const uid = this.session()?.user.id;
    if (!uid) throw new Error('not_authenticated');
    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${uid}/avatar.${ext}`;
    const { error: uploadError } = await this.supabase.client.storage
      .from('avatars')
      .upload(path, file, { upsert: true, cacheControl: '3600' });
    if (uploadError) throw uploadError;
    const { data } = this.supabase.client.storage.from('avatars').getPublicUrl(path);
    await this.updateUserMetadata({ avatar_url: `${data.publicUrl}?v=${Date.now()}` });
  }

  async verifyInvite(code: string) {
    const { data, error } = await this.supabase.client.rpc('verify_invite_code', { p_code: code });
    return error || !data ? null : (data as string);
  }

  async isInvited() {
    const uid = this.session()?.user.id;
    if (!uid) return false;
    const { data } = await this.supabase.client.from('invited_users').select('user_id').eq('user_id', uid).maybeSingle();
    return !!data;
  }

  async redeemInvite(token: string) {
    const { data } = await this.supabase.client.rpc('redeem_invite_for_current_user', { p_token: token });
    return !!data;
  }

  async deleteAccount() {
    await this.supabase.client.rpc('delete_unprivileged_account');
  }
}

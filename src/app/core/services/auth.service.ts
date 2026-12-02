import { Injectable, computed, inject } from '@angular/core';
import { Router } from '@angular/router';

import { BackupSyncService } from './backup-sync.service';
import { SupabaseService } from './supabase.service';
import { DemoSeedService } from './demo-seed.service';

const PENDING_INVITE_TOKEN_KEY = 'tcgvault.pendingInviteToken';
const GUEST_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService);
  private readonly backup = inject(BackupSyncService);
  private readonly demoSeed = inject(DemoSeedService);
  private readonly router = inject(Router);

  readonly session = this.supabase.session;
  readonly isAuthenticated = computed(() => this.session() !== null);

  // shortcut: guest feature-gating is disabled here on purpose so every
  // feature (the camera scanner above all - see demoScanGuard,
  // CollectionOverview, AppShell, ProfilePage, UserMenu) can be exercised
  // end-to-end while testing against a guest/anonymous session - that's the
  // only session a browser-automation tool like Playwright ever gets here,
  // since there's no real account to log into. The underlying Supabase
  // session is still genuinely anonymous (RLS/auth.uid() work exactly the
  // same); only the app's own "hide this from guests" checks are skipped.
  // Do NOT carry this line into master - a real deploy still needs guests
  // gated. Revert to `computed(() => this.session()?.user.is_anonymous === true)`
  // before any dev -> master release PR.
  readonly isGuest = computed(() => false);

  readonly guestExpiresAt = computed<Date | null>(() => {
    const user = this.session()?.user;
    if (!user?.is_anonymous) return null;
    return new Date(new Date(user.created_at).getTime() + GUEST_TTL_MS);
  });

  readonly isGuestExpired = computed(() => {
    const expiresAt = this.guestExpiresAt();
    return expiresAt !== null && expiresAt.getTime() <= Date.now();
  });

  /** Whether this user has ever explicitly picked a game (see GameService.chooseGame) - persisted in Supabase Auth user_metadata so it carries across devices, not just this browser's localStorage. */
  readonly hasChosenGame = computed(() => !!this.session()?.user.user_metadata?.['active_game']);

  /** Whether the one-time "set up your own Gemini key" onboarding hint has already been shown/dismissed - same user_metadata persistence pattern as hasChosenGame above. */
  readonly hasSeenGeminiOnboarding = computed(
    () => !!this.session()?.user.user_metadata?.['gemini_onboarding_seen'],
  );

  /** True for a Google-linked account - Supabase stamps the sign-in provider onto app_metadata (not user-editable, unlike user_metadata), so this can't be spoofed by a display-name/avatar edit. */
  readonly isGoogleAccount = computed(() => this.session()?.user.app_metadata?.['provider'] === 'google');

  /** display_name (our own override, set via updateDisplayName) beats Google's own full_name/name, which beats falling back to the local part of the email - guests have neither, so they get a fixed label instead. */
  readonly displayName = computed(() => {
    const user = this.session()?.user;
    if (!user) return '';
    if (user.is_anonymous) return 'Gast';
    const meta = user.user_metadata ?? {};
    const name = meta['display_name'] || meta['full_name'] || meta['name'];
    if (typeof name === 'string' && name.trim()) return name;
    return user.email?.split('@')[0] ?? 'Account';
  });

  /** Single uppercase letter for the avatar fallback when there's no picture. */
  readonly initial = computed(() => (this.displayName()[0] ?? '?').toUpperCase());

  /** Google's own profile picture, or our own Storage-hosted upload once set (see uploadAvatar) - both live in the same user_metadata.avatar_url slot, so an upload simply overrides whatever Google supplied. */
  readonly avatarUrl = computed<string | null>(() => {
    const url = this.session()?.user.user_metadata?.['avatar_url'];
    return typeof url === 'string' && url ? url : null;
  });

  // Supabase fires SIGNED_IN the instant signInAnonymously()'s network call
  // resolves - well before signInAsGuest() below goes on to await the demo
  // seed. Without this flag, the listener below would navigate to the
  // dashboard immediately, mounting it against an empty collection, then
  // demo-seeding's own internal game switches (see DemoSeedService.seed())
  // would re-trigger its data load two more times as it seeds each game in
  // turn - visibly flashing "no cards" (or the wrong game's cards) before
  // settling once seeding actually finishes. signInAsGuest() already
  // navigates itself once seeding is fully done, so this listener has
  // nothing useful to do for that path anyway.
  private suppressNextSignInNavigate = false;

  constructor() {
    // Catches the OAuth (Google) redirect back into the app: that's a fresh
    // page load at /auth/callback, not a navigation triggered by our own
    // sign-in calls, so nothing else in the app would otherwise notice the
    // session becoming ready and move off that page. Skip /auth/callback
    // itself here - that page runs its own async invite check first and
    // decides where to go (see finalizeGoogleSignIn).
    this.supabase.client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session && window.location.pathname !== '/auth/callback') {
        if (this.suppressNextSignInNavigate) {
          this.suppressNextSignInNavigate = false;
          return;
        }
        const redirectTo = new URLSearchParams(window.location.search).get('redirectTo') || '/';
        this.router.navigateByUrl(redirectTo);
      }
    });

    setInterval(() => this.checkGuestExpiry(), 60_000);
  }

  private async checkGuestExpiry() {
    if (this.isGuestExpired()) {
      await this.signOut();
      await this.router.navigate(['/login'], { queryParams: { error: 'demoExpired' } });
    }
  }

  async verifyInviteCode(code: string): Promise<string> {
    const { data, error } = await this.supabase.client.rpc('verify_invite_code', { p_code: code });
    if (error || !data) throw new Error('invite_invalid');
    return data as string;
  }

  recordPendingInviteToken(token: string) {
    localStorage.setItem(PENDING_INVITE_TOKEN_KEY, token);
  }

  private consumePendingInviteToken(): string | null {
    const token = localStorage.getItem(PENDING_INVITE_TOKEN_KEY);
    localStorage.removeItem(PENDING_INVITE_TOKEN_KEY);
    return token;
  }

  async isCurrentUserInvited(): Promise<boolean> {
    const uid = this.session()?.user.id;
    if (!uid) return false;
    const { data } = await this.supabase.client
      .from('invited_users')
      .select('user_id')
      .eq('user_id', uid)
      .maybeSingle();
    return !!data;
  }

  async finalizeGoogleSignIn(): Promise<'ok' | 'rejected'> {
    if (await this.isCurrentUserInvited()) return 'ok';

    const pendingToken = this.consumePendingInviteToken();
    if (pendingToken) {
      const { data } = await this.supabase.client.rpc('redeem_invite_for_current_user', {
        p_token: pendingToken,
      });
      if (data) return 'ok';
    }

    try {
      await this.supabase.client.rpc('delete_unprivileged_account');
    } catch {
      // best-effort cleanup; signOut() below still runs regardless
    }
    await this.signOut();
    return 'rejected';
  }

  async signUpWithEmail(email: string, password: string, inviteToken: string) {
    const { error } = await this.supabase.client.auth.signUp({
      email,
      password,
      options: { data: { invite_token: inviteToken } },
    });
    if (error) throw error;
  }

  async signInWithEmail(email: string, password: string) {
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

  async signInAsGuest() {
    this.suppressNextSignInNavigate = true;
    const { data, error } = await this.supabase.client.auth.signInAnonymously();
    if (error) {
      this.suppressNextSignInNavigate = false;
      throw error;
    }

    if (data.user) {
      await this.demoSeed.seed();
    }
  }

  async signOut() {
    const { error } = await this.supabase.client.auth.signOut();
    if (error) throw error;
  }

  async markGeminiOnboardingSeen() {
    const { error } = await this.supabase.client.auth.updateUser({ data: { gemini_onboarding_seen: true } });
    if (!error) this.backup.syncProfile();
  }

  async updateDisplayName(name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('name_required');
    const { error } = await this.supabase.client.auth.updateUser({ data: { display_name: trimmed } });
    if (error) throw error;
    this.backup.syncProfile();
  }

  /** Uploads to the user's own folder in the public `avatars` bucket (see supabase/sql/013_avatar_storage.sql - storage RLS only lets a user write under their own uid), then points user_metadata.avatar_url at its public URL. Always the same path (upsert) so a re-upload replaces rather than accumulates files; the cache-busting query param keeps the browser from keeping the old image around under that same URL. */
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
    const { error } = await this.supabase.client.auth.updateUser({
      data: { avatar_url: `${data.publicUrl}?v=${Date.now()}` },
    });
    if (error) throw error;
    this.backup.syncAvatar(path);
    this.backup.syncProfile();
  }
}

import { Injectable, computed, inject } from '@angular/core';
import { Router } from '@angular/router';

import { ActiveAuth } from '../backend';
import { BackupSyncService } from './backup-sync.service';
import { DemoSeedService } from './demo-seed.service';

const PENDING_INVITE_TOKEN_KEY = 'tcgvault.pendingInviteToken';
const GUEST_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly port = inject(ActiveAuth);
  private readonly backup = inject(BackupSyncService);
  private readonly demoSeed = inject(DemoSeedService);
  private readonly router = inject(Router);

  readonly session = this.port.session;
  readonly ready = this.port.ready;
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
    this.port.onSignedIn(() => {
      if (window.location.pathname !== '/auth/callback') {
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
    const token = await this.port.verifyInvite(code);
    if (!token) throw new Error('invite_invalid');
    return token;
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
    if (!this.session()?.user.id) return false;
    return this.port.isInvited();
  }

  async finalizeGoogleSignIn(): Promise<'ok' | 'rejected'> {
    if (await this.isCurrentUserInvited()) return 'ok';

    const pendingToken = this.consumePendingInviteToken();
    if (pendingToken) {
      if (await this.port.redeemInvite(pendingToken)) return 'ok';
    }

    try {
      await this.port.deleteAccount();
    } catch {
      // best-effort cleanup; signOut() below still runs regardless
    }
    await this.signOut();
    return 'rejected';
  }

  async signUpWithEmail(email: string, password: string, inviteToken: string) {
    await this.port.signUp(email, password, inviteToken);
  }

  async signInWithEmail(email: string, password: string) {
    await this.port.signInWithPassword(email, password);
  }

  async signInWithGoogle() {
    await this.port.signInWithGoogle();
  }

  async signInAsGuest() {
    this.suppressNextSignInNavigate = true;
    let created: boolean;
    try {
      created = await this.port.signInAnonymously();
    } catch (error) {
      this.suppressNextSignInNavigate = false;
      throw error;
    }

    if (created) {
      await this.demoSeed.seed();
    }
  }

  async signOut() {
    await this.port.signOut();
  }

  async markGeminiOnboardingSeen() {
    await this.port.updateUserMetadata({ gemini_onboarding_seen: true });
    this.backup.syncProfile();
  }

  async updateDisplayName(name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('name_required');
    await this.port.updateUserMetadata({ display_name: trimmed });
    this.backup.syncProfile();
  }

  /** Lädt das Profilbild hoch (Supabase-Bucket bzw. Django-Media-Volume, je nach Backend) und setzt user_metadata.avatar_url. */
  async uploadAvatar(file: File) {
    const uid = this.session()?.user.id;
    if (!uid) throw new Error('not_authenticated');
    await this.port.uploadAvatar(file);
    this.backup.syncAvatar(`${uid}/avatar.${file.name.split('.').pop()?.toLowerCase() || 'jpg'}`);
    this.backup.syncProfile();
  }
}

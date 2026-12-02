import { Signal } from '@angular/core';

/** User/session shape the app reads - deliberately the subset of supabase-js that all callers already use. */
export interface AppUser {
  id: string;
  email?: string | null;
  is_anonymous?: boolean;
  created_at: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
}

export interface AppSession {
  access_token: string;
  user: AppUser;
}

/** Sign-in/profile, independent of the backend (Supabase or own Django, see environment.backend). */
export abstract class AuthPort {
  abstract readonly session: Signal<AppSession | null>;
  /** Resolves once the stored session is loaded (guards wait for it). */
  abstract readonly ready: Promise<void>;
  /** Calls `cb` on every fresh sign-in (not when an old session is restored). */
  abstract onSignedIn(cb: () => void): void;
  abstract signUp(email: string, password: string, inviteToken: string): Promise<void>;
  abstract signInWithPassword(email: string, password: string): Promise<void>;
  abstract signInWithGoogle(): Promise<void>;
  /** true if a guest account was created. */
  abstract signInAnonymously(): Promise<boolean>;
  abstract signOut(): Promise<void>;
  /** Merges `data` into user_metadata (keys set to null are deleted). */
  abstract updateUserMetadata(data: Record<string, unknown>): Promise<void>;
  /** Uploads the image and points user_metadata.avatar_url at it. */
  abstract uploadAvatar(file: File): Promise<void>;
  /** Valid invite code -> redeem token, otherwise null. */
  abstract verifyInvite(code: string): Promise<string | null>;
  abstract isInvited(): Promise<boolean>;
  abstract redeemInvite(token: string): Promise<boolean>;
  abstract deleteAccount(): Promise<void>;
}

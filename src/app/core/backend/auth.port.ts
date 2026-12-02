import { Signal } from '@angular/core';

/** Nutzer-/Session-Form, die die App liest - bewusst die Teilmenge von supabase-js, die alle Aufrufer schon nutzen. */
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

/** Anmeldung/Profil, unabhängig vom Backend (Supabase oder eigenes Django, siehe environment.backend). */
export abstract class AuthPort {
  abstract readonly session: Signal<AppSession | null>;
  /** Erfüllt, sobald die gespeicherte Session geladen ist (Guards warten darauf). */
  abstract readonly ready: Promise<void>;
  /** Ruft `cb` bei jeder frischen Anmeldung auf (nicht beim Wiederherstellen einer alten Session). */
  abstract onSignedIn(cb: () => void): void;
  abstract signUp(email: string, password: string, inviteToken: string): Promise<void>;
  abstract signInWithPassword(email: string, password: string): Promise<void>;
  abstract signInWithGoogle(): Promise<void>;
  /** true, wenn ein Gast-Konto angelegt wurde. */
  abstract signInAnonymously(): Promise<boolean>;
  abstract signOut(): Promise<void>;
  /** Mischt `data` in user_metadata (Schlüssel mit null werden gelöscht). */
  abstract updateUserMetadata(data: Record<string, unknown>): Promise<void>;
  /** Lädt das Bild hoch und setzt user_metadata.avatar_url darauf. */
  abstract uploadAvatar(file: File): Promise<void>;
  /** Gültiger Einladungscode -> Einlöse-Token, sonst null. */
  abstract verifyInvite(code: string): Promise<string | null>;
  abstract isInvited(): Promise<boolean>;
  abstract redeemInvite(token: string): Promise<boolean>;
  abstract deleteAccount(): Promise<void>;
}

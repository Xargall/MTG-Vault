import { Injectable, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AuthPort } from './auth.port';
import { CollectionPort, DeckPort, GamesPort, WishlistPort } from './data.port';
import { DjangoAuth } from './django-auth';
import { DjangoCollection, DjangoDecks, DjangoGames, DjangoWishlist } from './django-data';
import { SupabaseAuth } from './supabase-auth';
import { SupabaseCollection, SupabaseDecks, SupabaseGames, SupabaseWishlist } from './supabase-data';

/** Which side leads the data: 'supabase' (so far) or 'django' (cutover). If the value is missing, it stays Supabase. */
export const isDjangoBackend = (): boolean => (environment as { backend?: string }).backend === 'django';

/** The active sign-in - callers inject `ActiveAuth`, never one of the adapters directly. */
@Injectable({ providedIn: 'root', useFactory: () => (isDjangoBackend() ? inject(DjangoAuth) : inject(SupabaseAuth)) })
export abstract class ActiveAuth extends AuthPort {}

const pick = <T>(django: () => T, supabase: () => T): T => (isDjangoBackend() ? django() : supabase());
// The adapters extend the ports but have their own private fields - only the port contract counts from the outside.

@Injectable({ providedIn: 'root', useFactory: () => pick<CollectionPort>(() => inject(DjangoCollection), () => inject(SupabaseCollection)) })
export abstract class ActiveCollection extends CollectionPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<DeckPort>(() => inject(DjangoDecks), () => inject(SupabaseDecks)) })
export abstract class ActiveDecks extends DeckPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<WishlistPort>(() => inject(DjangoWishlist), () => inject(SupabaseWishlist)) })
export abstract class ActiveWishlist extends WishlistPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<GamesPort>(() => inject(DjangoGames), () => inject(SupabaseGames)) })
export abstract class ActiveGames extends GamesPort {}

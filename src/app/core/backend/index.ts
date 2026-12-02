import { Injectable, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AuthPort } from './auth.port';
import { CollectionPort, DeckPort, GamesPort, WishlistPort } from './data.port';
import { DjangoAuth } from './django-auth';
import { DjangoCollection, DjangoDecks, DjangoGames, DjangoWishlist } from './django-data';
import { SupabaseAuth } from './supabase-auth';
import { SupabaseCollection, SupabaseDecks, SupabaseGames, SupabaseWishlist } from './supabase-data';

/** Welche Seite die Daten führt: 'supabase' (bisher) oder 'django' (Cutover). Fehlt der Wert, bleibt es bei Supabase. */
export const isDjangoBackend = (): boolean => (environment as { backend?: string }).backend === 'django';

/** Die aktive Anmeldung - Aufrufer injizieren `ActiveAuth`, nie direkt einen der Adapter. */
@Injectable({ providedIn: 'root', useFactory: () => (isDjangoBackend() ? inject(DjangoAuth) : inject(SupabaseAuth)) })
export abstract class ActiveAuth extends AuthPort {}

const pick = <T>(django: () => T, supabase: () => T): T => (isDjangoBackend() ? django() : supabase());
// Die Adapter erben von den Ports, haben aber eigene private Felder - nach außen zählt nur der Port-Vertrag.

@Injectable({ providedIn: 'root', useFactory: () => pick<CollectionPort>(() => inject(DjangoCollection), () => inject(SupabaseCollection)) })
export abstract class ActiveCollection extends CollectionPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<DeckPort>(() => inject(DjangoDecks), () => inject(SupabaseDecks)) })
export abstract class ActiveDecks extends DeckPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<WishlistPort>(() => inject(DjangoWishlist), () => inject(SupabaseWishlist)) })
export abstract class ActiveWishlist extends WishlistPort {}

@Injectable({ providedIn: 'root', useFactory: () => pick<GamesPort>(() => inject(DjangoGames), () => inject(SupabaseGames)) })
export abstract class ActiveGames extends GamesPort {}

import { Injectable, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AuthPort } from './auth.port';
import { DjangoAuth } from './django-auth';
import { SupabaseAuth } from './supabase-auth';

/** Welche Seite die Daten führt: 'supabase' (bisher) oder 'django' (Cutover). Fehlt der Wert, bleibt es bei Supabase. */
export const isDjangoBackend = (): boolean => (environment as { backend?: string }).backend === 'django';

/** Die aktive Anmeldung - Aufrufer injizieren `ActiveAuth`, nie direkt einen der Adapter. */
@Injectable({ providedIn: 'root', useFactory: () => (isDjangoBackend() ? inject(DjangoAuth) : inject(SupabaseAuth)) })
export abstract class ActiveAuth extends AuthPort {}

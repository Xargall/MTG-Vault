export const environment = {
  production: false,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseAnonKey: 'your-anon-key',
  // Django-Backup (mtg-vault-backend); leer = Dual-Write aus.
  // Welche Seite die Daten führt: 'supabase' (Standard) oder 'django' (Cutover, siehe mtg-vault-backend).
  backend: 'supabase' as 'supabase' | 'django',
  // Nur backend 'django': OAuth-Client-ID (Web) für Google-Login per Google Identity Services.
  googleClientId: '',
  backupApiUrl: '',
};

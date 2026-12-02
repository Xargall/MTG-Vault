export const environment = {
  production: false,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseAnonKey: 'your-anon-key',
  // Django backup (mtg-vault-backend); empty = dual-write off.
  // Which side leads the data: 'supabase' (default) or 'django' (cutover, see mtg-vault-backend).
  backend: 'supabase' as 'supabase' | 'django',
  // Only backend 'django': OAuth client ID (web) for Google sign-in via Google Identity Services.
  googleClientId: '',
  backupApiUrl: '',
};

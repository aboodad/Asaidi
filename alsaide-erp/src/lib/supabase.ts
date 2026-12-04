import { createClient } from '@supabase/supabase-js';
import { env } from './env';

export const supabase = createClient(env.supabaseUrl, env.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export const usernameToEmail = (username: string) =>
  `${username.trim().toLowerCase()}@${env.loginDomain}`;

import { createClient } from '@supabase/supabase-js';

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key } = import.meta.env;

function createAuthClient() {
  if (!url?.trim() || !key?.trim()) return null;
  try {
    return createClient(url.trim(), key.trim(), { auth: { detectSessionInUrl: false } });
  } catch {
    return null;
  }
}

export const supabase = createAuthClient();

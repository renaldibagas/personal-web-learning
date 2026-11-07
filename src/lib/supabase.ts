/// <reference types="vite/client" />

import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../supabase/types.ts';

const getEnv = (key: string): string | undefined => {
  try {
    return (import.meta.env as { [key: string]: string | undefined } | undefined)?.[key];
  } catch {
    return undefined;
  }
};

const SUPABASE_URL = getEnv('VITE_SUPABASE_URL') ?? 'https://bdltbobabpzhsyabeqls.supabase.co';
// Public/publishable browser key only. Never use a service-role secret here.
const SUPABASE_PUBLISHABLE_KEY =
  getEnv('VITE_SUPABASE_ANON_KEY') ?? 'sb_publishable_sDROynpAo0y0Lxg88OfVrg_Xwb10Mh_';

// ES modules share this single instance across auth helpers and data consumers.
export const supabase = createClient<Database>(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  },
);

/// <reference types="vite/client" />

import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../supabase/types';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? 'https://bdltbobabpzhsyabeqls.supabase.co';
// Public/publishable browser key only. Never use a service-role secret here.
const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'sb_publishable_sDROynpAo0y0Lxg88OfVrg_Xwb10Mh_';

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

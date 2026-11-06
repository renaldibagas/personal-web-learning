import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import type { ProfileRole, StudyLanguage } from '../../supabase/types';
import { supabase } from './supabase';

export type AuthStateChangeCallback = (
  event: AuthChangeEvent,
  session: Session | null,
) => void;

function getAuthRedirectUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  // The SPA has no callback route yet. Supabase detects the callback on this page.
  // Add this URL to Authentication > URL Configuration in the Supabase dashboard.
  return `${window.location.origin}${window.location.pathname}`;
}

// Helpers retain Supabase's response/error contract so callers can inspect codes.
export function signInWithEmail(email: string) {
  return supabase.auth.signInWithOtp({
    email: email.trim(),
    options: {
      emailRedirectTo: getAuthRedirectUrl(),
    },
  });
}

export function signInWithGoogle() {
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: getAuthRedirectUrl(),
    },
  });
}

export function signOut() {
  return supabase.auth.signOut();
}

export function signUp(
  email: string,
  password: string,
  role: ProfileRole = 'member',
  lang: StudyLanguage = 'id',
) {
  return supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: getAuthRedirectUrl(),
      // A request, NOT an authorization claim. The database creates a member
      // profile regardless; only trusted server/admin operations can elevate it.
      data: { requested_role: role, lang },
    },
  });
}

export function resetPassword(email: string) {
  return supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: getAuthRedirectUrl(),
  });
}

export function getCurrentUser() {
  // getUser validates against Auth instead of trusting only a stored session.
  return supabase.auth.getUser();
}

export function onAuthStateChange(callback: AuthStateChangeCallback) {
  // Keep listeners synchronous; do async Supabase work in a separate effect.
  return supabase.auth.onAuthStateChange(callback);
}

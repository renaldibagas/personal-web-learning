import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  isAuthError,
  type AuthError,
  type Session,
  type User,
} from '@supabase/supabase-js';
import type {
  Profile,
  ProfileRole,
  TablesUpdate,
} from '../../supabase/types';
import { useI18n } from '../i18n';
import {
  onAuthStateChange,
  resetPassword as sendPasswordReset,
  signInWithEmail,
  signInWithGoogle as googleSignIn,
  signOut as authSignOut,
  signUp as authSignUp,
} from '../lib/auth';
import { supabase } from '../lib/supabase';

export type ProfileUpdate = Partial<
  Pick<
    TablesUpdate<'profiles'>,
    | 'display_name'
    | 'avatar_url'
    | 'theme'
    | 'dark_mode'
    | 'theme_selected_at'
    | 'lang'
  >
>;

export type ProfileUpdateResult = {
  data: Profile | null;
  error: unknown;
};

export type AuthContextValue = {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string) => ReturnType<typeof signInWithEmail>;
  signInWithGoogle: () => ReturnType<typeof googleSignIn>;
  signOut: () => ReturnType<typeof authSignOut>;
  signUp: (
    email: string,
    password: string,
    role?: ProfileRole,
  ) => ReturnType<typeof authSignUp>;
  resetPassword: (email: string) => ReturnType<typeof sendPasswordReset>;
  updateProfile: (patch: ProfileUpdate) => Promise<ProfileUpdateResult>;
  refreshProfile: () => void;
};

type SessionState = {
  session: Session | null;
  loading: boolean;
  error: unknown;
};

type ProfileState = {
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
  error: unknown;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function authErrorMessage(
  cause: unknown,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (isAuthError(cause)) {
    switch (cause.code) {
      case 'invalid_credentials':
        return t(
          'Email atau kata sandi tidak sesuai.',
          'The email or password is incorrect.',
        );
      case 'email_not_confirmed':
        return t(
          'Konfirmasi emailmu sebelum masuk.',
          'Confirm your email before signing in.',
        );
      case 'user_already_exists':
      case 'email_exists':
        return t(
          'Email ini sudah terdaftar. Silakan masuk.',
          'This email is already registered. Please sign in.',
        );
      case 'weak_password':
        return t('Gunakan kata sandi yang lebih kuat.', 'Use a stronger password.');
      case 'email_address_invalid':
      case 'validation_failed':
        return t(
          'Periksa email dan data yang kamu masukkan.',
          'Check your email and the details you entered.',
        );
      case 'over_email_send_rate_limit':
      case 'over_request_rate_limit':
        return t(
          'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.',
          'Too many attempts. Wait a moment, then try again.',
        );
      case 'otp_expired':
        return t(
          'Tautan masuk sudah kedaluwarsa. Minta tautan baru.',
          'The sign-in link has expired. Request a new link.',
        );
      case 'provider_disabled':
        return t(
          'Metode masuk ini belum diaktifkan.',
          'This sign-in method is not enabled yet.',
        );
      case 'signup_disabled':
        return t(
          'Pendaftaran belum tersedia saat ini.',
          'Signups are not available right now.',
        );
    }
  }
  return t(
    'Autentikasi belum berhasil. Periksa koneksimu, lalu coba lagi.',
    'Authentication was unsuccessful. Check your connection, then try again.',
  );
}

// Mount inside I18nProvider. This foundation intentionally does not alter theme UI.
export function AuthProvider({ children }: { children: ReactNode }) {
  const { language, setLanguage, t } = useI18n();
  const [sessionState, setSessionState] = useState<SessionState>({
    session: null,
    loading: true,
    error: null,
  });
  const [profileState, setProfileState] = useState<ProfileState>({
    userId: null,
    profile: null,
    loading: false,
    error: null,
  });
  const [profileReload, setProfileReload] = useState(0);
  const [pendingActions, setPendingActions] = useState(0);
  const [actionError, setActionError] = useState<unknown>(null);
  const session = sessionState.session;
  const user = session?.user ?? null;
  const userId = user?.id ?? null;

  useEffect(() => {
    let active = true;
    let receivedAuthEvent = false;

    const {
      data: { subscription },
    } = onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      receivedAuthEvent = true;
      // No awaited Supabase calls inside the auth callback: avoid auth-lock deadlocks.
      setSessionState({ session: nextSession, loading: false, error: null });
      setActionError(null);
    });

    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        // A newer event (including sign-out) wins over a stale startup snapshot.
        if (!active || receivedAuthEvent) return;
        setSessionState({ session: data.session, loading: false, error });
      })
      .catch((cause: unknown) => {
        if (!active || receivedAuthEvent) return;
        setSessionState({ session: null, loading: false, error: cause });
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!userId) {
      setProfileState({ userId: null, profile: null, loading: false, error: null });
      return;
    }

    const controller = new AbortController();
    // Background refreshes must not unmount an active study session. A different
    // account still starts with no profile, so private state never crosses users.
    setProfileState((previous) => ({
      userId,
      profile: previous.userId === userId ? previous.profile : null,
      loading: true,
      error: null,
    }));

    void (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (!active) return;
        setProfileState((previous) => ({
          userId,
          profile: error && previous.userId === userId ? previous.profile : data,
          loading: false,
          error:
            error ?? (data ? null : new Error('No profile found for this account.')),
        }));
      } catch (cause: unknown) {
        if (!active) return;
        setProfileState((previous) => ({
          userId,
          profile: previous.userId === userId ? previous.profile : null,
          loading: false,
          error: cause,
        }));
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [userId, profileReload]);

  // Never expose the previous account's profile while a new account is loading.
  const profile = profileState.userId === userId ? profileState.profile : null;
  const profileLoading =
    userId !== null && (profileState.userId !== userId || profileState.loading);
  const profileError = profileState.userId === userId ? profileState.error : null;

  useEffect(() => {
    if (profile) setLanguage(profile.lang);
  }, [profile?.id, profile?.lang, setLanguage]);

  const refreshProfile = useCallback(() => {
    setProfileReload((version) => version + 1);
  }, []);

  const updateProfile = useCallback(
    async (patch: ProfileUpdate): Promise<ProfileUpdateResult> => {
      if (!userId) {
        return {
          data: null,
          error: new Error('Cannot update a profile without a signed-in user.'),
        };
      }
      if (!Object.keys(patch).length) {
        return { data: null, error: null };
      }
      const { data, error } = await supabase
        .from('profiles')
        .update(patch as TablesUpdate<'profiles'>)
        .eq('id', userId)
        .select('*')
        .single();
      if (!error && data) {
        setProfileState((previous) =>
          previous.userId === userId
            ? { ...previous, profile: data, error: null }
            : previous,
        );
      }
      return { data: data ?? null, error };
    },
    [userId],
  );

  const runAuthAction = useCallback(
    async <Result extends { error: AuthError | null },>(
      action: () => Promise<Result>,
    ): Promise<Result> => {
      setActionError(null);
      setPendingActions((count) => count + 1);
      try {
        const result = await action();
        setActionError(result.error);
        return result;
      } catch (cause: unknown) {
        setActionError(() => cause);
        throw cause;
      } finally {
        setPendingActions((count) => count - 1);
      }
    },
    [],
  );

  const signIn = useCallback(
    (email: string) => runAuthAction(() => signInWithEmail(email)),
    [runAuthAction],
  );
  const signInWithGoogle = useCallback(
    () => runAuthAction(googleSignIn),
    [runAuthAction],
  );
  const signOut = useCallback(
    () => runAuthAction(authSignOut),
    [runAuthAction],
  );
  const signUp = useCallback(
    (email: string, password: string, role: ProfileRole = 'member') =>
      runAuthAction(() => authSignUp(email, password, role, language)),
    [runAuthAction, language],
  );
  const resetPassword = useCallback(
    (email: string) => runAuthAction(() => sendPasswordReset(email)),
    [runAuthAction],
  );

  const error =
    actionError !== null
      ? authErrorMessage(actionError, t)
      : profileError !== null
        ? t(
            'Profilmu belum dapat dimuat. Coba lagi setelah basis data siap.',
            'Your profile could not be loaded. Retry after the database is ready.',
          )
        : sessionState.error !== null
          ? t(
              'Sesi masuk belum dapat dimuat. Coba lagi.',
              'Your sign-in session could not be loaded. Try again.',
            )
          : null;

  const loading = sessionState.loading || profileLoading || pendingActions > 0;
  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      loading,
      error,
      signIn,
      signInWithGoogle,
      signOut,
      signUp,
      resetPassword,
      updateProfile,
      refreshProfile,
    }),
    [
      user,
      session,
      profile,
      loading,
      error,
      signIn,
      signInWithGoogle,
      signOut,
      signUp,
      resetPassword,
      updateProfile,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

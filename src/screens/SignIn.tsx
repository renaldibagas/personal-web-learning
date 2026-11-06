import { useId, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { Button, Icon } from '../ui';

export default function SignInScreen({ onSignUp }: { onSignUp: () => void }) {
  const { t } = useI18n();
  const { signIn, signInWithGoogle, loading, error } = useAuth();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState<'email' | 'google' | null>(null);
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null);
  const [unexpectedFailure, setUnexpectedFailure] = useState(false);
  const id = useId();
  const busy = loading || pending !== null;
  const errorMessage = error ?? (unexpectedFailure
    ? t('Belum berhasil masuk. Periksa koneksimu, lalu coba lagi.', 'Sign-in was unsuccessful. Check your connection, then try again.')
    : null);

  const sendLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    setPending('email');
    setLinkSentTo(null);
    setUnexpectedFailure(false);
    try {
      const { error: requestError } = await signIn(address);
      if (!requestError) setLinkSentTo(address);
    } catch {
      // AuthProvider supplies the localized error; retain a fallback for thrown requests.
      setUnexpectedFailure(true);
    } finally {
      setPending(null);
    }
  };

  const continueWithGoogle = async () => {
    if (busy) return;
    setPending('google');
    setLinkSentTo(null);
    setUnexpectedFailure(false);
    try {
      await signInWithGoogle();
    } catch {
      setUnexpectedFailure(true);
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="auth-card" aria-labelledby={`${id}-title`}>
      <header className="auth-card-heading">
        <span className="eyebrow">{t('MASUK', 'SIGN IN')}</span>
        <h1 className="auth-title" id={`${id}-title`}>
          {t('Selamat datang kembali.', 'Welcome back.')}
        </h1>
        <p className="auth-description">
          {t('Lanjutkan belajar dengan ritmemu. Kami akan mengirim tautan masuk ke emailmu.', 'Keep learning at your own pace. We’ll email you a sign-in link.')}
        </p>
      </header>

      {errorMessage && (
        <div className="auth-message auth-error" role="alert" id={`${id}-error`}>
          <Icon name="info" size={18} />
          <p>{errorMessage}</p>
        </div>
      )}
      {loading && pending === null && (
        <p className="auth-hint" role="status">
          {t('Menyiapkan sesi masuk…', 'Preparing your sign-in session…')}
        </p>
      )}
      {linkSentTo && (
        <div className="auth-message auth-success" role="status">
          <Icon name="check" size={18} />
          <div>
            <p>{t('Tautan masuk dikirim ke', 'A sign-in link was sent to')} <strong>{linkSentTo}</strong>.</p>
            <p>{t('Buka emailmu untuk melanjutkan. Periksa folder spam jika belum terlihat.', 'Open your email to continue. Check your spam folder if it hasn’t arrived.')}</p>
          </div>
        </div>
      )}

      <form className="auth-form" onSubmit={sendLink} aria-busy={busy}>
        <label className="auth-field" htmlFor={`${id}-email`}>
          {t('Email', 'Email')}
          <input
            id={`${id}-email`}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder={t('nama@kampus.ac.id', 'you@university.edu')}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setLinkSentTo(null);
            }}
            required
            disabled={busy}
            aria-describedby={`${id}-email-hint${errorMessage ? ` ${id}-error` : ''}`}
          />
        </label>
        <p className="auth-hint" id={`${id}-email-hint`}>
          {t('Tidak perlu kata sandi untuk masuk dengan tautan.', 'No password needed when you sign in with a link.')}
        </p>
        <Button type="submit" variant="primary" disabled={busy}>
          <Icon name="link" size={17} />
          {pending === 'email'
            ? t('Mengirim tautan…', 'Sending your link…')
            : t('Masuk dengan tautan', 'Sign in with a link')}
        </Button>
      </form>

      <div className="auth-divider"><span>{t('atau', 'or')}</span></div>
      <Button
        type="button"
        className="auth-google-button"
        disabled={busy}
        onClick={() => void continueWithGoogle()}
      >
        <span className="auth-google-mark" aria-hidden="true">G</span>
        {pending === 'google'
          ? t('Membuka Google…', 'Opening Google…')
          : t('Masuk dengan Google', 'Sign in with Google')}
      </Button>
      <p className="auth-switch">
        {t('Belum punya akun?', 'New here?')}{' '}
        <button type="button" className="auth-link" onClick={onSignUp} disabled={busy}>
          {t('Daftar', 'Sign up')}
        </button>
      </p>
    </section>
  );
}
